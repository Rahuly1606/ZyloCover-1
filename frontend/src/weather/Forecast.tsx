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
  city: z.enum(cities),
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
        await api('/environment/forecast', { params: { city }, signal }),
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
          <select
            value={city}
            onChange={(e) => {
              const chosen = cities.find((name) => name === e.target.value);
              if (chosen) {
                setCity(chosen);
                setPeriod(0);
              }
            }}
          >
            {cities.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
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
