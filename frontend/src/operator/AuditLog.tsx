import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';
import { z } from 'zod';
import type { User } from '../account/session';
import { apiPage, errorText } from '../api';
import { ist, pageSize } from '../cover/domain';
import { Page, Pager } from '../cover/parts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Skeleton,
} from '../ui';
import { Provenance } from '../weather/ObservationRecord';
import './audit.css';

const entriesInput = z.array(
  z.object({
    id: z.string().min(1),
    actorId: z.string().min(1).nullable(),
    action: z.string().min(1),
    entityType: z.string().min(1),
    entityId: z.string().min(1),
    createdAt: z.iso.datetime({ offset: true }),
    details: z.record(z.string(), z.unknown()),
  }),
);
type Entry = z.infer<typeof entriesInput>[number];
const base = {
  action: '',
  entityType: '',
  entityId: '',
  actorId: '',
  sort: 'newest',
};
type Filters = typeof base;
function readable(value: string) {
  const words = value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[._-]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
function display(v: unknown) {
  return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
}
function AuditEntry({ entry: e }: { entry: Entry }) {
  const source = e.details.source;
  return (
    <li className="zc-audit-entry">
      <div className="zc-audit-when">
        <time dateTime={e.createdAt}>{ist(e.createdAt)}</time>
        <small>{e.entityType}</small>
      </div>
      <div className="zc-audit-body">
        <div className="zc-audit-heading">
          <h3>{readable(e.action)}</h3>
          {source === 'live' || source === 'simulated' ? (
            <Provenance source={source} />
          ) : source !== undefined ? (
            <Badge tone="warning">Source not confirmed</Badge>
          ) : null}
        </div>
        <p className="zc-audit-ref">
          <span>Record ID</span> {e.entityId}
        </p>
        <p className="zc-audit-ref">
          <span>Actor</span> {e.actorId ?? 'System'}
        </p>
        <details>
          <summary>Recorded details</summary>
          <dl>
            <div>
              <dt>Action key</dt>
              <dd>{e.action}</dd>
            </div>
            <div>
              <dt>Audit ID</dt>
              <dd>{e.id}</dd>
            </div>
            {Object.entries(e.details).map(([key, value]) => (
              <div key={key}>
                <dt>{readable(key)}</dt>
                <dd>{display(value)}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </li>
  );
}
export default function AuditLog() {
  const user = useOutletContext<User>();
  const [draft, setDraft] = useState<Filters>(base),
    [active, setActive] = useState<Filters>(base),
    [page, setPage] = useState(1);
  const set = (k: keyof Filters, v: string) =>
    setDraft((prev) => ({ ...prev, [k]: v }));
  const apply = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setActive({
      ...draft,
      action: draft.action.trim(),
      entityType: draft.entityType.trim(),
      entityId: draft.entityId.trim(),
      actorId: draft.actorId.trim(),
    });
  };
  const filtered = !!(
    active.action ||
    active.entityId ||
    active.entityType ||
    active.actorId
  );
  const changed = Object.entries(draft).some(
    ([k, v]) => v !== base[k as keyof Filters],
  );
  const q = useQuery({
    queryKey: ['operator-audit', user.id, page, active],
    queryFn: async ({ signal }) => {
      const { data, meta } = await apiPage<unknown>('/admin/audit', {
        signal,
        params: {
          page,
          limit: pageSize,
          sort: active.sort,
          action: active.action || undefined,
          entityType: active.entityType || undefined,
          entityId: active.entityId || undefined,
          actorId: active.actorId || undefined,
        },
      });
      const parsed = entriesInput.safeParse(data);
      if (
        !parsed.success ||
        typeof meta.total !== 'number' ||
        !Number.isSafeInteger(meta.total) ||
        meta.total < 0
      )
        throw new Error(
          'The audit service returned an unreadable record. Refresh to try again.',
        );
      return { entries: parsed.data, total: meta.total };
    },
    retry: false,
  });
  return (
    <Page
      title="Audit log"
      help="Trace a change from the record it touched to the person or system that made it. All times are shown in India Standard Time."
    >
      <Card>
        <form aria-label="Audit filters" onSubmit={apply}>
          <h2>Find a record</h2>
          <div className="zc-audit-filters">
            <Field
              label="Action key"
              hint="Exact match, such as event.verified"
            >
              <input
                value={draft.action}
                maxLength={100}
                onChange={(e) => set('action', e.target.value)}
              />
            </Field>
            <Field label="Record type" hint="For example, event or payout">
              <input
                value={draft.entityType}
                maxLength={80}
                onChange={(e) => set('entityType', e.target.value)}
              />
            </Field>
            <Field label="Time order">
              <select
                value={draft.sort}
                onChange={(e) => set('sort', e.target.value)}
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </Field>
          </div>
          <details className="zc-audit-extra">
            <summary>Filter by reference</summary>
            <div className="zc-audit-filters">
              <Field label="Record ID">
                <input
                  value={draft.entityId}
                  maxLength={150}
                  onChange={(e) => set('entityId', e.target.value)}
                />
              </Field>
              <Field label="Actor ID" hint="24 hexadecimal characters">
                <input
                  value={draft.actorId}
                  maxLength={24}
                  pattern="[0-9A-Fa-f]{24}"
                  onChange={(e) => set('actorId', e.target.value)}
                />
              </Field>
            </div>
          </details>
          <div className="zc-actions">
            <Button type="submit">Apply filters</Button>
            <Button
              variant="quiet"
              disabled={!filtered && !changed && active.sort === base.sort}
              onClick={() => {
                setDraft(base);
                setActive(base);
                setPage(1);
              }}
            >
              Clear filters
            </Button>
          </div>
        </form>
      </Card>
      <Card className="zc-audit-register">
        <div className="zc-audit-heading">
          <h2>Recorded changes</h2>
          <Button
            variant="secondary"
            disabled={q.isFetching}
            onClick={() => void q.refetch()}
          >
            Refresh log
          </Button>
        </div>
        {q.isPending ? (
          <Skeleton label="Loading audit entries" />
        ) : q.isError ? (
          <ErrorState
            title="Could not load the audit log"
            message={errorText(q.error)}
            onRetry={() => void q.refetch()}
          />
        ) : (
          <>
            <p className="zc-subnote" role="status">
              {q.data.total} matching {q.data.total === 1 ? 'entry' : 'entries'}
            </p>
            {q.data.entries.length ? (
              <ol className="zc-audit-register-list" aria-label="Audit entries">
                {q.data.entries.map((e) => (
                  <AuditEntry key={e.id} entry={e} />
                ))}
              </ol>
            ) : (
              <EmptyState
                title={
                  filtered
                    ? 'No matching audit entries'
                    : 'No audit entries recorded'
                }
                description={
                  filtered
                    ? 'Try another exact action key or record reference.'
                    : 'Actions appear here after the backend records them.'
                }
              />
            )}
            <Pager
              page={page}
              limit={pageSize}
              total={q.data.total}
              onChange={setPage}
            />
          </>
        )}
      </Card>
    </Page>
  );
}
