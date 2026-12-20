import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { cities } from '../account/session';
import { z } from 'zod';
import { errorText } from '../api';
import { ist } from '../cover/domain';
import { Pager } from '../cover/parts';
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
import { PreviewHeading, ScrollRegion } from './WeeklySheet';
import { WeeklyPreview } from './PreviewQuote';
import WeeklyPlanEditor from './WeeklyPlanEditor';
import {
  asInr,
  displayNumber,
  multiplier,
  percent,
  perilNames,
  perils,
  perilUnits,
  planSchema,
  plansSchema,
  sourceName,
  watchSchema,
  weeklyApi,
  weeklyKey,
  weeklyPage,
  type Plan,
  type Watch,
} from './contracts';

const limit = 12;

function calibrationDays(validDays: Watch['calibration'][number]['validDays']) {
  if (typeof validDays === 'number') return `${validDays} valid days`;
  if (!validDays) return 'No valid-day count';
  const parts = perils.flatMap((p) =>
    validDays[p] == null ? [] : [`${perilNames[p]}: ${validDays[p]}`],
  );
  return parts.length ? `${parts.join('; ')} valid days` : 'No valid-day count';
}

function RiskWatch() {
  const [areaPage, setAreaPage] = useState(1);
  const [filterCity, setFilterCity] = useState('');
  const [page, setPage] = useState(1);
  const watch = useQuery({
    queryKey: [...weeklyKey, 'watch', page, areaPage],
    queryFn: ({ signal }) =>
      weeklyPage(watchSchema, '/admin/pricing/watch', {
        signal,
        params: { page, limit, areaPage },
      }),
  });
  if (watch.isPending) return <Skeleton label="Loading loss-ratio watch" />;
  if (watch.isError)
    return (
      <ErrorState
        title="Could not load loss-ratio watch"
        message={errorText(watch.error)}
        onRetry={() => void watch.refetch()}
      />
    );
  const { rows, calibration } = watch.data.data;
  const visibleRows = rows.filter(
    (row) => !filterCity || row.city === filterCity,
  );
  const underpriced = visibleRows.filter((row) => row.underpriced).length;
  return (
    <section className="zc-week-section" aria-labelledby="loss-ratio-watch">
      <div className="zc-week-section-rail">
        <div>
          <h2 id="loss-ratio-watch">Loss-ratio watch</h2>
          <p className="zc-week-note">
            The estimated weekly loss divided by the simulated premium. Watch
            flags identify final prices below the technical premium or
            historical payouts above premiums; they do not change any price.
          </p>
        </div>
        <div className="zc-form zc-week-filter">
          <Field label="Filter watch by city">
            <select
              value={filterCity}
              onChange={(e) => setFilterCity(e.target.value)}
            >
              <option value="">All cities</option>
              {[
                ...new Set([
                  ...(areaPage === 1 ? cities : []),
                  ...calibration.map((row) => row.city),
                ]),
              ].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
      </div>
      {(watch.data.data.areaPages ?? 1) > 1 && (
        <div className="zc-actions">
          <Button
            variant="quiet"
            disabled={areaPage === 1}
            onClick={() => {
              setFilterCity('');
              setAreaPage(areaPage - 1);
            }}
          >
            Previous locations
          </Button>
          <span>
            Location group {areaPage} of {watch.data.data.areaPages}
          </span>
          <Button
            variant="quiet"
            disabled={areaPage >= (watch.data.data.areaPages ?? 1)}
            onClick={() => {
              setFilterCity('');
              setAreaPage(areaPage + 1);
            }}
          >
            Next locations
          </Button>
        </div>
      )}
      {visibleRows.length ? (
        <>
          <p className="zc-week-watch-summary" role="status">
            {underpriced} of {visibleRows.length} plan and city combinations on
            watch on this page.
          </p>
          <ScrollRegion label="Scrollable loss-ratio watch">
            <Table
              caption="Estimated risks by plan and city"
              className="zc-week-table"
              headers={[
                'Plan',
                'City',
                'Weekly premium',
                'Expected weekly loss',
                'Loss ratio',
                'Watch status',
                'Basis',
              ]}
            >
              <tbody>
                {visibleRows.map((r) => (
                  <tr key={`${r.planId}-${r.city}`}>
                    <th scope="row">{r.planName}</th>
                    <td>{r.city}</td>
                    <td>{asInr(r.weeklyPremiumPaise)}</td>
                    <td>{asInr(r.expectedWeeklyLossPaise)}</td>
                    <td>
                      {percent(r.expectedLossRatio)}
                      {r.replayLossRatio != null && (
                        <small> / Replay {percent(r.replayLossRatio)}</small>
                      )}
                    </td>
                    <td>
                      {r.underpriced ? (
                        <Badge tone="warning">Underpriced</Badge>
                      ) : (
                        'Not flagged'
                      )}
                    </td>
                    <td>
                      {r.assumptionPerils.length > 0 && (
                        <p>
                          Assumed:{' '}
                          {r.assumptionPerils
                            .map((p) => perilNames[p])
                            .join(', ')}
                        </p>
                      )}
                      <details>
                        <summary>Sources</summary>
                        {perils.map((p) => {
                          const source = r.riskSources[p];
                          return (
                            source && (
                              <p key={p}>
                                {perilNames[p]}: {sourceName(source)}
                              </p>
                            )
                          );
                        })}
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </ScrollRegion>
        </>
      ) : (
        <EmptyState
          title="No watch rows for these filters"
          description="Try another city or add an active preview plan."
        />
      )}
      <Pager
        page={page}
        limit={limit}
        total={watch.data.meta.total}
        onChange={setPage}
      />
      <h3 className="zc-week-subheading">Calibration status</h3>
      {calibration.length ? (
        <ScrollRegion label="Scrollable calibration status">
          <Table
            caption="History available to pricing"
            className="zc-week-table"
            headers={[
              'City',
              'Data source',
              'Years',
              'Completeness',
              'Last calibrated',
            ]}
          >
            <tbody>
              {calibration.map((c) => (
                <tr key={c.city}>
                  <th scope="row">{c.city}</th>
                  <td>{sourceName(c.source)}</td>
                  <td>
                    {c.years == null ? 'Not available' : displayNumber(c.years)}
                  </td>
                  <td>{calibrationDays(c.validDays)}</td>
                  <td>
                    {c.calibratedAt ? ist(c.calibratedAt) : 'Not calibrated'}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </ScrollRegion>
      ) : (
        <EmptyState
          title="No calibration published"
          description="Any placeholder frequencies shown in the watch are assumptions, not observed losses."
        />
      )}
    </section>
  );
}

function Revisions({ plan }: { plan: Plan }) {
  const [page, setPage] = useState(1);
  const revisions = useQuery({
    queryKey: [...weeklyKey, 'revisions', plan.id, page],
    queryFn: ({ signal }) =>
      weeklyPage(
        plansSchema,
        `/admin/pricing/plans/${encodeURIComponent(plan.id)}/revisions`,
        { signal, params: { page, limit } },
      ),
  });
  if (revisions.isPending) return <Skeleton label="Loading plan revisions" />;
  if (revisions.isError)
    return (
      <ErrorState
        title="Could not load revisions"
        message={errorText(revisions.error)}
        onRetry={() => void revisions.refetch()}
      />
    );
  if (!revisions.data.data.length)
    return (
      <EmptyState
        title="No versions recorded"
        description="No revision was returned for this plan."
      />
    );
  return (
    <div className="zc-week-revisions">
      {revisions.data.data.map((rev) => (
        <details className="zc-week-details" key={rev.version}>
          <summary>
            Version {rev.version} ·{' '}
            {rev.active ? 'Available in preview' : 'Archived'}
            {rev.recordedAt || rev.createdAt
              ? ` · ${ist(rev.recordedAt || rev.createdAt || null)}`
              : ''}
          </summary>
          <p>
            {rev.name}; {asInr(rev.dailyBenefitPaise)} daily benefit,{' '}
            {asInr(rev.weeklyLimitPaise)} weekly and{' '}
            {asInr(rev.annualLimitPaise)} rolling 12-month limits.
          </p>
          <p>
            {asInr(rev.minWeeklyPaise)}–{asInr(rev.maxWeeklyPaise)} per week ·{' '}
            {rev.firstWaitHours}-hour first wait · {rev.termDays}-day term
            {rev.autoRenew ? ', simulated auto-renewal' : ''}.
          </p>
          {perils.map((p) => (
            <p key={p}>
              {perilNames[p]}:{' '}
              {rev.perils[p]
                ?.map(
                  (t) =>
                    `${t.id} at ${t.threshold} ${perilUnits[p]} (${multiplier(t.multiplierBps)})`,
                )
                .join('; ') || 'Not covered'}
            </p>
          ))}
          <p>Exclusions: {rev.exclusions.join('; ') || 'None listed'}</p>
        </details>
      ))}
      <Pager
        page={page}
        limit={limit}
        total={revisions.data.meta.total}
        onChange={setPage}
      />
    </div>
  );
}

function PlanLibrary() {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<{ plan?: Plan }>();
  const [revisions, setRevisions] = useState<Plan>();
  const [confirm, setConfirm] = useState<Plan>();
  const [notice, setNotice] = useState('');
  const [page, setPage] = useState(1);
  const plans = useQuery({
    queryKey: [...weeklyKey, 'admin-plans', page],
    queryFn: ({ signal }) =>
      weeklyPage(plansSchema, '/admin/pricing/plans', {
        signal,
        params: { page, limit },
      }),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: weeklyKey });
  const archive = useMutation({
    mutationFn: (plan: Plan) =>
      weeklyApi(
        planSchema,
        `/admin/pricing/plans/${encodeURIComponent(plan.id)}`,
        { method: 'DELETE' },
      ),
    onSuccess: (p) => {
      setConfirm(undefined);
      setNotice(`${p.name} archived as version ${p.version}.`);
      refresh();
    },
  });
  function openArchive(plan: Plan) {
    setConfirm(plan);
    archive.reset();
  }
  if (plans.isPending) return <Skeleton label="Loading weekly plan versions" />;
  if (plans.isError)
    return (
      <ErrorState
        title="Could not load the preview library"
        message={errorText(plans.error)}
        onRetry={() => void plans.refetch()}
      />
    );
  return (
    <section className="zc-week-section" aria-labelledby="weekly-library">
      <div className="zc-week-section-rail">
        <div>
          <h2 id="weekly-library">Weekly plan library</h2>
          <p className="zc-week-note">
            Changes apply to prototypes in this calculator only. The active
            policy marketplace uses its own terms and versions.
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            setEdit({});
            setNotice('');
          }}
          disabled={!!edit}
        >
          Create preview plan
        </Button>
      </div>
      {notice && (
        <Toast tone="success" onDismiss={() => setNotice('')}>
          {notice}
        </Toast>
      )}
      {edit && (
        <WeeklyPlanEditor
          key={edit.plan ? `${edit.plan.id}:${edit.plan.version}` : 'new'}
          plan={edit.plan}
          onCancel={() => setEdit(undefined)}
          onSaved={(p) => {
            setEdit(undefined);
            setNotice(`${p.name} saved as version ${p.version}.`);
            refresh();
          }}
        />
      )}
      {plans.data.data.length ? (
        <ScrollRegion label="Scrollable weekly plan library">
          <Table
            caption="Versioned preview catalogue"
            className="zc-week-table"
            headers={[
              'Plan',
              'Status',
              'Weekly price band',
              'Latest version',
              'Actions',
            ]}
          >
            <tbody>
              {plans.data.data.map((p) => (
                <tr key={p.id}>
                  <th scope="row">
                    {p.name}
                    {p.recommended && (
                      <p>
                        <Badge tone="success">Recommended</Badge>
                      </p>
                    )}
                  </th>
                  <td>
                    <Badge tone={p.active ? 'info' : 'neutral'}>
                      {p.active ? 'Available in preview' : 'Archived'}
                    </Badge>
                  </td>
                  <td>
                    {asInr(p.minWeeklyPaise)}–{asInr(p.maxWeeklyPaise)}
                  </td>
                  <td>v{p.version}</td>
                  <td>
                    <div className="zc-week-row-actions">
                      {p.active && (
                        <>
                          <Button
                            variant="quiet"
                            disabled={!!edit}
                            aria-label={`Edit ${p.name}`}
                            onClick={() => {
                              setEdit({ plan: p });
                              setNotice('');
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="quiet"
                            disabled={!!edit}
                            aria-label={`Archive ${p.name}`}
                            onClick={() => openArchive(p)}
                          >
                            Archive
                          </Button>
                        </>
                      )}
                      <Button
                        variant="quiet"
                        aria-label={`${p.name} versions`}
                        onClick={() => setRevisions(p)}
                      >
                        Versions
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </ScrollRegion>
      ) : (
        <EmptyState
          title="No weekly plans yet"
          description="Create a preview plan to start comparing prices."
        />
      )}
      <Pager
        page={page}
        limit={limit}
        total={plans.data.meta.total}
        onChange={setPage}
      />
      {revisions && (
        <Modal
          open
          title={`${revisions.name} version history`}
          onClose={() => setRevisions(undefined)}
        >
          <Revisions plan={revisions} />
        </Modal>
      )}
      {confirm && (
        <Modal
          open
          title={`Archive ${confirm.name}?`}
          description="This removes the plan from new weekly previews. It keeps the existing versions and does not change active policies."
          onClose={() => {
            if (!archive.isPending) setConfirm(undefined);
          }}
          footer={
            <>
              <Button
                variant="secondary"
                disabled={archive.isPending}
                onClick={() => setConfirm(undefined)}
              >
                Keep plan
              </Button>
              <Button
                variant="danger"
                disabled={archive.isPending}
                onClick={() => archive.mutate(confirm)}
              >
                {archive.isPending ? 'Archiving…' : 'Archive preview plan'}
              </Button>
            </>
          }
        >
          {archive.isError && (
            <ErrorState
              title="Could not archive preview plan"
              message={errorText(archive.error)}
            />
          )}
        </Modal>
      )}
    </section>
  );
}

const sections = [
  'Loss-ratio watch',
  'Plan library',
  'Pricing preview',
] as const;
export default function AdminWeeklyPricing() {
  const [affected, setAffected] = useState<string[]>([]);
  const exposure = useQuery({
    queryKey: [...weeklyKey, 'exposure'],
    queryFn: () =>
      weeklyApi(
        z.array(
          z.object({
            _id: z.string(),
            workers: z.int().positive(),
            maxEventPaise: z.int().nonnegative(),
            reservedPaise: z.int().nonnegative(),
          }),
        ),
        '/admin/pricing/exposure',
      ),
  });
  const [section, setSection] = useState<(typeof sections)[number]>(
    sections[0],
  );
  return (
    <div className="zc-panel-body zc-week-page">
      <PreviewHeading
        title="Weekly pricing"
        description="Review the cost assumptions, examine the loss-ratio watch and revise the proposed weekly terms without changing active coverage."
      />
      <Card>
        <h2>City exposure</h2>
        <p>
          Upper bound for one simultaneous event across active policies, before
          trigger and daily checks. Review concentration before expanding
          coverage.
        </p>
        {exposure.isError ? (
          <p>Exposure unavailable.</p>
        ) : exposure.data?.length === 0 ? (
          <p>No active policies.</p>
        ) : (
          <fieldset>
            <legend>Simultaneous event scenario</legend>
            <p>
              Select cities for a single event per active policy. This ceiling
              is not a reserve estimate.
            </p>
            {exposure.data?.map((row) => (
              <p key={row._id}>
                <label>
                  <input
                    type="checkbox"
                    checked={affected.includes(row._id)}
                    onChange={(e) =>
                      setAffected(
                        e.target.checked
                          ? [...affected, row._id]
                          : affected.filter((c) => c !== row._id),
                      )
                    }
                  />{' '}
                  {row._id}: {row.workers} workers / {asInr(row.maxEventPaise)}{' '}
                  maximum / {asInr(row.reservedPaise)} reserved
                </label>
              </p>
            ))}
            {exposure.isPending ? (
              <p role="status">Loading exposure…</p>
            ) : (
              <output>
                Combined ceiling ·{' '}
                {asInr(
                  (exposure.data ?? [])
                    .filter((r) => affected.includes(r._id))
                    .reduce((sum, r) => sum + r.maxEventPaise, 0),
                )}
              </output>
            )}
          </fieldset>
        )}
      </Card>
      <nav className="zc-week-nav" aria-label="Weekly pricing sections">
        {sections.map((label) => (
          <Button
            key={label}
            variant="quiet"
            onClick={() => setSection(label)}
            aria-pressed={label === section}
          >
            {label}
          </Button>
        ))}
      </nav>
      {section === 'Loss-ratio watch' ? (
        <RiskWatch />
      ) : section === 'Plan library' ? (
        <PlanLibrary />
      ) : (
        <Card className="zc-week-preview-admin">
          <WeeklyPreview />
        </Card>
      )}
    </div>
  );
}
