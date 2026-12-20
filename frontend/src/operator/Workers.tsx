import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiPage, api, errorText } from '../api';
import type { User } from '../account/session';
import { Page, Pager } from '../cover/parts';
import { Button, Card, ErrorState, Modal, Skeleton } from '../ui';

export default function Workers() {
  const [email, setEmail] = useState(''),
    [page, setPage] = useState(1),
    [target, setTarget] = useState<User | null>(null);
  const client = useQueryClient();
  const list = useQuery({
    queryKey: ['workers', page, email],
    queryFn: ({ signal }) =>
      apiPage<User[]>('/admin/workers', {
        signal,
        params: { page, limit: 12, email: email || undefined },
      }),
  });
  const change = useMutation({
    mutationFn: (worker: User) =>
      api('/admin/workers/' + worker.id + '/status', {
        method: 'PATCH',
        data: { disabled: !worker.disabled },
      }),
    onSuccess: async () => {
      setTarget(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['workers'] }),
        client.invalidateQueries({ queryKey: ['pulse'] }),
      ]);
    },
  });
  return (
    <Page
      title="Worker accounts"
      help="Look up a worker by exact email and manage sign-in access. Changes are audited."
    >
      <form
        className="zc-form"
        onSubmit={(e) => {
          e.preventDefault();
          setEmail(String(new FormData(e.currentTarget).get('email')).trim());
          setPage(1);
        }}
      >
        <label>
          Worker email
          <input
            name="email"
            type="email"
            placeholder="Leave blank to list all workers"
          />
        </label>
        <Button type="submit">Search workers</Button>
      </form>
      {list.isPending ? (
        <Skeleton label="Loading accounts" />
      ) : list.isError ? (
        <ErrorState
          message={errorText(list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <>
          {!list.data.data.length && (
            <p role="status">
              No matching accounts. Check the email or clear your search.
            </p>
          )}
          {list.data.data.map((w) => (
            <Card key={w.id} className="zc-pulse">
              <h2>{w.displayName}</h2>
              <p>
                {w.email} · {w.profile?.city ?? 'No work area'} ·{' '}
                {w.disabled ? 'Disabled' : 'Enabled'}
              </p>
              <Button
                variant="secondary"
                aria-label={
                  (w.disabled ? 'Restore access for ' : 'Disable access for ') +
                  w.email
                }
                disabled={change.isPending}
                onClick={() => {
                  change.reset();
                  setTarget(w);
                }}
              >
                {w.disabled ? 'Restore access' : 'Disable access'}
              </Button>
            </Card>
          ))}
          <Pager
            total={list.data.meta.total}
            page={page}
            limit={12}
            onChange={setPage}
          />
        </>
      )}
      {target && (
        <Modal
          open
          title={target.disabled ? 'Restore access?' : 'Disable access?'}
          onClose={() => {
            if (!change.isPending) setTarget(null);
          }}
        >
          <p>Change sign-in access for {target.email}?</p>
          {change.isError && <p role="alert">{errorText(change.error)}</p>}
          <Button
            disabled={change.isPending}
            onClick={() => change.mutate(target)}
          >
            {change.isPending ? 'Updating…' : 'Confirm change'}
          </Button>
        </Modal>
      )}
    </Page>
  );
}
