import { CitySelect } from '../account/CitySelect';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useOutletContext } from 'react-router-dom';
import { z } from 'zod';
import { cities, type Profile, type User } from '../account/session';
import { api } from '../api';
import { ist } from '../cover/domain';
import { Page } from '../cover/parts';
import { Badge, Card, ErrorState, Field, Skeleton, Table } from '../ui';
import './weather.css';

const forecastSchema = z.strictObject({
  kind: z.literal('forecast'),
  provider: z.literal('open-meteo'),
  model: z.literal(true),
  city: z.string().min(1),
  issuedAt: z.iso.datetime(),
  hours: z
    .array(
      z.strictObject({
        timestamp: z.iso.datetime(),
        precipitationMm: z.number().nonnegative().nullable(),
        temperatureC: z.number().nullable(),
        pm25: z.number().nonnegative().nullable(),
        pm10: z.number().nonnegative().nullable(),
      }),
    )
    .length(72),
});
const formatValue = (value: number | null, unit: string) =>
  value === null
    ? 'Unavailable'
    : `${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })} ${unit}`;
const DAY_HOURS = 24;
function ShiftPlanner({
  hours,
}: {
  hours: z.infer<typeof forecastSchema>['hours'];
}) {
  const [start, setStart] = useState(0),
    [duration, setDuration] = useState(4);
  const shift = hours.slice(start, start + duration);
  const temperatures = shift.flatMap((h) =>
    h.temperatureC === null ? [] : [h.temperatureC],
  );
  const rain = shift.flatMap((h) =>
    h.precipitationMm === null ? [] : [h.precipitationMm],
  );
  return (
    <details className="zc-evidence">
      <summary>Plan a shift</summary>
      <div className="zc-form">
        <label>
          First forecast reading (IST)
          <select
            value={start}
            onChange={(e) => setStart(Number(e.target.value))}
          >
            {hours.slice(0, 73 - duration).map((h, i) => (
              <option key={h.timestamp} value={i}>
                {ist(h.timestamp)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Shift length
          <select
            value={duration}
            onChange={(e) => {
              const n = Number(e.target.value);
              setDuration(n);
              setStart(Math.min(start, 72 - n));
            }}
          >
            {[2, 4, 6, 8, 10, 12].map((n) => (
              <option key={n} value={n}>
                {n} hours
              </option>
            ))}
          </select>
        </label>
      </div>
      <p role="status">
        Rain total ·{' '}
        {rain.length === duration
          ? formatValue(
              rain.reduce((a, b) => a + b, 0),
              'mm',
            )
          : 'Incomplete'}{' '}
        · Peak temperature ·{' '}
        {temperatures.length === duration
          ? formatValue(Math.max(...temperatures), '°C')
          : 'Incomplete'}
      </p>
      <p className="zc-subnote">
        These hourly model estimates do not determine eligibility.
      </p>
    </details>
  );
}
function Outlook({
  hours,
}: {
  hours: z.infer<typeof forecastSchema>['hours'];
}) {
  const temperatures = hours.flatMap((h) =>
    h.temperatureC == null ? [] : [h.temperatureC],
  );
  const rain = hours.flatMap((h) =>
    h.precipitationMm == null ? [] : [h.precipitationMm],
  );
  const pm = hours.flatMap((h) => (h.pm25 == null ? [] : [h.pm25]));
  const stats = [
    [
      'Peak temperature',
      temperatures.length
        ? formatValue(Math.max(...temperatures), '\u00b0C')
        : 'No data',
    ],
    [
      'Rain total',
      rain.length === 24
        ? formatValue(
            rain.reduce((a, b) => a + b, 0),
            'mm',
          )
        : 'Incomplete',
    ],
    [
      'Peak PM2.5',
      pm.length ? formatValue(Math.max(...pm), '\u00b5g/m\u00b3') : 'No data',
    ],
  ];
  const high = Math.max(...temperatures),
    low = Math.min(...temperatures);
  const y = (v: number) => 84 - (68 * (v - low)) / Math.max(1, high - low);
  const clock = (date: string) =>
    new Date(date).toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  return (
    <>
      <div className="zc-outlook">
        {stats.map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {temperatures.length > 1 && (
        <figure className="zc-hour-chart">
          <figcaption>
            <span>Temperature trend</span>
            <span>
              {low.toFixed(1)} to {high.toFixed(1)} &deg;C
            </span>
          </figcaption>
          <svg
            viewBox="0 0 460 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {[16, 50, 84].map((v) => (
              <line
                key={v}
                x1={0}
                y1={v}
                x2={460}
                y2={v}
                stroke="#cedfdd"
                strokeDasharray="4 4"
              />
            ))}
            {hours.map(({ temperatureC: v }, i) => {
              const prev = hours[i - 1]?.temperatureC;
              return v == null || prev == null ? null : (
                <line
                  key={i}
                  x1={(i - 1) * 20}
                  y1={y(prev)}
                  x2={20 * i}
                  y2={y(v)}
                  stroke="#08776d"
                  strokeWidth={3}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </svg>
          <div>
            {[0, 8, 16, 23].map((i) => (
              <span key={i}>{clock(hours[i]!.timestamp)}</span>
            ))}
          </div>
        </figure>
      )}
    </>
  );
}

export default function Forecast() {
  const user = useOutletContext<User>();
  const [city, setCity] = useState<Profile['city']>(
    user.profile?.city ?? cities[0],
  );
  const [period, setPeriod] = useState(0);
  const forecast = useQuery({
    queryKey: ['forecast', user.id, city],
    queryFn: async ({ signal }) => {
      const parsed = forecastSchema.safeParse(
        await api('/environment/forecast', {
          params: { city, partial: '1' },
          signal,
        }),
      );
      if (!parsed.success || parsed.data.city !== city)
        throw new Error('Forecast unavailable.');
      return parsed.data;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  return (
    <Page
      title="72-hour forecast"
      help="Advisory only. Forecasts never trigger a payout."
    >
      <div className="zc-forecast-controls">
        <Field label="Forecast city">
          <CitySelect
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              setPeriod(0);
            }}
          />
        </Field>
        <Link className="zc-inline-link" to="/worker/conditions">
          Back to local conditions
        </Link>
      </div>
      {forecast.isPending ? (
        <Skeleton label="Loading forecast" />
      ) : forecast.isError ? (
        <ErrorState
          title="Forecast unavailable"
          message="Weather or air-quality forecasts could not be loaded for this city. This does not tell you whether conditions are safe."
          onRetry={() => void forecast.refetch()}
        />
      ) : (
        <Card className="zc-forecast-sheet">
          <div className="zc-weather-head">
            <h2>{forecast.data.city}</h2>
            <Badge tone="info">Model forecast</Badge>
          </div>
          <p className="zc-subnote">
            Last fetched{' '}
            <time dateTime={forecast.data.issuedAt}>
              {ist(forecast.data.issuedAt)}
            </time>
            . This is not an observation record.
          </p>
          <ShiftPlanner key={forecast.data.city} hours={forecast.data.hours} />
          <Field label="Forecast period" className="zc-forecast-period">
            <select
              value={period}
              onChange={(e) => setPeriod(Number(e.target.value))}
            >
              <option value={0}>Next 24 hours</option>
              <option value={1}>Hours 25–48</option>
              <option value={2}>Hours 49–72</option>
            </select>
          </Field>
          {forecast.data.hours.some((h) => Object.values(h).includes(null)) && (
            <p role="status" className="zc-message">
              Some forecast readings are missing. Unavailable values do not mean
              zero.
            </p>
          )}
          <Outlook
            hours={forecast.data.hours.slice(period * 24, (period + 1) * 24)}
          />
          <Table
            className="zc-forecast-table"
            caption="Hourly outlook"
            headers={['Time (IST)', 'Weather', 'Particulate matter']}
          >
            <tbody>
              {forecast.data.hours
                .slice(period * DAY_HOURS, (period + 1) * DAY_HOURS)
                .map((h) => (
                  <tr key={h.timestamp}>
                    <th scope="row">
                      <time dateTime={h.timestamp}>{ist(h.timestamp)}</time>
                    </th>
                    <td>
                      <span>
                        Temperature: {formatValue(h.temperatureC, '°C')}
                      </span>
                      <span>
                        Precipitation: {formatValue(h.precipitationMm, 'mm')}
                      </span>
                    </td>
                    <td>
                      <span>PM2.5: {formatValue(h.pm25, 'µg/m³')}</span>
                      <span>PM10: {formatValue(h.pm10, 'µg/m³')}</span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </Table>
          <p className="zc-subnote zc-forecast-credit">
            Weather models from{' '}
            <a className="zc-inline-link" href="https://open-meteo.com/en/docs">
              Open-Meteo
            </a>
            . Air-quality model data from the{' '}
            <a
              className="zc-inline-link"
              href="https://atmosphere.copernicus.eu/"
            >
              Copernicus Atmosphere Monitoring Service (CAMS)
            </a>{' '}
            via Open-Meteo. Missing values are left unavailable.
          </p>
        </Card>
      )}
    </Page>
  );
}
