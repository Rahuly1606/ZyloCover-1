import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import axios, { type AxiosRequestConfig } from 'axios';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../account/session';
import WorkerBenefitCalculator from './WorkerBenefitCalculator';
import AdminWeeklyPricing from './AdminWeeklyPricing';
import {
  disclaimer,
  type Backtest,
  type Catalog,
  type Plan,
  type Quote,
  type Watch,
} from './contracts';

// The figures here are response fixtures. The UI does not compute them.
const standard: Plan = {
  id: 'plan-standard',
  code: 'standard',
  name: 'Standard',
  recommended: true,
  active: true,
  version: 2,
  termDays: 7,
  autoRenew: true,
  firstWaitHours: 48,
  dailyBenefitPaise: 40_000,
  weeklyLimitPaise: 120_000,
  annualLimitPaise: 1_200_000,
  minWeeklyPaise: 3900,
  maxWeeklyPaise: 9900,
  perils: {
    rain: [
      { id: 'T1', threshold: 64.5, multiplierBps: 6000 },
      { id: 'T2', threshold: 115.5, multiplierBps: 8000 },
    ],
  },
  exclusions: ['Non-weather disruptions'],
};
const lite: Plan = {
  ...standard,
  id: 'plan-lite',
  code: 'lite',
  name: 'Lite',
  minWeeklyPaise: 1900,
  recommended: false,
};
const catalog: Catalog = {
  mode: 'preview',
  plans: [lite, standard],
  occupations: [
    { value: 'two_wheeler_delivery', label: 'Two-wheeler delivery' },
  ],
  terms: [1, 4, 12],
};
const quote: Quote = {
  mode: 'preview',
  plan: standard,
  suggestion: { planId: lite.id, planName: lite.name, finalWeeklyPaise: 4200 },
  quote: {
    effectiveDailyPaise: 35_000,
    finalWeeklyPaise: 8900,
    annualAverageWeeklyPaise: 7300,
    expectedWeeklyLossPaise: 5769.23,
    technicalWeeklyPaise: 8876,
    occupationFactorBps: 10_000,
    listWeeklyPaise: 9900,
    clampApplied: 'max',
    underpriced: true,
    expectedLossRatio: 0.64,
    noClaimDiscountBps: 500,
    prepayDiscountBps: 500,
    premiumShareOfWeeklyEarnings: 0.0445,
    affordabilityWarning: true,
    incomeReplacementRatio: 0.7,
    benefitToPremiumRatio: 13.48,
    weeklyLimitPaise: 120_000,
    annualLimitPaise: 1_200_000,
    month: 7,
    termWeeks: 4,
    schedule: [
      {
        type: 'rain',
        tier: 'T2',
        threshold: 115.5,
        upperExclusive: null,
        multiplierBps: 8000,
        amountPaise: 28_000,
      },
    ],
    perils: [
      {
        type: 'rain',
        seasonFactor: 2.5,
        expectedLossPaise: 5769.23,
        triggerDaysPerYear: 9,
        avgTierMultiplierBps: 7500,
        source: 'assumption',
      },
    ],
  },
};
const history: Backtest = {
  available: true,
  partial: true,
  from: '2025-11-01',
  to: '2026-10-31',
  label: 'Hypothetical, based on historical weather, simulated',
  totalPaidPaise: 160_000,
  totalPremiumPaise: 200_000,
  netPaise: -40_000,
  months: [{ month: '2026-08', paidPaise: 160_000, premiumPaise: 20_000 }],
  coverage: { expectedDays: 365, validDays: { rain: 358 } },
};
const watch: Watch = {
  rows: [
    {
      planId: standard.id,
      planName: standard.name,
      city: 'Mumbai',
      weeklyPremiumPaise: 9900,
      expectedWeeklyLossPaise: 12_500,
      expectedLossRatio: 1.263,
      underpriced: true,
      assumptionPerils: ['aqi'],
      riskSources: { rain: 'open-meteo-archive', aqi: 'assumption' },
    },
  ],
  calibration: [
    {
      city: 'Mumbai',
      years: 5,
      source: 'open-meteo-archive',
      validDays: { rain: 1826 },
      calibratedAt: '2026-12-11T10:00:00.000Z',
    },
  ],
};
const user: User = {
  id: 'worker',
  role: 'worker',
  disabled: false,
  displayName: 'Worker',
  email: 'worker@fixture.invalid',
  profile: { city: 'Mumbai', occupation: 'delivery', platform: 'Fixture' },
};

