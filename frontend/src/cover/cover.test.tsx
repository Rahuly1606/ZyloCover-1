import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import { describe, expect, it, vi } from 'vitest';
import App from '../App';
import type { User } from '../account/session';
import type { Plan, Policy, Premium, Terms } from './domain';

// Response fixtures only: production UI has no sample prices or workers.
const worker: User = {
  id: 'test-worker',
  role: 'worker',
  email: 'test@fixture.example',
  displayName: 'Account fixture',
  disabled: false,
  profile: {
    city: 'Mumbai',
    occupation: 'delivery',
    platform: 'Fixture platform',
  },
};
const admin: User = {
  ...worker,
  id: 'test-admin',
  role: 'admin',
  profile: null,
};
const terms: Terms = {
  basePremiumPaise: 1245,
  dailyBenefitPaise: 71400,
  perEventLimitPaise: 160000,
  annualLimitPaise: 400000,
  waitingHours: 6,
  termDays: 90,
  tierPercent: 105,
  occupationPercent: { delivery: 110, courier: 104, other: 100 },
  cityPercent: { Mumbai: 102, Delhi: 109, Bengaluru: 101 },
  coveredTypes: ['rain', 'heat'],
  rules: {
    rain: { threshold: 65, durationHours: 24, severe: 90, extreme: 180 },
    heat: { threshold: 41, durationHours: 3, severe: 44, extreme: 47 },
    aqi: { threshold: 410, durationHours: 3, severe: 440, extreme: 475 },
  },
  severityPercent: { moderate: 100, severe: 125, extreme: 150 },
  excludedOccupations: ['other'],
};
const a: Plan = {
    id: 'alpha',
    name: 'Shift A',
    version: 3,
    active: true,
    terms,
  },
  b: Plan = {
    ...a,
    id: 'beta',
    name: 'Shift B',
    terms: { ...terms, dailyBenefitPaise: 81200 },
  };
const premium: Premium = {
  basePremiumPaise: 1245,
  occupationPercent: 110,
  cityPercent: 102,
  tierPercent: 105,
  premiumPaise: 1467,
};
function policy(): Policy {
  return {
    id: 'saved',
    planId: a.id,
    ownerId: worker.id,
    status: 'DRAFT',
    coverageCity: 'Mumbai',
    occupation: 'delivery',
    startsAt: null,
    endsAt: null,
    cancelledAt: null,
    snapshot: {
      name: 'Saved shift',
      version: 2,
      terms: { ...terms, dailyBenefitPaise: 66660 },
    },
    premium,
    paidPaise: 0,
    reservedPaise: 0,
  };
}
const rejected = (status: number, message: string) => ({
  isAxiosError: true,
  response: {
    status,
    data: { success: false, error: { code: 'TEST_ERROR', message } },
  },
});
type Callback = (path: string, method: string, data: unknown) => unknown;
function setup(path: string, handler: Callback, user: User = worker) {
  const requests = vi.spyOn(axios, 'request').mockImplementation(async (o) => {
    const url = (o.url ?? '').replace('/api/v1', '');
    const data =
      url === '/me' ? user : await handler(url, o.method ?? 'GET', o.data);
    return {
      data: {
        success: true,
        data,
        error: null,
        meta: {
          page: 1,
          limit: 12,
          total: Array.isArray(data) ? data.length : 1,
        },
      },
    };
  });
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return requests;
}
const btn = (name: string) => screen.getByRole('button', { name });
const called = (method: string, p: string, data?: unknown) =>
  expect.objectContaining({
    method,
    url: `/api/v1${p}`,
    ...(data ? { data } : {}),
  });

