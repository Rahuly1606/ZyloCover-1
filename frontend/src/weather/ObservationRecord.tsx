import { CloudRain, ThermometerSun, Wind } from 'lucide-react';
import { events, ist, words } from '../cover/domain';
import { Rows } from '../cover/parts';
import { Badge, Card, EmptyState } from '../ui';
import {
  methods,
  providerDescription,
  readableState,
  units,
  type Observation,
  type Source,
} from './observations';
import './weather.css';
const icons = { rain: CloudRain, heat: ThermometerSun, aqi: Wind };
export function Provenance({ source }: { source: Source }) {
  if (source === 'live') return <Badge tone="live">Live</Badge>;
  if (source === 'simulated') return <Badge tone="simulated">Simulated</Badge>;
  return <Badge tone="warning">Source not confirmed</Badge>;
}
export function ReadingName({ event }: { event: Observation }) {
  const Icon = icons[event.type];
  return (
    <span className="zc-weather-name">
      <Icon size={18} aria-hidden="true" />
      {events[event.type].name}
    </span>
  );
}
export function EventState({ status }: { status: string }) {
  const tone =
    status === 'REJECTED' || status === 'FAILED'
      ? 'error'
      : status === 'VERIFIED' || status === 'PROCESSED'
        ? 'success'
        : 'neutral';
  return <Badge tone={tone}>{readableState(status)}</Badge>;
}
export function ObservationRecord({ event }: { event: Observation }) {
  const provider = providerDescription(event);
  return (
    <Card className="zc-weather-record">
      <div className="zc-weather-head">
        <h2>
          <ReadingName event={event} />
        </h2>
        <Provenance source={event.source} />
      </div>
      <p className="zc-weather-value">
        {event.value.toLocaleString('en-IN')} <span>{units[event.unit]}</span>
      </p>
      <p className="zc-subnote">
        {event.city}. {methods[event.aggregation]} over{' '}
        {words(event.durationHours, 'hour')}.
      </p>
      <Rows
        rows={[
          ['Window opens', ist(event.windowStart)],
          ['Window closes', ist(event.windowEnd)],
          ['Record status', <EventState status={event.status} />],
          [
            'Verified at',
            event.verifiedAt ? ist(event.verifiedAt) : 'Not recorded',
          ],
          ...(provider ? [['Provider', provider] as [string, string]] : []),
          ['Event ID', event.id],
        ]}
      />
      {event.source === 'live' &&
        event.type === 'aqi' &&
        (event.providerId === 'openaq' ||
          event.providerId === 'open-meteo') && (
          <p className="zc-subnote">
            This particulate-only estimate can be lower than the official
            multi-pollutant CPCB AQI.
          </p>
        )}
      {event.rejectionReasons?.length ? (
        <div>
          <h3>Validation findings</h3>
          <ul>
            {event.rejectionReasons.map((r) => (
              <li key={`${r.field}-${r.code}`}>{r.message}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
export function RecordedTrace({ event }: { event: Observation }) {
  return (
    <Card className="zc-weather-trace">
      <h2>Processing trace</h2>
      <p className="zc-subnote">
        Steps saved by the server for this observation, in recorded order.
      </p>
      {event.trace?.length ? (
        <ol aria-label="Recorded processing steps">
          {event.trace.map((step, i) => (
            <li key={`${i}-${step.stage}`}>
              <div>
                <h3>{readableState(step.stage)}</h3>
                <p>{step.message}</p>
              </div>
              <time dateTime={step.at}>{ist(step.at)}</time>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          title="No steps recorded"
          description="Refresh the record to check for processing updates."
        />
      )}
    </Card>
  );
}
