import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';
import {
  cities,
  occupations,
  occupationText,
  type User,
} from '../account/session';
import { api, apiPage, ApiProblem, errorText } from '../api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Modal,
  Skeleton,
  Table,
  Toast,
} from '../ui';
import { eventTypes, events, inr, levels, pageSize, type Plan } from './domain';
import {
  moneyFields,
  readEditor,
  ruleFields,
  type PlanWrite,
} from './editor-data';
import { Page, Pager, TermsSheet } from './parts';

type Editing = { plan?: Plan; template?: Plan };
function NumberField({
  name,
  label,
  value,
  min = 0,
  max,
  step = '1',
  readOnly = false,
  required = true,
}: {
  name: string;
  label: string;
  value?: number | string;
  min?: number;
  max?: number;
  step?: string;
  readOnly?: boolean;
  required?: boolean;
}) {
  return (
    <Field label={label}>
      <input
        type="number"
        readOnly={readOnly}
        name={name}
        required={required}
        min={min}
        max={max}
        step={step}
        defaultValue={value ?? ''}
      />
    </Field>
  );
}
function Editor({
  editing,
  onExit,
  onSaved,
  onRefresh,
}: {
  editing: Editing;
  onExit: () => void;
  onSaved: (text: string) => Promise<void>;
  onRefresh: (id: string) => Promise<void>;
}) {
  const source = (editing.plan ?? editing.template)?.terms;
  const [proposed, setProposed] = useState<PlanWrite | null>(null),
    [fieldError, setFieldError] = useState(''),
    [discard, setDiscard] = useState(false);
  const save = useMutation({
    mutationFn: (data: PlanWrite) =>
      editing.plan
        ? api<Plan>(`/admin/plans/${editing.plan.id}`, {
            method: 'PUT',
            data: { ...data, version: editing.plan.version },
          })
        : api<Plan>('/admin/plans', { method: 'POST', data }),
    onSuccess: (p) => onSaved(`${p.name} saved as version ${p.version}.`),
    onError: () => setProposed(null),
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const data = readEditor(new FormData(e.currentTarget));
      setFieldError('');
      save.reset();
      setProposed(data);
    } catch (err) {
      setFieldError(errorText(err));
    }
  }
  return (
    <Page
      title={editing.plan ? 'Edit plan' : 'Create plan'}
      help={
        editing.plan
          ? `Editing ${editing.plan.name}, version ${editing.plan.version}. Changes affect new drafts, not existing policies.`
          : editing.template
            ? `Starting from the current terms of ${editing.template.name}. Set a distinct plan name before publishing.`
            : 'Enter the illustrative terms. Nothing is published until you confirm.'
      }
    >
      <form onSubmit={submit} className="zc-plan-editor">
        <fieldset>
          <legend>Identity and limits</legend>
          <Field label="Plan name">
            <input
              name="name"
              defaultValue={editing.plan?.name ?? ''}
              required
              maxLength={80}
            />
          </Field>
          <p>Enter simulated rupee amounts (₹), not paise.</p>
          <div className="zc-editor-grid">
            {moneyFields.map(([k, label]) => (
              <NumberField
                key={k}
                name={k}
                label={`${label} (₹)`}
                value={source ? (source[k] / 100).toFixed(2) : undefined}
                min={0.01}
                max={10_000_000}
                step="0.01"
              />
            ))}
            <NumberField
              name="termDays"
              label="Policy term (days)"
              min={1}
              max={365}
              value={source?.termDays}
            />
            <NumberField
              name="waitingHours"
              label="Waiting period (hours)"
              value={source?.waitingHours}
            />
          </div>
        </fieldset>
        <fieldset>
          <legend>Premium factors</legend>
          <p>
            Enter percentages. A factor of 100% leaves the base premium
            unchanged.
          </p>
          <div className="zc-editor-grid">
            <NumberField
              name="tierPercent"
              label="Coverage tier (%)"
              min={1}
              max={1000}
              value={source?.tierPercent}
            />
            {occupations.map((k) => (
              <NumberField
                key={k}
                name={`occupation-${k}`}
                label={`${occupationText[k]} (%)`}
                min={1}
                max={1000}
                value={source?.occupationPercent[k]}
              />
            ))}
            {cities.map((k) => (
              <NumberField
                key={k}
                name={`city-${k}`}
                label={`${k} (%)`}
                min={1}
                max={1000}
                required={k !== 'Chennai'}
                value={source?.cityPercent[k]}
              />
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>Disruption triggers</legend>
          <p>
            Choose the covered disruptions. Set all three trigger profiles so
            their thresholds are explicit even when a disruption is excluded.
            Rainfall is always a 24-hour total.
          </p>
          {eventTypes.map((k) => (
            <div key={k} className="zc-editor-event">
              <label className="zc-cover-check">
                <input
                  type="checkbox"
                  name={`cover-${k}`}
                  defaultChecked={source?.coveredTypes.includes(k) ?? false}
                />
                Cover {events[k].name.toLowerCase()}
              </label>
              <div className="zc-editor-grid">
                {ruleFields.map(([key, label]) => (
                  <NumberField
                    key={key}
                    name={`${k}-${key}`}
                    label={`${events[k].name}: ${label}${key === 'durationHours' ? '' : ` (${events[k].unit})`}`}
                    step={key === 'durationHours' ? '1' : 'any'}
                    readOnly={k === 'rain' && key === 'durationHours'}
                    min={
                      key === 'durationHours'
                        ? k === 'rain'
                          ? 24
                          : 1
                        : k === 'heat'
                          ? -60
                          : 0
                    }
                    max={
                      key === 'durationHours'
                        ? 24
                        : k === 'rain'
                          ? 3000
                          : k === 'heat'
                            ? 65
                            : 500
                    }
                    value={
                      k === 'rain' && key === 'durationHours'
                        ? 24
                        : source?.rules[k][key]
                    }
                  />
                ))}
              </div>
            </div>
          ))}
        </fieldset>
        <fieldset>
          <legend>Severity and exclusions</legend>
          <p>
            Severity multipliers apply to the daily benefit, not the premium.
          </p>
          <div className="zc-editor-grid">
            {levels.map((k) => (
              <NumberField
                key={k}
                name={`severity-${k}`}
                label={`${k.charAt(0).toUpperCase()}${k.slice(1)} benefit (%)`}
                min={1}
                max={1000}
                value={source?.severityPercent[k]}
              />
            ))}
          </div>
          <p>
            Workers in a selected occupation are excluded from event
            eligibility.
          </p>
          {occupations.map((k) => (
            <label key={k} className="zc-cover-check">
              <input
                type="checkbox"
                name={`exclude-${k}`}
                defaultChecked={
                  source?.excludedOccupations.includes(k) ?? false
                }
              />
              Exclude {occupationText[k].toLowerCase()}
            </label>
          ))}
        </fieldset>
        {fieldError && <Toast tone="error">{fieldError}</Toast>}
        {save.isError && (
          <Toast tone="error">
            {errorText(save.error)}{' '}
            {save.error instanceof ApiProblem &&
              save.error.status === 409 &&
              editing.plan && (
                <Button
                  variant="secondary"
                  onClick={() => void onRefresh(editing.plan!.id)}
                >
                  Reload current version
                </Button>
              )}
          </Toast>
        )}
        <div className="zc-actions">
          <Button type="submit" disabled={save.isPending}>
            Review plan
          </Button>
          <Button
            variant="secondary"
            disabled={save.isPending}
            onClick={() => setDiscard(true)}
          >
            Discard edits
          </Button>
        </div>
      </form>
      <Modal
        open={!!proposed}
        title={editing.plan ? 'Save a new plan version?' : 'Publish this plan?'}
        description="The marketplace will use these terms for new drafts. Existing policies keep their snapshots."
        onClose={() => {
          if (!save.isPending) setProposed(null);
        }}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={save.isPending}
              onClick={() => setProposed(null)}
            >
              Keep editing
            </Button>
            <Button
              disabled={save.isPending}
              onClick={() => proposed && save.mutate(proposed)}
            >
              {save.isPending
                ? 'Saving…'
                : editing.plan
                  ? 'Save new version'
                  : 'Publish plan'}
            </Button>
          </>
        }
      >
        {proposed && (
          <p>
            {proposed.name}: {inr(proposed.terms.dailyBenefitPaise)} daily
            benefit, capped at {inr(proposed.terms.perEventLimitPaise)} per
            event. Amounts are simulated.
          </p>
        )}
      </Modal>
      <Modal
        open={discard}
        title="Discard these edits?"
        description="Unsaved changes will be lost."
        onClose={() => setDiscard(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDiscard(false)}>
              Keep editing
            </Button>
            <Button variant="danger" onClick={onExit}>
              Discard changes
            </Button>
          </>
        }
      >
        {null}
      </Modal>
    </Page>
  );
}
export default function AdminPlans() {
  const u = useOutletContext<User>(),
    qc = useQueryClient();
  const [page, setPage] = useState(1),
    [editing, setEditing] = useState<Editing | null>(null),
    [archive, setArchive] = useState<Plan | null>(null),
    [message, setMessage] = useState('');
  const q = useQuery({
    queryKey: ['admin-plans', u.id, page],
    queryFn: ({ signal }) =>
      apiPage<Plan[]>('/admin/plans', {
        params: { page, limit: pageSize },
        signal,
      }),
    retry: false,
  });
  async function refresh(text: string) {
    setEditing(null);
    setArchive(null);
    setMessage(text);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-plans'] }),
      qc.invalidateQueries({ queryKey: ['worker-plans'] }),
      qc.invalidateQueries({ queryKey: ['plan'] }),
      qc.invalidateQueries({ queryKey: ['estimate'] }),
    ]);
  }
  async function latest(id: string) {
    const r = await q.refetch();
    const p = r.data?.data.find((x) => x.id === id && x.active);
    if (!r.isError && p) setEditing({ plan: p });
    else if (!r.isError && !p) {
      setEditing(null);
      setMessage('The plan is no longer available for editing.');
    }
  }
  const hide = useMutation({
    mutationFn: (p: Plan) => api(`/admin/plans/${p.id}`, { method: 'DELETE' }),
    onSuccess: (_, p) =>
      refresh(`${p.name} archived. Saved policies keep their terms.`),
  });
  if (editing)
    return (
      <Editor
        key={
          editing.plan ? `${editing.plan.id}:${editing.plan.version}` : 'new'
        }
        editing={editing}
        onExit={() => setEditing(null)}
        onSaved={refresh}
        onRefresh={latest}
      />
    );
  return (
    <Page
      title="Plan desk"
      help="Maintain the plans workers can compare. Archive a plan to take it off the marketplace without deleting its policies."
    >
      <div className="zc-actions">
        <Button
          onClick={() => {
            setMessage('');
            setEditing({});
          }}
        >
          Create plan
        </Button>
      </div>
      {message && (
        <Toast tone="success" onDismiss={() => setMessage('')}>
          {message}
        </Toast>
      )}
      {q.isPending ? (
        <Skeleton label="Loading plan desk" />
      ) : q.isError ? (
        <ErrorState
          message={errorText(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : !q.data.data.length ? (
        <EmptyState
          title="No plans published"
          description="Create a plan to make illustrative cover available."
        />
      ) : (
        <>
          <Card>
            <Table
              caption="Plan catalogue"
              headers={[
                'Plan',
                'Version',
                'Base premium',
                'Availability',
                'Actions',
              ]}
            >
              <tbody>
                {q.data.data.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <details>
                        <summary>{p.name}</summary>
                        <TermsSheet terms={p.terms} />
                      </details>
                    </td>
                    <td>{p.version}</td>
                    <td>{inr(p.terms.basePremiumPaise)}</td>
                    <td>
                      <Badge tone={p.active ? 'success' : 'neutral'}>
                        {p.active ? 'Published' : 'Archived'}
                      </Badge>
                    </td>
                    <td>
                      <div className="zc-cover-row-actions">
                        {p.active && (
                          <>
                            <Button
                              variant="secondary"
                              aria-label={`Edit ${p.name}`}
                              onClick={() => setEditing({ plan: p })}
                            >
                              Edit
                            </Button>
                            <Button
                              variant="quiet"
                              aria-label={`Archive ${p.name}`}
                              onClick={() => {
                                hide.reset();
                                setArchive(p);
                              }}
                            >
                              Archive
                            </Button>
                          </>
                        )}
                        <Button
                          variant="quiet"
                          aria-label={`Use ${p.name} as template`}
                          onClick={() => setEditing({ template: p })}
                        >
                          Use as template
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pager
              page={page}
              total={q.data.meta.total}
              limit={pageSize}
              onChange={setPage}
            />
          </Card>
        </>
      )}
      <Modal
        open={!!archive}
        title="Archive this plan?"
        description="Workers will not be able to select it for new drafts. Existing policy terms will not change."
        onClose={() => {
          if (!hide.isPending) setArchive(null);
        }}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={hide.isPending}
              onClick={() => setArchive(null)}
            >
              Keep published
            </Button>
            <Button
              variant="danger"
              disabled={hide.isPending}
              onClick={() => archive && hide.mutate(archive)}
            >
              {hide.isPending ? 'Archiving…' : 'Confirm archive'}
            </Button>
          </>
        }
      >
        <p>
          {archive?.name}, version {archive?.version}.
        </p>
        {hide.isError && <Toast tone="error">{errorText(hide.error)}</Toast>}
      </Modal>
    </Page>
  );
}
