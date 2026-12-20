import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import axios, { type AxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { User } from '../account/session';
import App from '../App';
import {
  buildInput,
  makeDraft,
  type Observation,
  type SimulationInput,
} from './observations';
const admin: User = {
  id: 'test-admin',
  displayName: 'Test operator',
  email: 'operator@fixture.example',
  role: 'admin',
  profile: null,
  disabled: false,
};
const worker: User = {
  ...admin,
  id: 'test-rider',
  role: 'worker',
  profile: { city: 'Delhi', occupation: 'courier', platform: 'Test platform' },
};
const eventId = 'a710beef00000000000000ff';
const staticInput = buildInput(
  { ...makeDraft('heatwave'), endIST: '2024-09-14T15:30' },
  new Date('2024-09-15T00:00:00Z'),
);
const testRecord = (p = staticInput): Observation => ({
  ...p,
  id: eventId,
  windowStart: new Date(
    Date.parse(p.timestamp) - p.durationHours * 3600000,
  ).toISOString(),
  windowEnd: p.timestamp,
  verifiedAt: p.timestamp,
  status: 'VERIFIED',
  source: 'simulated',
  trace: [
    {
      stage: 'VERIFIED',
      message: 'Verified by fixture pipeline.',
      at: p.timestamp,
    },
  ],
});
const failure = (
  status: number,
  code: string,
  message: string,
  details: unknown[] = [],
) => ({
  isAxiosError: true,
  response: { status, data: { error: { code, message, details } } },
});
function mount(
  path: string,
  user: User,
  handler: (p: string, o: AxiosRequestConfig) => unknown,
  total?: number,
) {
  const req = vi.spyOn(axios, 'request').mockImplementation(async (o) => {
    const url = o.url?.replace('/api/v1', '') ?? '';
    const data =
      url === '/me'
        ? user
        : url.endsWith('/evaluations') || url === '/admin/payouts'
          ? []
          : await handler(url, o);
    return {
      data: {
        success: true,
        data,
        error: null,
        meta: {
          page: 1,
          limit: 12,
          total: total ?? (Array.isArray(data) ? data.length : 1),
        },
      },
    };
  });
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0 } },
        })
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return req;
}
const choose = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

describe('event simulator', () => {
  it('sends just server-accepted input fields and binds an implicit end time at submit', async () => {
    let input: SimulationInput | undefined;
    mount('/admin/simulator', admin, (url, o) => {
      expect(url).toBe('/admin/events/simulate');
      input = o.data;
      return { event: testRecord(input), duplicate: false };
    });
    await screen.findByRole('heading', { name: 'Event simulator' });
    expect(
      screen.getByRole('option', { name: 'Duplicate event' }),
    ).toBeDisabled();
    choose('Named scenario', 'heatwave');
    choose('Severity preset', 'extreme');
    const earliest = Date.now();
    click('Run simulation');
    expect(await screen.findByText('Simulation recorded.')).toBeVisible();
    expect(input).toEqual({
      type: 'heat',
      value: 48,
      unit: 'C',
      aggregation: 'sustained',
      city: 'Delhi',
      durationHours: 4,
      timestamp: expect.any(String),
    });
    expect(Date.parse(input!.timestamp)).toBeGreaterThanOrEqual(earliest);
    const trace = screen.getByRole('list', {
      name: 'Recorded processing steps',
    });
    expect(within(trace).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(trace).getByText('Verified by fixture pipeline.'),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Open event record' }),
    ).toHaveAttribute('href', `/admin/events/${eventId}`);
  });
  it('sends the exact saved payload for Duplicate event, including the IST override converted to UTC', async () => {
    const sent: SimulationInput[] = [];
    mount('/admin/simulator', admin, (_url, o) => {
      sent.push(o.data);
      return { event: testRecord(o.data), duplicate: sent.length === 2 };
    });
    await screen.findByRole('heading', { name: 'Event simulator' });
    choose('Named scenario', 'smog');
    choose('Measurement method', 'average24h');
    expect(screen.getByLabelText('Duration (hours)')).toHaveValue(24);
    choose('Window end in India (optional)', '2024-09-14T15:30:00');
    click('Run simulation');
    await screen.findByText('Simulation recorded.');
    choose('Named scenario', 'duplicate');
    click('Replay identical observation');
    expect(
      await screen.findByText(
        'Duplicate recognized. Showing the existing event.',
      ),
    ).toBeVisible();
    expect(sent[0]).toEqual({
      type: 'aqi',
      city: 'Delhi',
      unit: 'CPCB_AQI',
      value: 455,
      durationHours: 24,
      aggregation: 'average24h',
      timestamp: '2024-09-14T10:00:00.000Z',
    });
    expect(sent[1]).toEqual(sent[0]);
  });
  it('offers an identical retry after ambiguous network failure instead of inventing success', async () => {
    const sent: SimulationInput[] = [];
    mount('/admin/simulator', admin, (_url, o) => {
      sent.push(o.data);
      if (sent.length === 1)
        throw failure(
          503,
          'UNAVAILABLE',
          'Provider store temporarily unavailable.',
        );
      return { event: testRecord(o.data), duplicate: true };
    });
    await screen.findByRole('heading', { name: 'Event simulator' });
    click('Run simulation');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Provider store temporarily unavailable.',
    );
    expect(
      screen.queryByRole('heading', { name: 'Processing trace' }),
    ).not.toBeInTheDocument();
    click('Retry identical request');
    expect(
      await screen.findByText(
        'Duplicate recognized. Showing the existing event.',
      ),
    ).toBeVisible();
    expect(sent[1]).toEqual(sent[0]);
  });
  it('distinguishes a rejected event from an unknown outcome', async () => {
    mount('/admin/simulator', admin, () => {
      throw failure(
        400,
        'OBSERVATION_REJECTED',
        'Rainfall must cover exactly 24 hours.',
        [{ field: 'durationHours', code: 'RAIN_WINDOW', eventId }],
      );
    });
    await screen.findByRole('heading', { name: 'Event simulator' });
    choose('Duration (hours)', '8');
    click('Run simulation');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Observation rejected',
    );
    expect(
      screen.getByRole('link', { name: 'Inspect rejected event' }),
    ).toHaveAttribute('href', `/admin/events/${eventId}`);
    expect(
      screen.queryByRole('button', { name: 'Retry identical request' }),
    ).not.toBeInTheDocument();
  });
});

