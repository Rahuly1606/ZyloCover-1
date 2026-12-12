import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios, { type AxiosRequestConfig } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import App from '../App';
import type { User } from '../account/session';
import { explanationHref, type Payout } from './records';
const user: User = {
  id: 'test-rider',
  displayName: 'Test rider',
  email: 'rider@fixture.example',
  role: 'worker',
  disabled: false,
  profile: { occupation: 'delivery', city: 'Mumbai', platform: 'Fixture' },
};
const operator: User = { ...user, id: 'test-admin', role: 'admin' };
const end = '2025-08-06T08:00:00.000Z',
  eventId = '0123456789abcdef01234567',
  policyId = '0123456789abcdef01234568';
const paid: Payout = {
  id: 'payment-test',
  ownerId: user.id,
  eventId,
  policyId,
  evaluationId: 'decision-a',
  source: 'simulated',
  status: 'PAID',
  simulated: true,
  amountPaise: 73245,
  createdAt: end,
  paidAt: end,
  reason: 'Recorded by the fixture service.',
  attempts: 1,
  calculation: {
    dailyBenefitPaise: 77770,
    severityPercent: 125,
    coveredDays: 2,
    perEventLimitPaise: 73245,
  },
};
function fixture(
  path: string,
  actor: User,
  fn: (path: string, o: AxiosRequestConfig) => unknown,
  total?: number,
) {
  const spy = vi.spyOn(axios, 'request').mockImplementation(async (o) => {
    const route = (o.url ?? '').replace('/api/v1', '');
    const data = route === '/me' ? actor : await fn(route, o);
    return {
      data: {
        success: true,
        data,
        error: null,
        meta: {
          total: total ?? (Array.isArray(data) ? data.length : 1),
          page: (o.params as { page?: number } | undefined)?.page,
          limit: (o.params as { limit?: number } | undefined)?.limit,
        },
      },
    };
  });
  const q = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  render(
    <QueryClientProvider client={q}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return spy;
}
const click = (label: string) =>
  fireEvent.click(screen.getByRole('button', { name: label }));
describe('worker settlement records', () => {
  it('refreshes the overview and links the exact policy/event explanation', async () => {
    let hasPayout = false;
    const spy = fixture('/worker', user, (path, o) => {
      if (path === '/payouts') {
        expect(o.params).toEqual({ limit: 1, page: 1, sort: 'newest' });
        return hasPayout ? [paid] : [];
      }
      if (path === '/evaluations') {
        expect(o.params).toMatchObject({ eventId, policyId });
        return [];
      }
      throw new Error('Unexpected request');
    });
    const section = await screen.findByRole('region', {
      name: 'Latest simulated payout',
    });
    expect(
      await within(section).findByText(/No simulated payouts recorded/),
    ).toBeVisible();
    hasPayout = true;
    click('Refresh dashboard');
    expect(await within(section).findByText('₹732.45')).toBeVisible();
    expect(within(section).getByText('Paid (simulated)')).toBeVisible();
    const link = within(section).getByRole('link', {
      name: 'See eligibility reasons',
    });
    expect(link).toHaveAttribute('href', explanationHref(eventId, policyId));
    fireEvent.click(link);
    expect(await screen.findByText('No explanations recorded')).toBeVisible();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/v1/evaluations',
        params: expect.objectContaining({ eventId, policyId }),
      }),
    );
  });
  it('shows backend inputs without recomputing an authorization or offering admin controls', async () => {
    fixture('/worker/payouts', user, (p) => {
      expect(p).toBe('/payouts');
      return [paid];
    });
    const item = await screen.findByRole('article', {
      name: 'Payout payment-test',
    });
    expect(within(item).getByText('Simulated')).toBeVisible();
    fireEvent.click(
      within(item).getByText('Payout calculation and references'),
    );
    expect(within(item).getByText('₹777.7')).toBeVisible();
    expect(within(item).getByText('1.25×')).toBeVisible();
    expect(within(item).getAllByText('₹732.45').length).toBe(2);
    expect(
      screen.queryByRole('button', { name: 'Retry failed payout' }),
    ).not.toBeInTheDocument();
  });
  it('does not display malformed or non-simulated records as receipts', async () => {
    let corrupt = true;
    fixture('/worker/transactions', user, () =>
      corrupt ? [{ id: 'bad', amountPaise: 300, simulated: false }] : [],
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'unreadable record',
    );
    expect(
      screen.queryByText('No simulated transactions yet'),
    ).not.toBeInTheDocument();
    corrupt = false;
    click('Try again');
    expect(
      await screen.findByText('No simulated transactions yet'),
    ).toBeVisible();
  });
  it('paginates the signed-in user’s ledger without sending an owner or amount', async () => {
    const spy = fixture(
      '/worker/transactions',
      user,
      (p, o) => {
        expect(p).toBe('/transactions');
        return [
          {
            id: `tx-${o.params.page}`,
            payoutId: `payment-${o.params.page}`,
            eventId,
            ownerId: user.id,
            amountPaise: o.params.page === 1 ? 17199 : 20001,
            simulated: true,
            createdAt: end,
          },
        ];
      },
      13,
    );
    const t = await screen.findByRole('table', {
      name: 'Simulated transaction receipts',
    });
    expect(within(t).getByText('₹171.99')).toBeVisible();
    click('Next page');
    expect(await screen.findByText('₹200.01')).toBeVisible();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/v1/transactions',
        params: { page: 2, limit: 12, sort: 'newest' },
      }),
    );
  });
  it('updates unread status only after the mark-read request and confirmed reread', async () => {
    let read = false;
    let getCount = 0;
    const note = {
      id: 'notice',
      eventId,
      createdAt: end,
      title: 'Payout update',
      message: 'A simulated receipt is ready.',
    };
    const spy = fixture('/worker/notifications', user, (p, o) => {
      if (p === '/notifications') {
        getCount++;
        return [{ ...note, readAt: read ? end : null }];
      }
      expect(p).toBe('/notifications/notice/read');
      expect(o.method).toBe('PATCH');
      expect(o.data).toEqual({});
      read = true;
      return { irrelevant: 'no local change assumed' };
    });
    expect(await screen.findByText('Unread')).toBeVisible();
    click('Mark as read');
    expect(await screen.findByText('Read')).toBeVisible();
    expect(getCount).toBeGreaterThan(1);
    expect(
      screen.queryByRole('button', { name: 'Mark as read' }),
    ).not.toBeInTheDocument();
    expect(
      spy.mock.calls.some(([o]) =>
        Boolean(
          o.data && typeof o.data === 'object' && 'amountPaise' in o.data,
        ),
      ),
    ).toBe(false);
  });
});
describe('operator settlement desk', () => {
  it('hides manual retry while an automatic retry is scheduled', async () => {
    fixture('/admin/payouts', operator, () => [
      { ...paid, status: 'FAILED', paidAt: null, nextRetryAt: end },
    ]);
    const row = await screen.findByRole('article');
    expect(
      within(row).getByText(/Automatic retry scheduled for/),
    ).toBeVisible();
    expect(
      within(row).queryByRole('button', { name: 'Retry failed payout' }),
    ).not.toBeInTheDocument();
  });
  it('requires confirmation and shows the reread rather than inferring payment', async () => {
    let status: Payout['status'] = 'FAILED';
    const spy = fixture('/admin/payouts', operator, (p, o) => {
      if (p === '/admin/payouts') return [{ ...paid, status, paidAt: null }];
      expect(o.method).toBe('POST');
      expect(o.data).toEqual({});
      expect(p).toBe('/admin/payouts/payment-test/retry');
      status = 'PENDING';
      return { wrongForDisplay: 'PAID' };
    });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Retry failed payout' }),
    );
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'Retry this simulated payout?',
    );
    click('Go back');
    expect(spy.mock.calls.some(([o]) => o.method === 'POST')).toBe(false);
    click('Retry failed payout');
    click('Confirm retry');
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    const row = screen.getByRole('article');
    expect(within(row).getByText('Pending')).toBeVisible();
    expect(within(row).queryByText('Paid (simulated)')).not.toBeInTheDocument();
    expect(spy.mock.calls.filter(([o]) => o.method === 'POST')).toHaveLength(1);
  });
  it('filters server-side and never offers a retry for a case under review', async () => {
    const spy = fixture('/admin/payouts', operator, (_p, o) =>
      o.params?.status === 'UNDER_REVIEW'
        ? [
            {
              ...paid,
              status: 'UNDER_REVIEW',
              reason: 'Needs an operator to reconcile evidence.',
              amountPaise: null,
              paidAt: null,
            },
          ]
        : [],
    );
    await screen.findByText('No simulated payouts recorded');
    fireEvent.change(screen.getByLabelText('Payout status'), {
      target: { value: 'UNDER_REVIEW' },
    });
    const row = await screen.findByRole('article');
    expect(within(row).getByText('Under review')).toBeVisible();
    expect(within(row).getByText('Not set')).toBeVisible();
    expect(
      within(row).getByText('Needs an operator to reconcile evidence.'),
    ).toBeVisible();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ page: 1, status: 'UNDER_REVIEW' }),
      }),
    );
    expect(
      screen.queryByRole('button', { name: 'Retry failed payout' }),
    ).not.toBeInTheDocument();
  });
  it('queries only the selected event in its operator breakdown', async () => {
    const ep = '/admin/events/' + eventId;
    const spy = fixture(ep, operator, (p) =>
      p === ep
        ? {
            id: eventId,
            type: 'rain',
            city: 'Mumbai',
            value: 75,
            unit: 'mm',
            durationHours: 24,
            aggregation: 'total',
            windowStart: '2025-08-05T08:00:00Z',
            windowEnd: end,
            verifiedAt: end,
            timestamp: end,
            source: 'simulated',
            status: 'PROCESSED',
            trace: [],
          }
        : p === '/admin/payouts'
          ? [paid]
          : [],
    );
    const panel = await screen.findByRole('region', {
      name: 'Payouts for this event',
    });
    expect(await within(panel).findByText('Paid (simulated)')).toBeVisible();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/v1/admin/payouts',
        params: expect.objectContaining({ eventId }),
      }),
    );
  });
});
