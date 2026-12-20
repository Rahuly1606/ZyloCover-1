import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { inr, ist, pageSize, factor } from '../cover/domain';
import { Page, Pager, Rows } from '../cover/parts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Modal,
  Skeleton,
  Toast,
} from '../ui';
import { Provenance } from '../weather/ObservationRecord';
import {
  explanationHref,
  payoutList,
  statusText,
  statuses,
  useRegister,
  type Payout,
  type Status,
} from './records';
import './payments.css';

function State({ status }: { status: Status }) {
  const tone =
    status === 'PAID'
      ? 'success'
      : status === 'FAILED'
        ? 'error'
        : status === 'UNDER_REVIEW'
          ? 'warning'
          : 'info';
  return <Badge tone={tone}>{statusText[status]}</Badge>;
}
function Amount({ p }: { p: Payout }) {
  return (
    <div className="zc-pay-amount">
      <strong>{p.amountPaise === null ? 'Not set' : inr(p.amountPaise)}</strong>
      <span>Simulated amount</span>
    </div>
  );
}
function Reasons({ record }: { record: Payout }) {
  return (
    <Link
      to={explanationHref(record.eventId, record.policyId)}
      className="zc-inline-link"
    >
      See eligibility reasons
    </Link>
  );
}
export function LatestPayout() {
  const q = useRegister('/payouts', payoutList, 1, { limit: 1 });
  const p = q.data?.items[0];
  return (
    <Card className="zc-pay-latest">
      <section aria-label="Latest simulated payout">
        <div className="zc-pay-head">
          <h2>Latest simulated payout</h2>
          <Button
            variant="secondary"
            disabled={q.isFetching}
            onClick={() => void q.refetch()}
          >
            Refresh dashboard
          </Button>
        </div>
        {q.isPending ? (
          <Skeleton label="Loading your latest payout" />
        ) : q.isError ? (
          <ErrorState
            title="Could not load the latest payout"
            message={errorText(q.error)}
            onRetry={() => void q.refetch()}
          />
        ) : p ? (
          <>
            <div className="zc-pay-summary">
              <Amount p={p} />
              <State status={p.status} />
            </div>
            <p className="zc-subnote">
              {p.status === 'PAID' && p.paidAt ? 'Recorded as paid' : 'Opened'}{' '}
              <time
                dateTime={
                  p.status === 'PAID' && p.paidAt ? p.paidAt : p.createdAt
                }
              >
                {ist(p.status === 'PAID' && p.paidAt ? p.paidAt : p.createdAt)}
              </time>
              . No real funds move.
            </p>
            <div className="zc-actions">
              <Reasons record={p} />
              <Link className="zc-inline-link" to="/worker/payouts">
                View payout history
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="zc-subnote">
              No simulated payouts recorded. An event may have an eligibility
              explanation even when no payout is due.
            </p>
            <Link to="/worker/explanations" className="zc-inline-link">
              View my eligibility checks
            </Link>
          </>
        )}
      </section>
    </Card>
  );
}
// Display only the snapshot returned with this authorization. Never derive a new amount here.
const inputs: Record<string, string> = {
  dailyBenefitPaise: 'Daily benefit',
  tier: 'Saved weekly tier',
  dailyRemainingPaise: 'Shared daily balance',
  weeklyRemainingPaise: 'Weekly balance',
  severity: 'Severity',
  severityPercent: 'Severity multiplier',
  coveredDays: 'Covered days',
  uncappedPaise: 'Uncapped amount',
  perEventLimitPaise: 'Per-event cap',
  perEventRemainingPaise: 'Per-event balance before payout',
  annualLimitPaise: 'Annual cap',
  paidThisPolicyYearPaise: 'Already paid this policy year',
  reservedThisPolicyYearPaise: 'Previously reserved this policy year',
  annualRemainingPaise: 'Annual balance before payout',
  amountPaise: 'Calculated amount',
};
function Calculation({ p }: { p: Payout }) {
  const c = p.calculation;
  const rows: [string, ReactNode][] = Object.entries(inputs).flatMap(
    ([key, label]) => {
      const v = c?.[key];
      if ((key === 'severity' || key === 'tier') && typeof v === 'string')
        return [[label, v] as [string, ReactNode]];
      if (typeof v !== 'number' || !Number.isFinite(v)) return [];
      return [
        [
          label,
          key.endsWith('Paise')
            ? inr(v)
            : key === 'severityPercent'
              ? factor(v)
              : v.toLocaleString('en-IN'),
        ] as [string, ReactNode],
      ];
    },
  );
  const limits = Object.keys(inputs).filter(
    (k) => k.endsWith('RemainingPaise') && c?.[k] === p.amountPaise,
  );
  return rows.length ? (
    <>
      {typeof p.amountPaise === 'number' &&
        typeof c?.uncappedPaise === 'number' &&
        c.uncappedPaise > p.amountPaise &&
        limits.length > 0 && (
          <p>
            The severity benefit of {inr(c.uncappedPaise)} was limited to{' '}
            {inr(p.amountPaise)} by the following balances —{' '}
            {limits.map((k) => inputs[k]!.toLowerCase()).join(', ')}.
          </p>
        )}
      <Rows rows={rows} />
      <Button variant="secondary" onClick={() => window.print()}>
        Print payout history
      </Button>
    </>
  ) : (
    <p className="zc-subnote">
      No calculation inputs recorded for this payout.
    </p>
  );
}
function Register({ admin, eventId }: { admin: boolean; eventId?: string }) {
  const [page, setPage] = useState(1),
    [filter, setFilter] = useState<Status | ''>(''),
    [confirm, setConfirm] = useState<Payout | null>(null);
  const client = useQueryClient();
  const q = useRegister(
    admin ? '/admin/payouts' : '/payouts',
    payoutList,
    page,
    { ...(eventId ? { eventId } : {}), ...(filter ? { status: filter } : {}) },
  );
  const retry = useMutation({
    mutationFn: (id: string) =>
      api(`/admin/payouts/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
        data: {},
      }),
    retry: false,
    onSuccess: async () => {
      setConfirm(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['settlement'] }),
        client.invalidateQueries({ queryKey: ['observations'] }),
        client.invalidateQueries({ queryKey: ['evaluations'] }),
      ]);
    },
  });
  const title = eventId
    ? 'Payouts for this event'
    : admin
      ? 'Payout register'
      : 'My simulated payouts';
  return (
    <Card className="zc-pay-register">
      <section aria-label={title}>
        <div className="zc-pay-head">
          <h2>{title}</h2>
          <Button
            variant="secondary"
            disabled={q.isFetching}
            onClick={() => void q.refetch()}
          >
            Refresh payouts
          </Button>
        </div>
        {admin && !eventId && (
          <Field label="Payout status">
            <select
              value={filter}
              onChange={(e) => {
                setPage(1);
                setFilter(e.target.value as Status | '');
              }}
            >
              <option value="">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {statusText[s]}
                </option>
              ))}
            </select>
          </Field>
        )}
        {retry.isSuccess && (
          <Toast tone="success">
            Retry request completed. The register shows the saved state.
          </Toast>
        )}
        {q.isPending ? (
          <Skeleton label="Loading payout register" />
        ) : q.isError ? (
          <ErrorState
            title="Could not load payout records"
            message={errorText(q.error)}
            onRetry={() => void q.refetch()}
          />
        ) : !q.data.items.length ? (
          <EmptyState
            title={
              filter
                ? 'No payouts with this status'
                : 'No simulated payouts recorded'
            }
            description={
              eventId
                ? 'No payout record was returned for this event. Check the policy evaluations for the reasons.'
                : filter
                  ? 'Choose another status to view other records.'
                  : 'Check the eligibility explanations for decisions that did not produce a payout.'
            }
            action={
              !admin && (
                <Link to="/worker/explanations" className="zc-inline-link">
                  View my eligibility checks
                </Link>
              )
            }
          />
        ) : (
          <div className="zc-pay-rows">
            {q.data.items.map((p) => (
              <article
                aria-label={`Payout ${p.id}`}
                key={p.id}
                className="zc-pay-record"
              >
                <div className="zc-pay-summary">
                  <Amount p={p} />
                  <State status={p.status} />
                </div>
                <p className="zc-subnote">
                  Recorded{' '}
                  <time dateTime={p.createdAt}>{ist(p.createdAt)}</time>.
                  Observation source: <Provenance source={p.source} />
                </p>
                {p.reason && <p>{p.reason}</p>}
                {p.nextRetryAt && (
                  <p className="zc-subnote">
                    Automatic retry scheduled for{' '}
                    <time dateTime={p.nextRetryAt}>{ist(p.nextRetryAt)}</time>.
                  </p>
                )}
                <details className="zc-pay-detail">
                  <summary>Payout calculation and references</summary>
                  <Calculation p={p} />
                  <Rows
                    rows={[
                      ['Payout reference', p.id],
                      ['Policy reference', p.policyId],
                      ['Event reference', p.eventId],
                      ['Processing attempts', p.attempts],
                      ...(p.paidAt
                        ? [
                            ['Paid (simulated) at', ist(p.paidAt)] as [
                              string,
                              ReactNode,
                            ],
                          ]
                        : []),
                    ]}
                  />
                </details>
                <div className="zc-actions">
                  {!admin ? (
                    <Reasons record={p} />
                  ) : (
                    <>
                      {!eventId && (
                        <Link
                          className="zc-inline-link"
                          to={`/admin/events/${encodeURIComponent(p.eventId)}`}
                        >
                          Inspect event and rules
                        </Link>
                      )}
                      {p.status === 'FAILED' &&
                        !p.nextRetryAt &&
                        p.calculation &&
                        p.amountPaise !== null &&
                        p.amountPaise > 0 && (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              retry.reset();
                              setConfirm(p);
                            }}
                          >
                            Retry failed payout
                          </Button>
                        )}
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
        {q.isSuccess && (
          <Pager
            page={page}
            limit={pageSize}
            total={q.data.meta.total}
            onChange={setPage}
          />
        )}
        <Modal
          open={!!confirm}
          title="Retry this simulated payout?"
          description="This requests another attempt against the existing record. It does not create a new payment or change the amount."
          onClose={() => {
            if (!retry.isPending) setConfirm(null);
          }}
          footer={
            <>
              <Button
                variant="secondary"
                disabled={retry.isPending}
                onClick={() => setConfirm(null)}
              >
                Go back
              </Button>
              <Button
                disabled={retry.isPending || !confirm}
                onClick={() => {
                  if (confirm) retry.mutate(confirm.id);
                }}
              >
                {retry.isPending ? 'Requesting retry…' : 'Confirm retry'}
              </Button>
            </>
          }
        >
          {confirm && (
            <p className="zc-pay-ref">Payout reference: {confirm.id}</p>
          )}
          {retry.isError && (
            <ErrorState
              title="Retry was not confirmed"
              message={errorText(retry.error)}
            />
          )}
        </Modal>
      </section>
    </Card>
  );
}
export function EventPayouts({ eventId }: { eventId: string }) {
  return <Register key={eventId} admin eventId={eventId} />;
}
export function WorkerPayouts() {
  return (
    <Page
      title="Payout history"
      help="These are simulated payout records, not bank transfers. A pending or under-review record is not a payment."
    >
      <Register admin={false} />
      <Link to="/worker/transactions" className="zc-inline-link">
        View transaction ledger
      </Link>
    </Page>
  );
}
export function AdminPayouts() {
  return (
    <Page
      title="Payout management"
      help="Inspect saved payout calculations and retry failed records. Amounts and authorization come from the server’s rules."
    >
      <Register admin />
    </Page>
  );
}
