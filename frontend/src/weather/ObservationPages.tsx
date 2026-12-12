import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import type { User } from '../account/session';
import { api, apiPage, errorText } from '../api';
import { events, eventTypes, ist, pageSize, words } from '../cover/domain';
import { Page, Pager } from '../cover/parts';
import { EvaluationPanel } from '../eligibility/Evaluations';
import { EventPayouts } from '../payments/Payouts';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Skeleton,
  Table,
} from '../ui';
import {
  EventState,
  ObservationRecord,
  Provenance,
  ReadingName,
  RecordedTrace,
} from './ObservationRecord';
import {
  methods,
  providerDescription,
  units,
  type Observation,
} from './observations';

function ObservationList({ admin }: { admin: boolean }) {
  const user = useOutletContext<User>();
  const [page, setPage] = useState(1);
  const [type, setType] = useState(''),
    [source, setSource] = useState(''),
    [sort, setSort] = useState('newest');
  const filter = (set: (v: string) => void, value: string) => {
    setPage(1);
    set(value);
  };
  const enabled = admin || !!user.profile;
  const feed = useQuery({
    queryKey: [
      'observations',
      admin ? 'admin' : 'local',
      user.id,
      user.profile?.city,
      page,
      type,
      source,
      sort,
    ],
    queryFn: ({ signal }) =>
      apiPage<Observation[]>(admin ? '/admin/events' : '/conditions', {
        params: {
          page,
          limit: pageSize,
          type: type || undefined,
          source: source || undefined,
          sort,
        },
        signal,
      }),
    retry: false,
    enabled,
  });
  return (
    <Page
      title={admin ? 'Event monitor' : 'Local conditions'}
      help={
        admin
          ? 'Inspect observations received by the platform. Each record keeps its own source and processing history.'
          : `Observation history${user.profile ? ` for ${user.profile.city}` : ''}. The label beside each reading tells you whether it came from a live provider or the simulator.`
      }
    >
      {admin ? (
        <Link className="zc-inline-link" to="/admin/simulator">
          Open event simulator
        </Link>
      ) : (
        <div className="zc-weather-forecast-link">
          <Link className="zc-inline-link" to="/worker/forecast">
            View 72-hour forecast
          </Link>
          <span>
            Advisory only; separate from recorded observations and payouts.
          </span>
        </div>
      )}
      {enabled && (
        <div className="zc-weather-filters" aria-label="Observation filters">
          <Field label="Disruption type">
            <select
              value={type}
              onChange={(e) => filter(setType, e.target.value)}
            >
              <option value="">All types</option>
              {eventTypes.map((t) => (
                <option key={t} value={t}>
                  {events[t].name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Data source">
            <select
              value={source}
              onChange={(e) => filter(setSource, e.target.value)}
            >
              <option value="">All sources</option>
              <option value="live">Live provider</option>
              <option value="simulated">Simulated</option>
            </select>
          </Field>
          <Field label="Time order">
            <select
              value={sort}
              onChange={(e) => filter(setSort, e.target.value)}
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </Field>
        </div>
      )}
      {!enabled ? (
        <EmptyState
          title="Choose your working city"
          description="Complete your work profile to see conditions for that city."
          action={
            <Link className="zc-inline-link" to="/worker/profile">
              Complete work profile
            </Link>
          }
        />
      ) : feed.isPending ? (
        <Skeleton label="Loading observations" />
      ) : feed.isError ? (
        <ErrorState
          title="Could not load observations"
          message={errorText(feed.error)}
          onRetry={() => void feed.refetch()}
        />
      ) : (
        <Card className="zc-weather-readings">
          <div className="zc-weather-head">
            <h2>
              {admin ? 'Received observations' : 'Observations in your area'}
            </h2>
            <Button
              variant="secondary"
              disabled={feed.isFetching}
              onClick={() => void feed.refetch()}
            >
              {feed.isFetching ? 'Refreshing…' : 'Refresh observations'}
            </Button>
          </div>
          {feed.data.data.length === 0 ? (
            <EmptyState
              title={
                source || type
                  ? 'No matching observations'
                  : 'No observations recorded'
              }
              description={
                source || type
                  ? 'Try a different disruption type or source.'
                  : admin
                    ? 'Run a simulation to add a clearly labeled test observation.'
                    : 'There are no observations to show for your working city. This does not mean conditions are safe or that an event occurred.'
              }
            />
          ) : (
            <Table
              caption={admin ? 'Event register' : 'Local observation history'}
              headers={
                admin
                  ? [
                      'Observation',
                      'Measurement',
                      'Window ends (IST)',
                      'Status',
                      'Record',
                    ]
                  : [
                      'Observation',
                      'Measurement',
                      'Window ends (IST)',
                      'Status',
                    ]
              }
            >
              <tbody>
                {feed.data.data.map((e) => (
                  <tr key={e.id}>
                    <th scope="row">
                      <ReadingName event={e} />
                      <span className="zc-weather-cell-note">{e.city}</span>
                      <Provenance source={e.source} />
                      {providerDescription(e) && (
                        <span className="zc-weather-cell-note">
                          {providerDescription(e)}
                        </span>
                      )}
                    </th>
                    <td>
                      <span className="zc-weather-meter">
                        {e.value.toLocaleString('en-IN')} {units[e.unit]}
                      </span>
                      <span className="zc-weather-cell-note">
                        {methods[e.aggregation]} over{' '}
                        {words(e.durationHours, 'hour')}
                      </span>
                    </td>
                    <td>
                      <time dateTime={e.windowEnd}>{ist(e.windowEnd)}</time>
                    </td>
                    <td>
                      <EventState status={e.status} />
                    </td>
                    {admin && (
                      <td>
                        <Link
                          className="zc-inline-link"
                          to={`/admin/events/${e.id}`}
                          aria-label={`Inspect ${events[e.type].name} in ${e.city} ending ${ist(e.windowEnd)}`}
                        >
                          Inspect event
                        </Link>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {feed.data.data.some(
            (e) =>
              e.source === 'live' &&
              e.type === 'aqi' &&
              (e.providerId === 'openaq' || e.providerId === 'open-meteo'),
          ) && (
            <p className="zc-subnote">
              Particulate-only estimates can be lower than the official
              multi-pollutant CPCB AQI.
            </p>
          )}
          <Pager
            page={page}
            limit={pageSize}
            total={feed.data.meta.total}
            onChange={setPage}
          />
        </Card>
      )}
    </Page>
  );
}
export function EventMonitor() {
  return <ObservationList admin />;
}
export function Conditions() {
  return <ObservationList admin={false} />;
}
export function EventDetail() {
  const { id } = useParams();
  const actor = useOutletContext<User>();
  const q = useQuery({
    queryKey: ['observations', 'detail', actor.id, id],
    queryFn: ({ signal }) =>
      api<Observation>(`/admin/events/${encodeURIComponent(id ?? '')}`, {
        signal,
      }),
    enabled: !!id,
    retry: false,
  });
  return (
    <Page
      title="Event record"
      help="The observation window and trace below come from the saved event."
    >
      <Link to="/admin/events" className="zc-inline-link">
        Back to event monitor
      </Link>
      {!id ? (
        <ErrorState
          title="Missing event reference"
          message="Choose an observation from the event monitor."
        />
      ) : q.isPending ? (
        <Skeleton label="Loading event record" />
      ) : q.isError ? (
        <ErrorState
          message={errorText(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <>
          <ObservationRecord event={q.data} />
          <RecordedTrace event={q.data} />
          <EvaluationPanel
            eventId={q.data.id}
            allowProcess={!!q.data.verifiedAt && q.data.status !== 'REJECTED'}
          />
          <EventPayouts eventId={q.data.id} />
          <Button
            variant="secondary"
            disabled={q.isFetching}
            onClick={() => void q.refetch()}
          >
            {q.isFetching ? 'Refreshing…' : 'Refresh record'}
          </Button>
        </>
      )}
    </Page>
  );
}