describe('worker plan and policy flows', () => {
  it('compares only selected plans using actual returned terms', async () => {
    setup('/worker/plans', () => [a, b]);
    const table = await screen.findByRole('table', {
      name: 'Selected plan terms',
    });
    expect(within(table).getByText('₹812')).toBeVisible();
    expect(within(table).getByText('₹714')).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Compare Shift B' }));
    expect(within(table).queryByText('₹812')).not.toBeInTheDocument();
    expect(within(table).getByText('₹714')).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Compare Shift A' }));
    expect(screen.getByText('Choose plans to compare')).toBeVisible();
  });
  it('shows errors or emptiness instead of substituting demo plans', async () => {
    let off = true;
    setup('/worker/plans', () => {
      if (off) throw rejected(503, 'Catalogue unavailable.');
      return [];
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Catalogue unavailable.',
    );
    off = false;
    fireEvent.click(btn('Try again'));
    expect(await screen.findByText('No plans are available')).toBeVisible();
  });
  it('requests a server estimate, saves one draft, and retries activation on that draft', async () => {
    let record = policy(),
      n = 0;
    const req = setup('/worker/plans/alpha', (path, method) => {
      if (path === '/plans/alpha') return a;
      if (path === '/plans/alpha/estimate') return premium;
      if (path === '/policies' && method === 'POST') return record;
      if (path === '/policies/saved/activate') {
        if (n++ === 0) throw rejected(503, 'Store temporarily unavailable.');
        record = {
          ...record,
          status: 'ACTIVE',
          startsAt: '2026-09-18T00:00:00Z',
          endsAt: '2026-12-17T00:00:00Z',
        };
        return record;
      }
      if (path === '/policies/saved') return record;
      throw Error(path);
    });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Get my estimate' }),
    );
    expect(await screen.findByText('₹14.67')).toBeVisible();
    expect(screen.getByText('1.1×')).toBeVisible();
    expect(req).toHaveBeenCalledWith(
      called('POST', '/plans/alpha/estimate', {}),
    );
    fireEvent.click(btn('Create policy draft'));
    expect(await screen.findByText('Saved version 2')).toBeVisible();
    expect(screen.getByText('₹666.6')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Cancel policy' }),
    ).not.toBeInTheDocument();
    fireEvent.click(btn('Activate simulated policy'));
    fireEvent.click(btn('Confirm activation'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Store temporarily unavailable.',
    );
    fireEvent.click(btn('Activate simulated policy'));
    fireEvent.click(btn('Confirm activation'));
    expect(
      await screen.findByText('Simulated policy activated.'),
    ).toBeVisible();
    expect(
      req.mock.calls.filter(
        ([x]) => x.url === '/api/v1/policies' && x.method === 'POST',
      ),
    ).toHaveLength(1);
    expect(req).toHaveBeenCalledWith(
      called('POST', '/policies', { planId: 'alpha' }),
    );
    expect(
      req.mock.calls.filter(([x]) => x.url?.endsWith('/saved/activate')),
    ).toHaveLength(2);
  });
  it('keeps saved terms on policy detail and confirms cancellation before changing it', async () => {
    let p: Policy = {
      ...policy(),
      status: 'ACTIVE',
      startsAt: '2026-09-18T00:00:00Z',
      endsAt: '2026-12-17T00:00:00Z',
    };
    const req = setup('/worker/policies', (path) => {
      if (path === '/policies') return [p];
      if (path.endsWith('/cancel'))
        p = { ...p, status: 'CANCELLED', cancelledAt: '2026-10-03T00:00:00Z' };
      return p;
    });
    fireEvent.click(await screen.findByRole('link', { name: 'Saved shift' }));
    expect(await screen.findByText('Saved version 2')).toBeVisible();
    fireEvent.click(btn('Cancel policy'));
    fireEvent.click(btn('Go back'));
    expect(req).not.toHaveBeenCalledWith(
      called('POST', '/policies/saved/cancel'),
    );
    fireEvent.click(btn('Cancel policy'));
    fireEvent.click(btn('Confirm cancellation'));
    expect(await screen.findByText('Policy cancelled.')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Cancel policy' }),
    ).not.toBeInTheDocument();
    expect(req.mock.calls.some(([x]) => x.url?.includes('/plans'))).toBe(false);
  });
  it('requires a profile before offering a personalized estimate', async () => {
    const req = setup('/worker/plans/alpha', () => a, {
      ...worker,
      profile: null,
    });
    expect(
      await screen.findByText('Complete your work profile first'),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Get my estimate' }),
    ).not.toBeInTheDocument();
    expect(req.mock.calls.some(([x]) => x.method === 'POST')).toBe(false);
  });
});
describe('admin plan catalogue', () => {
  it('edits a particular revision only after review and preserves paise exactly', async () => {
    let plan = { ...a };
    const req = setup(
      '/admin/plans',
      (_path, method, data) => {
        if (method === 'PUT') {
          const v = data as Pick<Plan, 'name' | 'terms' | 'version'>;
          plan = { ...plan, ...v, version: v.version + 1 };
          return plan;
        }
        return [plan];
      },
      admin,
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit Shift A' }),
    );
    fireEvent.change(screen.getByLabelText('Base premium (₹)'), {
      target: { value: '15.29' },
    });
    fireEvent.click(btn('Review plan'));
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'Save a new plan version?',
    );
    expect(req.mock.calls.some(([x]) => x.method === 'PUT')).toBe(false);
    fireEvent.click(btn('Save new version'));
    expect(
      await screen.findByText('Shift A saved as version 4.'),
    ).toBeVisible();
    expect(req).toHaveBeenCalledWith(
      called('PUT', '/admin/plans/alpha', {
        name: a.name,
        version: 3,
        terms: { ...terms, basePremiumPaise: 1529 },
      }),
    );
  });
  it('shows a stale edit conflict without overwriting the newer version', async () => {
    let plan = a;
    const req = setup(
      '/admin/plans',
      (_path, method) => {
        if (method === 'PUT') {
          plan = { ...a, version: 4, terms: { ...terms, termDays: 120 } };
          throw rejected(409, 'The plan has changed.');
        }
        return [plan];
      },
      admin,
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit Shift A' }),
    );
    fireEvent.click(btn('Review plan'));
    fireEvent.click(btn('Save new version'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The plan has changed.',
    );
    fireEvent.click(btn('Reload current version'));
    await waitFor(() =>
      expect(screen.getByLabelText('Policy term (days)')).toHaveValue(120),
    );
    expect(req.mock.calls.filter(([x]) => x.method === 'PUT')).toHaveLength(1);
  });
  it('uses a returned template for creation and asks before archiving', async () => {
    let plans = [a];
    const req = setup(
      '/admin/plans',
      (path, method, data) => {
        if (method === 'POST') {
          const v = data as Pick<Plan, 'name' | 'terms'>;
          const next = { id: 'created', version: 1, active: true, ...v };
          plans = [...plans, next];
          return next;
        }
        if (method === 'DELETE') {
          plans = plans.map((p) =>
            path.endsWith(p.id) ? { ...p, active: false } : p,
          );
          return plans[0];
        }
        return plans;
      },
      admin,
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Use Shift A as template' }),
    );
    fireEvent.change(screen.getByLabelText('Plan name'), {
      target: { value: 'New cover' },
    });
    fireEvent.click(btn('Review plan'));
    fireEvent.click(btn('Publish plan'));
    expect(
      await screen.findByText('New cover saved as version 1.'),
    ).toBeVisible();
    expect(req).toHaveBeenCalledWith(
      called('POST', '/admin/plans', { name: 'New cover', terms }),
    );
    fireEvent.click(btn('Archive New cover'));
    fireEvent.click(btn('Keep published'));
    expect(req).not.toHaveBeenCalledWith(
      called('DELETE', '/admin/plans/created'),
    );
    fireEvent.click(btn('Archive New cover'));
    fireEvent.click(btn('Confirm archive'));
    expect(
      await screen.findByText(
        'New cover archived. Saved policies keep their terms.',
      ),
    ).toBeVisible();
    expect(screen.getByText('Archived')).toBeVisible();
  });
});