describe('observation histories', () => {
  it('shows backend source and trace when opening a saved operator record', async () => {
    const confirmed = {
      ...testRecord(),
      source: 'live' as const,
      providerId: 'test-provider',
    };
    mount('/admin/events', admin, (url) =>
      url === '/admin/events' ? [confirmed] : confirmed,
    );
    const table = await screen.findByRole('table', { name: 'Event register' });
    expect(within(table).getByText('Live')).toBeVisible();
    fireEvent.click(
      within(table).getByRole('link', { name: /Inspect Extreme heat/ }),
    );
    expect(
      await screen.findByRole('list', { name: 'Recorded processing steps' }),
    ).toHaveTextContent('Verified by fixture pipeline.');
    expect(screen.getByText('test-provider')).toBeVisible();
  });
  it('uses only the worker-scoped route, renders empty and retry states, and filters without supplying a city', async () => {
    let failing = true;
    const req = mount('/worker/conditions', worker, (url) => {
      expect(url).toBe('/conditions');
      if (failing)
        throw failure(
          503,
          'DB_UNAVAILABLE',
          'Records temporarily unavailable.',
        );
      return [];
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Records temporarily unavailable.',
    );
    failing = false;
    click('Try again');
    expect(await screen.findByText('No observations recorded')).toBeVisible();
    choose('Data source', 'live');
    expect(await screen.findByText('No matching observations')).toBeVisible();
    await waitFor(() =>
      expect(req).toHaveBeenCalledWith(
        expect.objectContaining({
          url: '/api/v1/conditions',
          params: {
            page: 1,
            limit: 12,
            type: undefined,
            source: 'live',
            sort: 'newest',
          },
        }),
      ),
    );
    expect(
      screen.queryByRole('link', { name: 'Inspect event' }),
    ).not.toBeInTheDocument();
  });
  it('does not fetch a city history when profile is missing', async () => {
    const req = mount(
      '/worker/conditions',
      { ...worker, profile: null },
      () => [],
    );
    expect(await screen.findByText('Choose your working city')).toBeVisible();
    expect(req.mock.calls.some(([o]) => o.url?.endsWith('/conditions'))).toBe(
      false,
    );
  });
});

const futureHours = Array.from({ length: 72 }, (_, i) => ({
  timestamp: new Date(Date.UTC(2026, 5, 10, i)).toISOString(),
  temperatureC: 34.5,
  precipitationMm: null,
  pm25: 19,
  pm10: 40,
}));
function modelForecast(city = 'Delhi') {
  return {
    kind: 'forecast',
    provider: 'open-meteo',
    model: true,
    city,
    issuedAt: '2026-06-09T23:12:00.000Z',
    hours: futureHours,
  };
}
describe('advisory forecast', () => {
  it('opens a separate screen with source attribution, unavailable values and 72 hours of selectable forecasts', async () => {
    const req = mount('/worker/conditions', worker, (url, options) => {
      if (url === '/conditions') return [];
      expect(url).toBe('/environment/forecast');
      expect(options.method).toBe('GET');
      return modelForecast(options.params.city);
    });
    fireEvent.click(
      await screen.findByRole('link', { name: 'View 72-hour forecast' }),
    );
    const outlook = await screen.findByRole('table', {
      name: 'Hourly outlook',
    });
    expect(
      screen.getByText('Advisory only. Forecasts never trigger a payout.'),
    ).toBeVisible();
    expect(screen.getByText('Model forecast')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open-Meteo' })).toHaveAttribute(
      'href',
      'https://open-meteo.com/en/docs',
    );
    expect(within(outlook).getAllByRole('row')).toHaveLength(25);
    expect(
      within(outlook).getAllByText('Precipitation: Unavailable'),
    ).toHaveLength(24);
    expect(within(outlook).getAllByText('Temperature: 34.5 °C')).toHaveLength(
      24,
    );
    fireEvent.click(screen.getByText('Plan a shift'));
    choose('First forecast reading (IST)', '68');
    choose('Shift length', '12');
    expect(screen.getByLabelText('First forecast reading (IST)')).toHaveValue(
      '60',
    );
    expect(screen.getByText(/Rain total · Incomplete/)).toBeVisible();
    choose('Forecast period', '2');
    const lastThird = within(outlook).getAllByRole('rowheader');
    expect(lastThird[0]?.firstElementChild).toHaveAttribute(
      'datetime',
      futureHours[48]!.timestamp,
    );
    expect(lastThird.at(-1)?.firstElementChild).toHaveAttribute(
      'datetime',
      futureHours[71]!.timestamp,
    );
    choose('Forecast city', 'Mumbai');
    expect(
      await screen.findByRole('heading', { name: 'Mumbai' }),
    ).toBeVisible();
    expect(screen.getByLabelText('Forecast period')).toHaveValue('0');
    expect(req.mock.calls.every(([o]) => o.method !== 'POST')).toBe(true);
  });
  it('reports an unavailable forecast and retries without showing fake values', async () => {
    let available = false;
    mount('/worker/forecast', worker, (url) => {
      expect(url).toBe('/environment/forecast');
      return available ? modelForecast() : { ...modelForecast(), hours: [] };
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Forecast unavailable',
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    available = true;
    click('Try again');
    expect(
      await screen.findByRole('table', { name: 'Hourly outlook' }),
    ).toBeVisible();
  });
  it('distinguishes station measurements and model-derived observations', async () => {
    const reading = testRecord();
    mount('/worker/conditions', worker, () => [
      {
        ...reading,
        id: 'heat-model',
        source: 'live',
        providerId: 'open-meteo',
      },
      {
        ...reading,
        id: 'pm-station',
        type: 'aqi',
        unit: 'CPCB_AQI',
        source: 'live',
        providerId: 'openaq',
      },
      {
        ...reading,
        id: 'pm-model',
        type: 'aqi',
        unit: 'CPCB_AQI',
        source: 'live',
        providerId: 'open-meteo',
      },
    ]);
    const history = await screen.findByRole('table', {
      name: 'Local observation history',
    });
    expect(
      within(history).getByText(
        'Open-Meteo weather model (not a station reading)',
      ),
    ).toBeVisible();
    expect(
      within(history).getByText(
        'OpenAQ station measurements (PM-only CPCB estimate)',
      ),
    ).toBeVisible();
    expect(
      within(history).getByText(
        'Open-Meteo CAMS model (PM-only CPCB estimate)',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/can be lower than the official multi-pollutant/),
    ).toBeVisible();
  });
});
