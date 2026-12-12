import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useOutletContext } from 'react-router-dom';
import { cities, type User } from '../account/session';
import { EvaluationPanel } from '../eligibility/Evaluations';
import { EventPayouts } from '../payments/Payouts';
import { api, ApiProblem, errorText } from '../api';
import { events, eventTypes, ist, type EventType } from '../cover/domain';
import { Page } from '../cover/parts';
import { Badge, Button, Card, ErrorState, Field, Toast } from '../ui';
import { ObservationRecord, RecordedTrace } from './ObservationRecord';
import {
  buildInput,
  exampleValues,
  makeDraft,
  methods,
  readingHelp,
  readingUnits,
  scenarios,
  units,
  type Aggregation,
  type Draft,
  type Preset,
  type Receipt,
  type Observation,
  type Scenario,
  type SimulationInput,
} from './observations';

const receiptKey = (actorId: string, eventId: string) =>
  ['observations', 'receipt', actorId, eventId] as const;
function ReceiptRecord({
  initial,
  actorId,
}: {
  initial: Observation;
  actorId: string;
}) {
  const q = useQuery({
    queryKey: receiptKey(actorId, initial.id),
    queryFn: ({ signal }) =>
      api<Observation>(`/admin/events/${encodeURIComponent(initial.id)}`, {
        signal,
      }),
    initialData: initial,
    staleTime: Infinity,
    retry: false,
  });
  const event = q.data;
  return (
    <>
      {q.isError && (
        <ErrorState
          title="Could not refresh the event record"
          message="The last confirmed observation is shown below."
          onRetry={() => void q.refetch()}
        />
      )}
      <ObservationRecord event={event} />
      <RecordedTrace event={event} />
      <EvaluationPanel
        eventId={event.id}
        allowProcess={!!event.verifiedAt && event.status !== 'REJECTED'}
      />
      <EventPayouts eventId={event.id} />
    </>
  );
}
export default function Simulator() {
  const client = useQueryClient();
  const actor = useOutletContext<User>();
  const [draft, setDraft] = useState<Draft>(() => makeDraft('monsoon'));
  const [scenario, setScenario] = useState<Scenario>('monsoon');
  const [issue, setIssue] = useState('');
  const [last, setLast] = useState<{
    input: SimulationInput;
    receipt: Receipt;
  } | null>(null);
  const mutation = useMutation({
    mutationFn: (payload: SimulationInput) =>
      api<Receipt>('/admin/events/simulate', { method: 'POST', data: payload }),
    onSuccess: (receipt, input) => {
      setLast({ receipt, input });
      client.setQueryData(
        receiptKey(actor.id, receipt.event.id),
        receipt.event,
      );
      void client.invalidateQueries({
        queryKey: ['observations'],
        predicate: (q) => q.queryKey[1] !== 'receipt',
      });
      void client.invalidateQueries({ queryKey: ['evaluations'] });
      void client.invalidateQueries({ queryKey: ['settlement'] });
    },
    retry: false,
  });
  const edit = (delta: Partial<Draft>) => {
    setScenario('custom');
    setIssue('');
    mutation.reset();
    setDraft((d) => ({ ...d, ...delta }));
  };
  function choose(key: Scenario) {
    setIssue('');
    mutation.reset();
    setScenario(key);
    if (key !== 'duplicate' && key !== 'custom') setDraft(makeDraft(key));
  }
  function changeType(type: EventType) {
    const example = makeDraft(
      type === 'rain' ? 'monsoon' : type === 'heat' ? 'heatwave' : 'smog',
    );
    edit({ ...example, city: draft.city, endIST: draft.endIST });
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (mutation.isPending) return;
    setIssue('');
    try {
      const payload =
        scenario === 'duplicate' ? last?.input : buildInput(draft);
      if (!payload)
        throw new Error('Run a named or custom scenario before replaying it.');
      mutation.mutate(payload);
    } catch (err) {
      setIssue(errorText(err));
    }
  }
  const disabled = mutation.isPending;
  const problem = mutation.error;
  const rejection =
    problem instanceof ApiProblem && problem.code === 'OBSERVATION_REJECTED';
  const detail = rejection
    ? problem.details.find((v) => 'eventId' in v)
    : undefined;
  const rejectedId =
    detail &&
    'eventId' in detail &&
    typeof detail.eventId === 'string' &&
    /^[a-f\d]{24}$/i.test(detail.eventId)
      ? detail.eventId
      : null;
  const aggregations: Aggregation[] =
    draft.type === 'rain'
      ? ['total']
      : draft.type === 'heat'
        ? ['sustained']
        : ['sustained', 'average24h'];
  return (
    <Page
      title="Event simulator"
      help="Record an illustrative observation and inspect what the backend actually did. This form never supplies a payout amount or decision."
    >
      <Card>
        <div className="zc-weather-head">
          <h2>Observation input</h2>
          <Badge tone="simulated">Simulated</Badge>
        </div>
        <form onSubmit={submit} className="zc-weather-form">
          <fieldset disabled={disabled} className="zc-weather-form-fields">
            <legend className="zc-sr">Simulated observation</legend>
            <Field
              label="Named scenario"
              className="zc-weather-wide"
              hint="Choose an example, then adjust its readings if needed. Duplicate event reuses your last accepted request on this page."
            >
              <select
                value={scenario}
                onChange={(e) => choose(e.target.value as Scenario)}
              >
                {Object.entries(scenarios).map(([key, s]) => (
                  <option key={key} value={key}>
                    {s.label}
                  </option>
                ))}
                <option value="custom">Custom observation</option>
                <option disabled={!last} value="duplicate">
                  Duplicate event
                </option>
              </select>
            </Field>
            {scenario === 'duplicate' && last ? (
              <div className="zc-weather-replay zc-weather-wide">
                <p>
                  <strong>Replay the original input</strong>
                </p>
                <p>
                  {events[last.input.type].name} in {last.input.city}:{' '}
                  {last.input.value} {units[last.input.unit]}, ending{' '}
                  {ist(last.input.timestamp)}. Source: simulated.
                </p>
                <p>
                  The backend receives the identical timestamp, unit, duration
                  and value.
                </p>
              </div>
            ) : (
              <>
                <Field label="Event type">
                  <select
                    value={draft.type}
                    onChange={(e) => changeType(e.target.value as EventType)}
                  >
                    {eventTypes.map((t) => (
                      <option key={t} value={t}>
                        {events[t].name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Location">
                  <select
                    value={draft.city}
                    onChange={(e) =>
                      edit({ city: e.target.value as Draft['city'] })
                    }
                  >
                    {cities.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Severity preset"
                  className="zc-weather-wide"
                  hint="Presets change the example measurement only. The server determines severity separately for each policy using its saved terms."
                >
                  <select
                    value={draft.preset}
                    onChange={(e) => {
                      const p = e.target.value as Preset;
                      edit(
                        p === 'custom'
                          ? { preset: p }
                          : {
                              preset: p,
                              value: String(exampleValues[draft.type][p]),
                            },
                      );
                    }}
                  >
                    <option value="custom">Custom value</option>
                    <option value="moderate">Moderate example</option>
                    <option value="severe">Severe example</option>
                    <option value="extreme">Extreme example</option>
                  </select>
                </Field>
                <Field label="Measurement" hint={readingHelp[draft.type]}>
                  <input
                    type="number"
                    step={draft.type === 'aqi' ? 1 : 'any'}
                    min={draft.type === 'heat' ? undefined : 0}
                    max={draft.type === 'aqi' ? 500 : undefined}
                    required
                    value={draft.value}
                    onChange={(e) =>
                      edit({ value: e.target.value, preset: 'custom' })
                    }
                  />
                </Field>
                <Field label="Unit" hint="Set by the event type.">
                  <input readOnly value={units[readingUnits[draft.type]]} />
                </Field>
                <Field label="Measurement method">
                  <select
                    value={draft.aggregation}
                    onChange={(e) => {
                      const aggregation = e.target.value as Aggregation;
                      edit({
                        aggregation,
                        ...(aggregation === 'average24h'
                          ? { durationHours: '24' }
                          : {}),
                      });
                    }}
                  >
                    {aggregations.map((a) => (
                      <option key={a} value={a}>
                        {methods[a]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Duration (hours)">
                  <input
                    type="number"
                    min="1"
                    max="168"
                    step="1"
                    required
                    readOnly={draft.aggregation === 'average24h'}
                    value={draft.durationHours}
                    onChange={(e) => edit({ durationHours: e.target.value })}
                  />
                </Field>
                <Field
                  label="Window end in India (optional)"
                  className="zc-weather-wide"
                  hint="Leave blank to use the exact submission time. An explicit date and time is interpreted in IST (UTC+05:30)."
                >
                  <input
                    type="datetime-local"
                    step="1"
                    value={draft.endIST}
                    onChange={(e) => edit({ endIST: e.target.value })}
                  />
                </Field>
              </>
            )}
          </fieldset>
          {issue && (
            <ErrorState title="Check the observation" message={issue} />
          )}
          {mutation.isError && (
            <ErrorState
              title={rejection ? 'Observation rejected' : 'No result confirmed'}
              message={errorText(mutation.error)}
            >
              {rejection ? (
                <>
                  {rejectedId && (
                    <Link
                      className="zc-inline-link"
                      to={`/admin/events/${rejectedId}`}
                    >
                      Inspect rejected event
                    </Link>
                  )}
                  <p className="zc-subnote">
                    Change the reading or measurement window before submitting
                    again.
                  </p>
                </>
              ) : (
                <>
                  <p className="zc-subnote">
                    If the connection was interrupted, retry the identical
                    observation rather than creating a new window.
                  </p>
                  <Button
                    variant="secondary"
                    onClick={() => mutation.mutate(mutation.variables)}
                  >
                    Retry identical request
                  </Button>
                </>
              )}
            </ErrorState>
          )}
          <div className="zc-actions">
            <Button
              type="submit"
              disabled={disabled || !!(mutation.isError && !issue)}
            >
              {disabled
                ? 'Processing observation…'
                : scenario === 'duplicate'
                  ? 'Replay identical observation'
                  : 'Run simulation'}
            </Button>
            <Link to="/admin/events" className="zc-inline-link">
              View event monitor
            </Link>
          </div>
        </form>
      </Card>
      {last && (
        <section className="zc-cover-page" aria-label="Last confirmed result">
          <Toast tone={last.receipt.duplicate ? 'warning' : 'success'}>
            {last.receipt.duplicate
              ? 'Duplicate recognized. Showing the existing event.'
              : 'Simulation recorded.'}
          </Toast>
          <ReceiptRecord initial={last.receipt.event} actorId={actor.id} />
          <Link
            to={`/admin/events/${last.receipt.event.id}`}
            className="zc-inline-link"
          >
            Open event record
          </Link>
        </section>
      )}
    </Page>
  );
}
