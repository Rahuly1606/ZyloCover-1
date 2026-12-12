import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
  Table,
} from '../ui';
import { ist, inr, pageSize } from '../cover/domain';
import { Page, Pager } from '../cover/parts';
import { Provenance } from '../weather/ObservationRecord';
import {
  explanationHref,
  notificationList,
  transactionList,
  useRegister,
} from './records';
import './payments.css';

export function Transactions() {
  const [page, setPage] = useState(1);
  const q = useRegister('/transactions', transactionList, page);
  return (
    <Page
      title="Transaction ledger"
      help="A receipt appears here only when the backend records a simulated transaction. This is not a bank statement."
    >
      <Card>
        <div className="zc-pay-head">
          <h2>Recorded transactions</h2>
          <Button
            variant="secondary"
            disabled={q.isFetching}
            onClick={() => void q.refetch()}
          >
            Refresh transactions
          </Button>
        </div>
        {q.isPending ? (
          <Skeleton label="Loading your transaction ledger" />
        ) : q.isError ? (
          <ErrorState
            title="Could not load the ledger"
            message={errorText(q.error)}
            onRetry={() => void q.refetch()}
          />
        ) : !q.data.items.length ? (
          <EmptyState
            title="No simulated transactions yet"
            description="An eligibility decision alone does not create a transaction."
            action={
              <Link to="/worker/payouts" className="zc-inline-link">
                View payout history
              </Link>
            }
          />
        ) : (
          <Table
            caption="Simulated transaction receipts"
            headers={[
              'Recorded (IST)',
              'Amount (simulated INR)',
              'Payout reference',
              'Explanation',
            ]}
          >
            <tbody>
              {q.data.items.map((t) => (
                <tr key={t.id}>
                  <th scope="row">
                    <time dateTime={t.createdAt}>{ist(t.createdAt)}</time>
                  </th>
                  <td className="zc-ledger-amount">{inr(t.amountPaise)}</td>
                  <td className="zc-pay-ref">
                    {t.payoutId}
                    {t.source && (
                      <div>
                        Observation: <Provenance source={t.source} />
                      </div>
                    )}
                  </td>
                  <td>
                    <Link
                      to={explanationHref(t.eventId, t.policyId)}
                      className="zc-inline-link"
                    >
                      View event explanation
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {q.isSuccess && (
          <Pager
            page={page}
            limit={pageSize}
            total={q.data.meta.total}
            onChange={setPage}
          />
        )}
      </Card>
    </Page>
  );
}
export function Notifications() {
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const q = useRegister('/notifications', notificationList, page);
  const mark = useMutation({
    mutationFn: (id: string) =>
      api(`/notifications/${encodeURIComponent(id)}/read`, {
        method: 'PATCH',
        data: {},
      }),
    retry: false,
    onSuccess: async () => {
      await client.invalidateQueries({
        queryKey: ['settlement'],
        predicate: (query) => query.queryKey.includes('/notifications'),
      });
    },
  });
  return (
    <Page
      title="Notifications"
      help="Read the updates saved for your account. Marking a message as read does not change your policy or payout."
    >
      <Card>
        <div className="zc-pay-head">
          <h2>Worker inbox</h2>
          <Button
            variant="secondary"
            disabled={q.isFetching}
            onClick={() => void q.refetch()}
          >
            Refresh notifications
          </Button>
        </div>
        {mark.isError && (
          <ErrorState
            title="Message was not confirmed as read"
            message={errorText(mark.error)}
          />
        )}
        {q.isPending ? (
          <Skeleton label="Loading notifications" />
        ) : q.isError ? (
          <ErrorState
            title="Could not load your inbox"
            message={errorText(q.error)}
            onRetry={() => void q.refetch()}
          />
        ) : !q.data.items.length ? (
          <EmptyState
            title="No notifications yet"
            description="Policy evaluation and payout updates will appear here when they are recorded for you."
          />
        ) : (
          <div className="zc-pay-rows">
            {q.data.items.map((n) => (
              <article
                key={n.id}
                aria-label={n.title}
                className="zc-pay-record"
              >
                <div className="zc-pay-head">
                  <h3>{n.title}</h3>
                  <Badge tone={n.readAt ? 'neutral' : 'info'}>
                    {n.readAt ? 'Read' : 'Unread'}
                  </Badge>
                </div>
                <p>{n.message}</p>
                <p className="zc-subnote">
                  <time dateTime={n.createdAt}>{ist(n.createdAt)}</time>
                  {n.source && (
                    <>
                      . Observation source: <Provenance source={n.source} />
                    </>
                  )}
                </p>
                <div className="zc-actions">
                  {!n.readAt && (
                    <Button
                      variant="secondary"
                      disabled={mark.isPending}
                      onClick={() => mark.mutate(n.id)}
                    >
                      {mark.isPending && mark.variables === n.id
                        ? 'Marking as read…'
                        : 'Mark as read'}
                    </Button>
                  )}
                  {n.eventId && (
                    <Link
                      to={explanationHref(n.eventId)}
                      className="zc-inline-link"
                    >
                      View event explanation
                    </Link>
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
      </Card>
    </Page>
  );
}
