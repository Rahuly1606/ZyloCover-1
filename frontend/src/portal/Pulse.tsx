import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, errorText } from '../api';
import { Card, ErrorState, Skeleton, Button } from '../ui';
import { inr, ist } from '../cover/domain';
import { Rows } from '../cover/parts';

type Coverage = {
  id: string;
  name: string;
  ready: string;
  ends: string;
  renew?: boolean;
  premium: number;
  daily: number;
  eventLimit: number;
  annualRemainingPaise: number;
  dailyRemainingPaise?: number;
  weeklyRemainingPaise?: number;
  weeklyLimit?: number;
};
type Summary = {
  now: string;
  city?: string;
  coverage: Coverage | null;
  archive?: { validDays: Record<string, number>; to: string };
  reading?: { windowEnd: string; type: string; providerId?: string };
};
type Operations = {
  workers: number;
  active: number;
  failed: number;
  pending: number;
  latest?: { city: string; windowEnd: string };
};
function usePulse<T>(path: string, id: string) {
  return useQuery({
    queryKey: ['pulse', id, path],
    queryFn: ({ signal }) => api<T>(path, { signal }),
    refetchInterval: 60000,
    retry: false,
  });
}
export function OperationsPanel({ id }: { id: string }) {
  const q = usePulse<Operations>('/admin/operations', id);
  if (q.isPending) return <Skeleton label="Loading operations" />;
  if (q.isError)
    return (
      <ErrorState
        message={errorText(q.error)}
        onRetry={() => void q.refetch()}
      />
    );
  const o = q.data;
  return (
    <section className="zc-pulse">
      <dl className="zc-counts">
        {Object.entries({
          'Enabled workers': o.workers,
          'Active policies': o.active,
          'Pending payouts': o.pending,
          'Failed payouts': o.failed,
        }).map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{n}</dd>
          </div>
        ))}
      </dl>
      <p className="zc-subnote">
        {o.latest
          ? 'Latest verified live window across all cities ended in ' +
            o.latest.city +
            ' at ' +
            ist(o.latest.windowEnd)
          : 'No verified live observations yet.'}
      </p>
    </section>
  );
}
const reminderKey = 'zylo-term-reminder-hours';
const options = [0, 6, 24, 48, 72];
function TermReminder({ ends, now }: { ends: string; now: string }) {
  const [hours, setHours] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(reminderKey) ?? 24);
      return options.includes(saved) ? saved : 24;
    } catch {
      return 24;
    }
  });
  const [temporary, setTemporary] = useState(false);
  return (
    <>
      <details className="zc-evidence">
        <summary>Term reminder settings</summary>
        <div className="zc-form">
          <label>
            Show a dashboard reminder on this browser
            <select
              value={hours}
              onChange={(e) => {
                const n = Number(e.target.value);
                setHours(n);
                try {
                  localStorage.setItem(reminderKey, String(n));
                  setTemporary(false);
                } catch {
                  setTemporary(true);
                }
              }}
            >
              {options.map((h) => (
                <option key={h} value={h}>
                  {h ? h + ' hours before the term ends' : 'Off'}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p>
          Applies to all users of this browser. No messages are sent outside the
          dashboard.
        </p>
        {temporary && (
          <p role="status">
            Storage is unavailable. This choice lasts until you leave the page.
          </p>
        )}
      </details>
      {hours > 0 && Date.parse(ends) - Date.parse(now) <= hours * 3600000 && (
        <p role="status">
          This term ends within {hours} hours. Review your coverage before it
          ends.
        </p>
      )}
    </>
  );
}
export function CoveragePanel({ id }: { id: string }) {
  const q = usePulse<Summary>('/overview', id);
  if (q.isPending) return <Skeleton label="Checking coverage" />;
  if (q.isError)
    return (
      <ErrorState
        message={errorText(q.error)}
        onRetry={() => void q.refetch()}
      />
    );
  const { now, city, coverage: c, reading, archive } = q.data;
  const waiting = c && Date.parse(c.ready) > Date.parse(now);
  const exhausted =
    c &&
    [
      c.dailyRemainingPaise,
      c.weeklyRemainingPaise,
      c.annualRemainingPaise,
    ].includes(0);
  return (
    <Card className="zc-pulse">
      <div className="zc-actions">
        <h2>
          {!c
            ? 'No active coverage'
            : waiting
              ? 'Waiting period'
              : exhausted
                ? 'Benefit limit reached'
                : 'Coverage active'}
        </h2>
        <Button
          variant="quiet"
          disabled={q.isFetching}
          onClick={() => void q.refetch()}
        >
          Refresh coverage
        </Button>
      </div>
      {c ? (
        <>
          <p>
            {c.name} · {city} · {inr(c.premium)} simulated premium
          </p>
          {waiting && <p role="status">Waiting period ends {ist(c.ready)}.</p>}
          <p>
            Current term ends {ist(c.ends)}.{' '}
            {c.renew === true
              ? 'Weekly renewal enabled.'
              : c.renew === false
                ? 'Weekly renewal off.'
                : ''}
          </p>
          <TermReminder ends={c.ends} now={now} />
          <Rows
            rows={[
              ['Daily benefit', inr(c.daily)],
              ['Per-event ceiling', inr(c.eventLimit)],
              ['Annual balance', inr(c.annualRemainingPaise)],
            ]}
          />
          {c.weeklyLimit !== undefined && (
            <>
              <p>Today · {inr(c.dailyRemainingPaise!)} remaining</p>
              <p>
                This week · {inr(c.weeklyRemainingPaise!)} of{' '}
                {inr(c.weeklyLimit)} remaining
              </p>
              <progress
                aria-label="Weekly benefit remaining"
                value={c.weeklyRemainingPaise}
                max={c.weeklyLimit}
              />
              <p className="zc-subnote">
                A complete observation must fall after the wait and within
                coverage. Each peril can pay once per IST day. Balances include
                reservations.
              </p>
            </>
          )}
          <Link className="zc-inline-link" to={'/worker/policies/' + c.id}>
            Inspect saved coverage
          </Link>
        </>
      ) : (
        <Link className="zc-inline-link" to="/worker/benefit-calculator">
          Compare weekly options and check availability
        </Link>
      )}
      {city && (
        <section className="zc-evidence">
          <h3>{city} · Weather evidence</h3>
          <p>
            {reading
              ? 'Latest verified live ' +
                reading.type +
                ' window ended ' +
                ist(reading.windowEnd) +
                ' (' +
                (reading.providerId || 'live feed') +
                ').'
              : 'No verified live readings yet.'}
          </p>
          {reading &&
            Date.parse(now) - Date.parse(reading.windowEnd) > 86400000 && (
              <p role="status">
                This observation is over a day old. Current conditions are
                unknown.
              </p>
            )}
          <p>
            {archive
              ? 'Valid days through ' +
                archive.to +
                ' · ' +
                Object.entries(archive.validDays)
                  .map(([k, v]) => k + ' ' + v)
                  .join(' · ')
              : 'No local archive yet. Weekly activation may be restricted.'}
          </p>
          <p className="zc-subnote">
            Forecasts cannot trigger payouts. The calculator checks plan
            availability.
          </p>
        </section>
      )}
    </Card>
  );
}