afterEach(() => vi.restoreAllMocks());
function mount(
  element: React.ReactNode,
  responder: (path: string, opts: AxiosRequestConfig) => unknown,
) {
  const requests = vi
    .spyOn(axios, 'request')
    .mockImplementation(async (opts: AxiosRequestConfig) => {
      const path = opts.url?.replace(/^\/api\/v1/, '') ?? '';
      return { data: { success: true, data: await responder(path, opts) } };
    });
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0 } },
        })
      }
    >
      <MemoryRouter initialEntries={['/weekly']}>
        <Routes>
          <Route element={<Outlet context={user} />}>
            <Route path="weekly" element={element} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return requests;
}
const button = (name: string) => screen.getByRole('button', { name });
function input(name: string, value: string) {
  fireEvent.change(screen.getByLabelText(name, { exact: true }), {
    target: { value },
  });
}
async function calculate() {
  await screen.findByRole('heading', { name: 'Price your work week' });
  input('Occupation', 'two_wheeler_delivery');
  input('Prepay option (weeks)', '4');
  input('Declared daily earnings (₹, optional)', '500.25');
  input('Declared weekly earnings (₹, optional)', '2000');
  input('Consecutive claim-free weeks (optional)', '4');
  fireEvent.click(button('Calculate weekly price'));
}

