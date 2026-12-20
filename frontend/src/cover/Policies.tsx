import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import type { User } from '../account/session';
import { occupationText } from '../account/session';
import { api, apiPage, errorText } from '../api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Modal,
  Skeleton,
  Table,
  Toast,
} from '../ui';
import { inr, ist, pageSize, type Policy } from './domain';
import {
  Page,
  Pager,
  PolicyStatus,
  PremiumBreakdown,
  Rows,
  TermsSheet,
} from './parts';
export function Policies() {
  const u = useOutletContext<User>();
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['policies', u.id, page],
    queryFn: ({ signal }) =>
      apiPage<Policy[]>('/policies', {
        params: { page, limit: pageSize },
        signal,
      }),
    retry: false,
  });
  return (
    <Page
      title="My policies"
      help="Open a policy to check its saved terms, validity or next action."
    >
      {query.isPending ? (
        <Skeleton label="Loading policies" />
      ) : query.isError ? (
        <ErrorState
          message={errorText(query.error)}
          onRetry={() => void query.refetch()}
        />
      ) : !query.data.data.length ? (
        <EmptyState
          title="No policies yet"
          description="Choose a plan and save a draft to get started."
          action={
            <Link to="/worker/plans" className="zc-inline-link">
              Browse plans
            </Link>
          }
        />
      ) : (
        <Card>
          <Table
            caption="Your policy record"
            headers={[
              'Saved plan',
              'Status',
              'Working city',
              'Simulated premium',
              'Valid until',
            ]}
          >
            <tbody>
              {query.data.data.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link
                      className="zc-inline-link"
                      to={`/worker/policies/${p.id}`}
                    >
                      {p.snapshot.name}
                    </Link>{' '}
                    <small>v{p.snapshot.version}</small>
                  </td>
                  <td>
                    <PolicyStatus status={p.status} />
                  </td>
                  <td>{p.coverageCity}</td>
                  <td>{inr(p.premium.premiumPaise)}</td>
                  <td>{ist(p.endsAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pager
            page={page}
            total={query.data.meta.total}
            limit={pageSize}
            onChange={setPage}
          />
        </Card>
      )}
    </Page>
  );
}
export function PolicyDetail() {
  const { id = '' } = useParams();
  return <PolicyRecord id={id} key={id} />;
}
function PolicyRecord({ id }: { id: string }) {
  const u = useOutletContext<User>(),
    qc = useQueryClient();
  const [confirm, setConfirm] = useState<'activate' | 'cancel' | null>(null),
    [message, setMessage] = useState('');
  const q = useQuery({
    queryKey: ['policy', u.id, id],
    queryFn: ({ signal }) => api<Policy>(`/policies/${id}`, { signal }),
    retry: false,
  });
  const stopRenew = useMutation({
    mutationFn: () =>
      api<Policy>('/pricing/stop-renewal', { method: 'POST', data: { id } }),
    onSuccess: (policy) => {
      qc.setQueryData(['policy', u.id, id], policy);
    },
  });
  const act = useMutation({
    mutationFn: (action: 'activate' | 'cancel') =>
      api<Policy>(`/policies/${id}/${action}`, { method: 'POST', data: {} }),
    onSuccess: async (p, action) => {
      qc.setQueryData(['policy', u.id, id], p);
      setConfirm(null);
      setMessage(
        action === 'activate'
          ? 'Simulated policy activated.'
          : 'Policy cancelled.',
      );
      await qc.invalidateQueries({ queryKey: ['policies', u.id] });
    },
    onError: () => {
      setConfirm(null);
      void q.refetch();
    },
  });
  const p = q.data;
  return (
    <Page
      title={p?.snapshot.name ?? 'Policy record'}
      help="This record uses the plan version saved with your policy, not the latest marketplace price."
    >
      <Link to="/worker/policies" className="zc-inline-link">
        All policies
      </Link>
      {q.isPending ? (
        <Skeleton label="Loading policy" />
      ) : q.isError ? (
        <ErrorState
          message={errorText(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : (
        p && (
          <>
            <div className="zc-cover-title">
              <PolicyStatus status={p.status} />
              <Badge>Saved version {p.snapshot.version}</Badge>
            </div>
            {message && (
              <Toast tone="success" onDismiss={() => setMessage('')}>
                {message}
              </Toast>
            )}
            {act.isError && (
              <Toast tone="error">
                {errorText(act.error)} Check the current status before trying
                again.
              </Toast>
            )}
            <Card>
              <h2>Coverage record</h2>
              <Rows
                rows={[
                  ['Policy reference', p.id],
                  ['Coverage city', p.coverageCity],
                  ['Occupation at issue', occupationText[p.occupation]],
                  ['Starts', p.startsAt ? ist(p.startsAt) : 'Not yet active'],
                  ['Ends', ist(p.endsAt)],
                  ...(p.cancelledAt
                    ? [['Cancelled', ist(p.cancelledAt)] as [string, string]]
                    : []),
                  ['Paid this policy year', inr(p.paidPaise)],
                  ['Reserved for settlement', inr(p.reservedPaise)],
                ]}
              />
              {(p.status === 'ACTIVE' || p.status === 'DRAFT') && (
                <div className="zc-actions zc-cover-action">
                  {p.status === 'DRAFT' && (
                    <Button
                      disabled={act.isPending}
                      onClick={() => {
                        act.reset();
                        setConfirm('activate');
                      }}
                    >
                      Activate simulated policy
                    </Button>
                  )}
                  {p.status === 'ACTIVE' && (
                    <Button
                      variant="quiet"
                      disabled={act.isPending}
                      onClick={() => {
                        act.reset();
                        setConfirm('cancel');
                      }}
                    >
                      Cancel policy
                    </Button>
                  )}
                </div>
              )}
            </Card>
            {p.snapshot.terms.weekly ? (
              <Card>
                <h2>Weekly terms</h2>
                <p>
                  Simulated debit {inr(p.premium.premiumPaise)} / Initial wait{' '}
                  {p.snapshot.terms.waitingHours} hours /{' '}
                  {p.renewWeekly && p.status === 'ACTIVE'
                    ? 'Automatic renewal'
                    : 'No automatic renewal'}
                </p>
                <p>
                  {p.renewWeekly && p.status === 'ACTIVE' && (
                    <Button
                      disabled={stopRenew.isPending}
                      onClick={() => stopRenew.mutate()}
                    >
                      Stop weekly renewal
                    </Button>
                  )}
                  {stopRenew.isError && (
                    <span role="alert">{errorText(stopRenew.error)}</span>
                  )}
                </p>
                <p>
                  Shared daily limit {inr(p.snapshot.terms.dailyBenefitPaise)} /
                  Weekly limit {inr(p.snapshot.terms.weekly.weeklyLimitPaise)} /
                  Rolling annual limit {inr(p.snapshot.terms.annualLimitPaise)}
                </p>
                {Object.entries(p.snapshot.terms.weekly.perils).map(
                  ([type, bands]) => (
                    <p key={type}>
                      {type}:{' '}
                      {bands
                        .map(
                          (b) =>
                            b.id +
                            ' from ' +
                            b.threshold +
                            ' at ' +
                            b.multiplierBps / 100 +
                            '%',
                        )
                        .join(', ')}
                    </p>
                  ),
                )}
              </Card>
            ) : (
              <>
                <PremiumBreakdown
                  quote={p.premium}
                  title="Saved simulated premium"
                />
                <TermsSheet terms={p.snapshot.terms} />
                <Button variant="secondary" onClick={() => window.print()}>
                  Print or save policy as PDF
                </Button>
              </>
            )}
            <Modal
              open={!!confirm}
              title={
                confirm === 'cancel'
                  ? 'Cancel this policy?'
                  : 'Activate this simulated policy?'
              }
              description={
                confirm === 'cancel'
                  ? 'Cancellation cannot be undone. This policy will not cover later events.'
                  : 'The saved waiting period and validity dates apply. No real premium will be charged.'
              }
              onClose={() => {
                if (!act.isPending) setConfirm(null);
              }}
              footer={
                <>
                  <Button
                    disabled={act.isPending}
                    variant="secondary"
                    onClick={() => setConfirm(null)}
                  >
                    Go back
                  </Button>
                  <Button
                    disabled={act.isPending}
                    variant={confirm === 'cancel' ? 'danger' : 'primary'}
                    onClick={() => confirm && act.mutate(confirm)}
                  >
                    {act.isPending
                      ? 'Saving…'
                      : confirm === 'cancel'
                        ? 'Confirm cancellation'
                        : 'Confirm activation'}
                  </Button>
                </>
              }
            >
              <p>
                {p.snapshot.name} · saved version {p.snapshot.version} ·{' '}
                {inr(p.premium.premiumPaise)} simulated premium
              </p>
            </Modal>
          </>
        )
      )}
    </Page>
  );
}
