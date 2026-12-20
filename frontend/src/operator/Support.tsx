import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';
import type { User } from '../account/session';
import { api, apiPage, errorText } from '../api';
import { Page, Pager } from '../cover/parts';
import { ist } from '../cover/domain';
import { Button, Card, ErrorState, Skeleton } from '../ui';
type Ticket = {
  _id: string;
  ownerId: string;
  category: string;
  question: string;
  resolution: string | null;
  createdAt: string;
  updatedAt: string;
};
export default function Support() {
  const user = useOutletContext<User>(),
    admin = user.role === 'admin';
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['tickets', user.id, page],
    queryFn: ({ signal }) =>
      apiPage<Ticket[]>('/support', { signal, params: { page, limit: 10 } }),
  });
  const save = useMutation({
    mutationFn: ({ id, form }: { id?: string; form: HTMLFormElement }) =>
      api('/support' + (id ? '/' + id : ''), {
        method: id ? 'PATCH' : 'POST',
        data: Object.fromEntries(new FormData(form)),
      }),
    onSuccess: async (_, v) => {
      v.form.reset();
      if (!v.id) setPage(1);
      await q.refetch();
    },
  });
  return (
    <Page
      title="Support desk"
      help="Use fictional information only. Never include passwords or bank details. A support response cannot change policy terms or payments."
    >
      {!admin && (
        <form
          className="zc-form"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ form: e.currentTarget });
          }}
        >
          <label>
            Topic
            <select name="category">
              {['Payout', 'Weather', 'Policy', 'Account'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            What happened?
            <textarea name="question" required maxLength={1000} rows={4} />
          </label>
          <Button type="submit" disabled={save.isPending}>
            Open ticket
          </Button>
        </form>
      )}
      {save.isError && (
        <p className="zc-issue" role="alert">
          {errorText(save.error)}
        </p>
      )}
      {save.isSuccess && <p role="status">Support record saved.</p>}
      <Button
        variant="quiet"
        disabled={q.isFetching}
        onClick={() => void q.refetch()}
      >
        Refresh tickets
      </Button>
      {q.isPending ? (
        <Skeleton label="Loading tickets" />
      ) : q.isError ? (
        <ErrorState
          message={errorText(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <>
          {!q.data.data.length && <p>No tickets yet.</p>}
          {q.data.data.map((t) => (
            <Card key={t._id} className="zc-pulse">
              <h2>
                {t.category} · {t.resolution ? 'Resolved' : 'Open'}
              </h2>
              <small>
                Ticket {t._id} · {ist(t.createdAt)}
              </small>
              {admin && <p>Worker {t.ownerId}</p>}
              <p>{t.question}</p>
              {t.resolution ? (
                <p>
                  <strong>Response · {ist(t.updatedAt)}</strong>
                  <br />
                  {t.resolution}
                </p>
              ) : (
                admin && (
                  <form
                    className="zc-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      save.mutate({ id: t._id, form: e.currentTarget });
                    }}
                  >
                    <label>
                      Final response to ticket {t._id}
                      <textarea
                        name="resolution"
                        required
                        maxLength={1000}
                        rows={3}
                      />
                    </label>
                    <Button type="submit" disabled={save.isPending}>
                      Send response and close
                    </Button>
                  </form>
                )
              )}
            </Card>
          ))}
          <Pager
            total={q.data.meta.total}
            page={page}
            limit={10}
            onChange={setPage}
          />
        </>
      )}
    </Page>
  );
}