describe('weekly worker calculator', () => {
  it('compares fresh single weeks and excludes a blocked lower price from suggestions', async () => {
    const compared: string[] = [];
    mount(<WorkerBenefitCalculator />, (path, opts) => {
      if (path === '/pricing/plans') return catalog;
      if (path === '/pricing/quote') {
        if (opts.data.termWeeks === 4) return quote;
        expect(opts.data.termWeeks).toBe(1);
        expect(opts.data.claimFreeWeeks).toBe(0);
        compared.push(opts.data.planId);
        const plan = opts.data.planId === lite.id ? lite : standard;
        return {
          ...quote,
          plan,
          quote: {
            ...quote.quote,
            termWeeks: 1,
            underpriced: false,
            needsCalibration: plan === lite,
            affordabilityWarning: false,
            finalWeeklyPaise: plan === lite ? 4000 : 8000,
          },
        };
      }
      throw new Error(path);
    });
    await calculate();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Compare single-week prices' }),
    );
    expect(
      await screen.findByText(/Standard has the highest daily benefit/),
    ).toBeVisible();
    expect(compared).toEqual([lite.id, standard.id]);
  });

  it('uses only the returned quote, explains assumptions, and clears it on choosing a different plan', async () => {
    const requests = mount(<WorkerBenefitCalculator />, (path) => {
      if (path === '/pricing/plans') return catalog;
      if (path === '/pricing/quote') return quote;
      throw new Error(`Unexpected test path ${path}`);
    });
    expect(screen.getByText(disclaimer)).toBeVisible();
    await calculate();
    const receipt = await screen.findByRole('article', {
      name: 'Weekly price receipt',
    });
    expect(within(receipt).getByText('₹89')).toBeVisible();
    expect(within(receipt).getByText('₹73 / week')).toBeVisible();
    expect(
      within(receipt).getByText('Above the affordability guardrail'),
    ).toBeVisible();
    expect(within(receipt).getByText('₹350')).toBeVisible();
    expect(within(receipt).getByText('70%')).toBeVisible();
    expect(within(receipt).getByText('4.45%', { exact: true })).toBeVisible();
    fireEvent.click(within(receipt).getByText('How this price was calculated'));
    expect(within(receipt).getByText('Assumed (not calibrated)')).toBeVisible();
    expect(within(receipt).getByText('Capped at plan maximum')).toBeVisible();
    const schedule = screen.getByRole('table', {
      name: 'Benefits by peril and tier',
    });
    expect(within(schedule).getByText('₹280')).toBeVisible();
    expect(requests).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/v1/pricing/quote',
        method: 'POST',
        data: {
          planId: standard.id,
          city: 'Mumbai',
          occupation: 'two_wheeler_delivery',
          termWeeks: 4,
          claimFreeWeeks: 4,
          declaredDailyEarningsPaise: 50025,
          declaredWeeklyEarningsPaise: 200000,
        },
      }),
    );
    expect(
      screen.queryByRole('button', { name: /activate|buy|pay now/i }),
    ).toBeNull();
    fireEvent.click(button('Preview Lite at ₹42 / week'));
    expect(screen.getByRole('combobox', { name: 'Plan' })).toHaveValue(lite.id);
    expect(
      screen.queryByRole('article', { name: 'Weekly price receipt' }),
    ).toBeNull();
  });

  it('shows plan-version mismatch and does not enable replay for a stale quote', async () => {
    mount(<WorkerBenefitCalculator />, (path) =>
      path === '/pricing/plans'
        ? catalog
        : { ...quote, plan: { ...standard, version: standard.version + 1 } },
    );
    await calculate();
    expect(await screen.findByRole('alert')).toHaveTextContent('Plan changed');
    expect(
      screen.queryByRole('button', { name: 'Run historical backtest' }),
    ).toBeNull();
  });

  it('keeps an empty catalogue distinct from an unreadable response', async () => {
    const rendered = mount(<WorkerBenefitCalculator />, () => ({
      ...catalog,
      plans: [],
    }));
    expect(
      await screen.findByRole('heading', { name: 'No weekly preview plans' }),
    ).toBeVisible();
    rendered.mockRestore();
  });

  it('does not treat an unexpected catalogue mode as usable or empty', async () => {
    mount(<WorkerBenefitCalculator />, () => ({ ...catalog, mode: 'live' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'unreadable weekly pricing data',
    );
    expect(
      screen.queryByRole('button', { name: 'Calculate weekly price' }),
    ).toBeNull();
  });

  it('renders explicit missing history, then partial server history and monthly amounts', async () => {
    let ready = false;
    mount(<WorkerBenefitCalculator />, (path) => {
      if (path === '/pricing/plans') return catalog;
      if (path === '/pricing/quote') return quote;
      return ready
        ? history
        : {
            available: false,
            reason: 'No completed archive windows for the selected city.',
          };
    });
    await calculate();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Run historical backtest' }),
    );
    expect(
      await screen.findByText(
        'No completed archive windows for the selected city.',
      ),
    ).toBeVisible();
    expect(screen.queryByText('Net (benefits less premiums)')).toBeNull();
    ready = true;
    fireEvent.click(button('Run historical backtest'));
    expect(
      await screen.findByText(
        'Hypothetical, based on historical weather, simulated',
      ),
    ).toBeVisible();
    expect(screen.getByText(/archive is incomplete/)).toBeVisible();
    expect(screen.getByText(/[-−]\s*₹400/)).toBeVisible();
    fireEvent.click(screen.getByText('Monthly data', { exact: true }));
    const table = screen.getByRole('table', {
      name: 'Historical preview, by month',
    });
    expect(within(table).getByText('2026-08')).toBeVisible();
    expect(within(table).getByText('₹1,600')).toBeVisible();
  });
});

