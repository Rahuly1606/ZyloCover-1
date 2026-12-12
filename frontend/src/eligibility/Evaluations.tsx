import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import type { User } from '../account/session';
import { api, apiPage, errorText } from '../api';
import { events, ist, pageSize, words } from '../cover/domain';
import { Page, Pager } from '../cover/parts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
  Toast,
} from '../ui';
import { Provenance } from '../weather/ObservationRecord';
import './eligibility.css';

const outcomes = ['ELIGIBLE', 'INELIGIBLE', 'NEEDS_REVIEW'] as const;
const result = z.object({
  id: z.string(),
  policyId: z.string(),
  eventId: z.string(),
  policyName: z.string(),
  source: z.enum(['live', 'simulated']),
  eventType: z.enum(['rain', 'heat', 'aqi']),
  city: z.string(),
  windowEnd: z.string(),
  createdAt: z.string(),
  outcome: z.enum(outcomes),
  severity: z.enum(['moderate', 'severe', 'extreme']).nullable(),
  coveredDays: z.number().int().nonnegative().nullable(),
  ruleResults: z.array(
    z.object({
      code: z.string(),
      label: z.string(),
      passed: z.boolean().nullable(),
      reason: z.string(),
    }),
  ),
});
const rowsSchema = z.array(result);
type Evaluation = z.infer<typeof result>;
const titles = {
  ELIGIBLE: 'Eligible',
  INELIGIBLE: 'Not eligible',
  NEEDS_REVIEW: 'Needs review',
} as const;
const tones = {
  ELIGIBLE: 'success',
  INELIGIBLE: 'neutral',
  NEEDS_REVIEW: 'warning',
} as const;