describe('weekly pricing administration', () => {
  it('shows real watch flags, estimated losses, calibration provenance and a city filter', async () => {
    mount(<AdminWeeklyPricing />, (path) =>
      path === '/admin/pricing/exposure'
        ? [
            {
              _id: 'Mumbai',
              workers: 3,
              maxEventPaise: 30000,
              reservedPaise: 0,
            },
          ]
        : watch,
    );
    expect(await screen.findByText(/Mumbai: 3 workers/)).toBeVisible();
    fireEvent.click(
      screen.getByRole('checkbox', { name: /Mumbai: 3 workers/ }),
    );
    expect(screen.getByText(/Combined ceiling/)).toHaveTextContent('300');
    expect(await screen.findByText('Underpriced')).toBeVisible();
    expect(screen.getByText('126.3%')).toBeVisible();
    expect(screen.getByText('Assumed: Air pollution')).toBeVisible();
    expect(screen.getByText('Rain: 1826 valid days')).toBeVisible();
    expect(
      screen.getByText('Open-Meteo historical model', { exact: true }),
    ).toBeVisible();
    input('Filter watch by city', 'Delhi');
    expect(screen.getByText('No watch rows for these filters')).toBeVisible();
  });

  it('saves a new revision, displays history and confirms archive', async () => {
    let current = standard;
    const requests = mount(<AdminWeeklyPricing />, (path, opts) => {
      if (path === '/admin/pricing/exposure') return [];
      if (path.endsWith('/watch')) return watch;
      if (path.endsWith('/revisions')) return [current, standard];
      if (opts.method === 'PUT') {
        current = { ...current, ...opts.data, version: current.version + 1 };
        return current;
      }
      if (opts.method === 'DELETE') {
        current = { ...current, active: false, version: current.version + 1 };
        return current;
      }
      return [current];
    });
    fireEvent.click(button('Plan library'));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit Standard' }),
    );
    input('Plan name', 'Standard Revised');
    input('Rain tier 1 multiplier (%)', '62.5');
    fireEvent.click(button('Save new version'));
    expect(
      await screen.findByText('Standard Revised saved as version 3.'),
    ).toBeVisible();
    expect(requests).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/v1/admin/pricing/plans/plan-standard',
        method: 'PUT',
        data: expect.objectContaining({
          name: 'Standard Revised',
          version: 2,
          perils: {
            rain: [
              { id: 'T1', threshold: 64.5, multiplierBps: 6250 },
              { id: 'T2', threshold: 115.5, multiplierBps: 8000 },
            ],
          },
        }),
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Standard Revised versions' }),
    );
    const modal = screen.getByRole('dialog', {
      name: 'Standard Revised version history',
    });
    expect(await within(modal).findByText(/Version 2 ·/)).toBeVisible();
    fireEvent.click(
      within(modal).getByRole('button', { name: 'Close dialog' }),
    );
    fireEvent.click(button('Archive Standard Revised'));
    const ask = screen.getByRole('dialog', {
      name: 'Archive Standard Revised?',
    });
    expect(requests).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: 'DELETE' }),
    );
    fireEvent.click(
      within(ask).getByRole('button', { name: 'Archive preview plan' }),
    );
    expect(
      await screen.findByText('Standard Revised archived as version 4.'),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Edit Standard Revised' }),
      ).toBeNull(),
    );
  });

  it('creates a new plan from an empty catalogue with a chosen peril', async () => {
    let created: Plan | undefined;
    const requests = mount(<AdminWeeklyPricing />, (path, opts) => {
      if (path.endsWith('/watch')) return watch;
      if (opts.method === 'POST') {
        created = { ...opts.data, id: 'new', version: 1, active: true };
        return created;
      }
      return created ? [created] : [];
    });
    fireEvent.click(button('Plan library'));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create preview plan' }),
    );
    input('Plan name', 'Prototype West');
    input('Plan code', 'prototype-west');
    input('First wait (hours)', '24');
    input('Daily benefit (₹)', '600');
    input('Weekly payout limit (₹)', '3000');
    input('Rolling 12-month payout limit (₹)', '24000');
    input('Minimum weekly price (₹)', '69');
    input('Maximum weekly price (₹)', '179');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include rain' }));
    input('Rain tier 1 key', 'T1');
    input('Rain tier 1 threshold (mm)', '64.5');
    input('Rain tier 1 multiplier (%)', '60');
    input('Exclusions (one per line)', '  Test exclusion\n');
    fireEvent.click(button('Create plan'));
    expect(
      await screen.findByText('Prototype West saved as version 1.'),
    ).toBeVisible();
    expect(requests).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/v1/admin/pricing/plans',
        method: 'POST',
        data: expect.objectContaining({
          minWeeklyPaise: 6900,
          autoRenew: true,
          exclusions: ['Test exclusion'],
          perils: {
            rain: [{ id: 'T1', threshold: 64.5, multiplierBps: 6000 }],
          },
        }),
      }),
    );
  });
});