/** The browser presents the saved decision. It never recomputes eligibility or payment. */
function RuleRecord({
  item,
  worker,
  expanded = false,
}: {
  item: Evaluation;
  worker: boolean;
  expanded?: boolean;
}) {
  const firstUnmet = item.ruleResults.find((r) => r.passed === false)?.reason;
  const firstUncertain = item.ruleResults.find(
    (r) => r.passed === null,
  )?.reason;
  return (
    <article
      className="zc-eval-record"
      aria-label={`${item.policyName}: ${titles[item.outcome]}`}
    >
      <div className="zc-eval-title">
        <h4>{item.policyName}</h4>
        <Badge tone={tones[item.outcome]}>{titles[item.outcome]}</Badge>
      </div>
      <p className="zc-eval-context">
        <span>
          {events[item.eventType].name} in {item.city}
        </span>{' '}
        <Provenance source={item.source} />
      </p>
      <p className="zc-subnote">
        Window closed{' '}
        <time dateTime={item.windowEnd}>{ist(item.windowEnd)}</time>.
      </p>
      <p className="zc-eval-reason">
        {item.outcome === 'ELIGIBLE'
          ? 'This policy qualified under the recorded rules. This result is not a payment receipt.'
          : item.outcome === 'NEEDS_REVIEW'
            ? `An operator needs to review this case. It has not been denied.${firstUncertain ? ' ' + firstUncertain : ''}`
            : (firstUnmet ??
              'The recorded decision is not eligible. Read the checks below for the policy-specific reasons.')}
      </p>
      <details className="zc-eval-details" open={expanded || undefined}>
        <summary>
          Rule-by-rule explanation <span>({item.ruleResults.length})</span>
        </summary>
        {item.ruleResults.length ? (
          <ol aria-label="Saved policy checks">
            {item.ruleResults.map((rule, i) => (
              <li key={`${i}-${rule.code}`}>
                <div>
                  <strong>{rule.label}</strong>
                  <Badge
                    tone={
                      rule.passed === true
                        ? 'success'
                        : rule.passed === false
                          ? 'neutral'
                          : 'warning'
                    }
                  >
                    {rule.passed === true
                      ? 'Met'
                      : rule.passed === false
                        ? 'Not met'
                        : 'Unresolved'}
                  </Badge>
                </div>
                <p>{rule.reason}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p>No rule details were included in the saved result.</p>
        )}
        <p className="zc-subnote">
          Recorded <time dateTime={item.createdAt}>{ist(item.createdAt)}</time>.{' '}
          {item.severity && `Policy severity: ${item.severity}. `}
          {item.coveredDays !== null &&
            `Evaluated duration: ${words(item.coveredDays, 'covered day')}.`}
        </p>
        <p className="zc-eval-id">Policy reference: {item.policyId}</p>
        {worker && (
          <Link
            to={`/worker/policies/${encodeURIComponent(item.policyId)}`}
            className="zc-inline-link"
          >
            View saved policy terms
          </Link>
        )}
      </details>
    </article>
  );
}

function useEvaluations(
  scope: 'worker' | 'admin',
  actorId: string,
  page: number,
  eventId?: string,
  policyId?: string,
) {
  return useQuery({
    queryKey: [
      'evaluations',
      scope,
      actorId,
      eventId ?? 'own',
      policyId ?? 'all',
      page,
    ],
    queryFn: async ({ signal }) => {
      const path =
        scope === 'worker'
          ? '/evaluations'
          : `/admin/events/${encodeURIComponent(eventId!)}/evaluations`;
      const raw = await apiPage<unknown>(path, {
        params: {
          page,
          limit: pageSize,
          ...(scope === 'worker' && eventId ? { eventId } : {}),
          ...(scope === 'worker' && policyId ? { policyId } : {}),
        },
        signal,
      });
      const parsed = rowsSchema.safeParse(raw.data);
      if (!parsed.success)
        throw new Error(
          'The service returned an unreadable eligibility record. Refresh to try again.',
        );
      return { items: parsed.data, meta: raw.meta };
    },
    retry: false,
  });
}

/** Only admin routes mount this panel. Server authorization is still mandatory. */
export function EvaluationPanel({
  eventId,
  allowProcess = true,
}: {
  eventId: string;
  allowProcess?: boolean;
}) {
  return (
    <EventResults key={eventId} eventId={eventId} allowProcess={allowProcess} />
  );
}
function EventResults({
  eventId,
  allowProcess,
}: {
  eventId: string;
  allowProcess: boolean;
}) {
  const actor = useOutletContext<User>();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const q = useEvaluations('admin', actor.id, page, eventId);
  const processEvent = useMutation({
    mutationFn: () =>
      api<unknown>(`/admin/events/${encodeURIComponent(eventId)}/process`, {
        method: 'POST',
        data: {},
      }),
    onSuccess: async () => {
      // No payment or decision is inferred from a successful POST; read persisted records instead.
      await Promise.all([
        client.invalidateQueries({ queryKey: ['observations'] }),
        client.invalidateQueries({ queryKey: ['evaluations'] }),
        client.invalidateQueries({ queryKey: ['settlement'] }),
      ]);
    },
    retry: false,
  });
  return (
    <Card className="zc-eval-panel">
      <section aria-label="Policy evaluations">
        <div className="zc-weather-head">
          <h2>Policy evaluations</h2>
          {allowProcess && (
            <Button
              variant="secondary"
              disabled={processEvent.isPending}
              onClick={() => processEvent.mutate()}
            >
              {processEvent.isPending ? 'Processing event…' : 'Process event'}
            </Button>
          )}
        </div>
        <p className="zc-subnote">
          Compare the checks saved for each policy. Processing runs the same
          backend pipeline for this event; it does not set a payout from this
          screen.
        </p>
        {processEvent.isSuccess && (
          <Toast tone="success">
            Processing request completed. Check the saved records for the
            outcome.
          </Toast>
        )}
        {processEvent.isError && (
          <ErrorState
            title="Processing was not confirmed"
            message={errorText(processEvent.error)}
          />
        )}
        {q.isPending ? (
          <Skeleton label="Loading policy evaluations" />
        ) : q.isError ? (
          <ErrorState
            title="Could not load policy evaluations"
            message={errorText(q.error)}
            onRetry={() => void q.refetch()}
          />
        ) : !q.data.items.length ? (
          <EmptyState
            title="No evaluations on this page"
            description={
              allowProcess
                ? 'No policy results were returned. Process the event to check for applicable policies; an empty list is not a denial.'
                : 'This observation has no policy results to show.'
            }
          />
        ) : (
          <>
            <p className="zc-eval-caption">
              Grouped by recorded outcome on page {page}.
              {q.data.meta.total !== undefined &&
                ` ${words(q.data.meta.total, 'evaluation')} in total.`}
            </p>
            <div className="zc-eval-groups">
              {outcomes.map((outcome) => {
                const items = q.data.items.filter((r) => r.outcome === outcome);
                return (
                  <section
                    key={outcome}
                    className={
                      'zc-eval-group zc-eval-group--' + outcome.toLowerCase()
                    }
                    aria-label={`${titles[outcome]} policies`}
                  >
                    <h3>
                      {titles[outcome]} <span>{items.length} on this page</span>
                    </h3>
                    {items.length ? (
                      items.map((item) => (
                        <RuleRecord key={item.id} item={item} worker={false} />
                      ))
                    ) : (
                      <p className="zc-subnote">None on this page.</p>
                    )}
                  </section>
                );
              })}
            </div>
          </>
        )}
        {q.isSuccess && (
          <Pager
            page={page}
            limit={pageSize}
            total={q.data.meta.total}
            onChange={setPage}
          />
        )}
      </section>
    </Card>
  );
}

export function WorkerExplanations() {
  const [params] = useSearchParams();
  const eventId = params.get('eventId') || undefined,
    policyId = params.get('policyId') || undefined;
  return (
    <WorkerChecks
      key={JSON.stringify([eventId, policyId])}
      eventId={eventId}
      policyId={policyId}
    />
  );
}
function WorkerChecks({
  eventId,
  policyId,
}: {
  eventId?: string;
  policyId?: string;
}) {
  const actor = useOutletContext<User>();
  const [page, setPage] = useState(1);
  const q = useEvaluations('worker', actor.id, page, eventId, policyId);
  return (
    <Page
      title="Why was I (not) paid?"
      help="See which policy rules were met for each observation. Eligibility explains whether you qualify, not whether a simulated payment has been recorded."
    >
      {(eventId || policyId) && (
        <Link className="zc-inline-link" to="/worker/explanations">
          Show all my explanations
        </Link>
      )}
      {q.isPending ? (
        <Skeleton label="Loading your explanations" />
      ) : q.isError ? (
        <ErrorState
          title="Could not load your explanations"
          message={errorText(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <Card className="zc-eval-panel">
          <div className="zc-weather-head">
            <h2>Your policy checks</h2>
            <Button
              variant="secondary"
              disabled={q.isFetching}
              onClick={() => void q.refetch()}
            >
              {q.isFetching ? 'Refreshing…' : 'Refresh explanations'}
            </Button>
          </div>
          {q.data.items.length ? (
            <div className="zc-eval-worker">
              {q.data.items.map((item) => (
                <RuleRecord
                  key={item.id}
                  item={item}
                  worker
                  expanded={!!(eventId || policyId)}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              title="No explanations recorded"
              description="A record appears when an observation is evaluated against your policy. No record does not mean your policy was rejected."
              action={
                <Link to="/worker/policies" className="zc-inline-link">
                  View my policies
                </Link>
              }
            />
          )}
          <Pager
            page={page}
            limit={pageSize}
            total={q.data.meta.total}
            onChange={setPage}
          />
        </Card>
      )}
    </Page>
  );
}
