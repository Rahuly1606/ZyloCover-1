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
import { pageSize } from '../cover/domain';
const eventId = '0123456789abcdef12345678',
  policyId = '1123456789abcdef12345678';
const now = '2025-07-18T08:00:00.000Z';
const user: User = {
  id: 'fixture-worker',
  displayName: 'Test partner',
  role: 'worker',
  email: 'rider@fixture.example',
  profile: {
    city: 'Mumbai',
    platform: 'Test delivery',
    occupation: 'delivery',
  },
  disabled: false,
};
const admin: User = { ...user, id: 'fixture-admin', role: 'admin' };
const event = {
  id: eventId,
  type: 'rain',
  city: 'Mumbai',
  value: 77,
  unit: 'mm',
  durationHours: 24,
  aggregation: 'total',
  windowStart: '2025-07-17T08:00:00.000Z',
  timestamp: now,
  windowEnd: now,
  verifiedAt: now,
  source: 'simulated',
  status: 'VERIFIED',
  trace: [
    { stage: 'VERIFIED', message: 'Fixture observation verified.', at: now },
  ],
};
const denied = {
  id: 'result-a',
  policyId,
  eventId,
  ownerId: user.id,
  policyName: 'Shift Essential',
  source: 'simulated',
  eventType: 'rain',
  city: 'Mumbai',
  windowEnd: now,
  createdAt: now,
  outcome: 'INELIGIBLE',
  severity: null,
  coveredDays: 0,
  ruleResults: [
    {
      code: 'location',
      label: 'Covered city',
      passed: true,
      reason: 'Mumbai is the saved coverage city.',
    },
    {
      code: 'measurement',
      label: 'Rainfall trigger',
      passed: false,
      reason: 'The recorded total did not reach this plan’s threshold.',
    },
  ],
};
const allowed = {
  ...denied,
  id: 'result-b',
  policyName: 'Another plan',
  outcome: 'ELIGIBLE',
  severity: 'moderate',
  coveredDays: 1,
  ruleResults: [denied.ruleResults[0]],
};
const review = {
  ...denied,
  id: 'result-c',
  policyName: 'Review fixture',
  outcome: 'NEEDS_REVIEW',
  source: 'live',
  ruleResults: [
    {
      code: 'balance',
      label: 'Policy balance',
      passed: null,
      reason: 'The stored balance requires a manual check.',
    },
  ],
};
const evPath = `/admin/events/${eventId}`;
function fixture(
  route: string,
  actor: User,
  handle: (path: string, req: AxiosRequestConfig) => unknown,
  total?: number,
) {
  const spy = vi.spyOn(axios, 'request').mockImplementation(async (req) => {
    const path = req.url?.replace('/api/v1', '') ?? '';
    const data =
      path === '/me'
        ? actor
        : path === '/admin/payouts'
          ? []
          : await handle(path, req);
    return {
      data: {
        success: true,
        data,
        error: null,
        meta: {
          page: (req.params as { page?: number } | undefined)?.page ?? 1,
          limit: pageSize,
          total:
            path === '/admin/payouts'
              ? 0
              : (total ?? (Array.isArray(data) ? data.length : 1)),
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
      <MemoryRouter initialEntries={[route]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return spy;
}
describe('saved eligibility explanations', () => {
  it('loads only the signed-in worker scope and opens ordered reasons with a link to the stored terms', async () => {
    const req = fixture('/worker/explanations', user, (path) => {
      expect(path).toBe('/evaluations');
      return [denied];
    });
    const row = await screen.findByRole('article', {
      name: 'Shift Essential: Not eligible',
    });
    expect(within(row).getByText('Simulated')).toBeVisible();
    expect(
      within(row).getAllByText(denied.ruleResults[1]!.reason)[0],
    ).toBeVisible();
    fireEvent.click(within(row).getByText('Rule-by-rule explanation'));
    const list = within(row).getByRole('list', { name: 'Saved policy checks' });
    const checks = within(list).getAllByRole('listitem');
    expect(checks.map((li) => li.querySelector('strong')?.textContent)).toEqual(
      ['Covered city', 'Rainfall trigger'],
    );
    expect(checks[1]).toHaveTextContent('Not met');
    expect(
      within(row).getByRole('link', { name: 'View saved policy terms' }),
    ).toHaveAttribute('href', `/worker/policies/${policyId}`);
    expect(req).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/v1/evaluations',
        params: { page: 1, limit: pageSize },
      }),
    );
    expect(
      screen.queryByRole('button', { name: 'Process event' }),
    ).not.toBeInTheDocument();
  });
  it('separates recorded outcomes and preserves source and operator-review semantics', async () => {
    fixture(evPath, admin, (path) =>
      path === evPath ? event : [denied, allowed, review],
    );
    const yes = await screen.findByRole('region', {
      name: 'Eligible policies',
    });
    expect(within(yes).getByRole('article')).toHaveTextContent(
      'not a payment receipt',
    );
    expect(
      within(
        screen.getByRole('region', { name: 'Not eligible policies' }),
      ).getByRole('article'),
    ).toHaveTextContent(denied.policyName);
    const pending = within(
      screen.getByRole('region', { name: 'Needs review policies' }),
    ).getByRole('article');
    expect(pending).toHaveTextContent('It has not been denied.');
    expect(within(pending).getByText('Live')).toBeVisible();
    fireEvent.click(within(pending).getByText('Rule-by-rule explanation'));
    expect(within(pending).getByText('Unresolved')).toBeVisible();
  });
  it('does not declare qualification from a successful process POST, and reloads the persisted result and trace', async () => {
    let processed = false;
    let detailReads = 0,
      evalReads = 0;
    const req = fixture(evPath, admin, (path, o) => {
      if (path === evPath) {
        detailReads++;
        return {
          ...event,
          trace: processed
            ? [
                ...event.trace,
                {
                  stage: 'CHECKED',
                  message: 'Checks recorded by fixture server.',
                  at: now,
                },
              ]
            : event.trace,
        };
      }
      if (path === evPath + '/evaluations') {
        evalReads++;
        return processed ? [denied] : [];
      }
      if (path === evPath + '/process') {
        expect(o.data).toEqual({});
        processed = true;
        return { unrelated: 'not a decision' };
      }
      throw new Error('Unexpected test route');
    });
    await screen.findByText('No evaluations on this page');
    fireEvent.click(screen.getByRole('button', { name: 'Process event' }));
    expect(
      await screen.findByRole('article', {
        name: 'Shift Essential: Not eligible',
      }),
    ).toBeVisible();
    expect(
      await screen.findByText('Checks recorded by fixture server.'),
    ).toBeVisible();
    expect(evalReads).toBeGreaterThan(1);
    expect(detailReads).toBeGreaterThan(1);
    expect(req).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/v1' + evPath + '/process',
        method: 'POST',
        data: {},
      }),
    );
  });
  it('paginates against the server rather than describing counts on one page as totals', async () => {
    const req = fixture(
      evPath,
      admin,
      (path, o) =>
        path === evPath ? event : o.params?.page === 2 ? [review] : [allowed],
      pageSize + 1,
    );
    expect(
      await screen.findByRole('region', { name: 'Eligible policies' }),
    ).toHaveTextContent('1 on this page');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(
      await screen.findByRole('article', {
        name: 'Review fixture: Needs review',
      }),
    ).toBeVisible();
    expect(screen.getByText('Page 2 of 2')).toBeVisible();
    expect(req).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/v1' + evPath + '/evaluations',
        params: { page: 2, limit: pageSize },
      }),
    );
  });
  it('renders an unreadable response as an error, not a denial or an empty result, and allows retry', async () => {
    let broken = true;
    fixture('/worker/explanations', user, () =>
      broken ? [{ id: 'partial' }] : [],
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'unreadable eligibility record',
    );
    expect(
      screen.queryByText('No explanations recorded'),
    ).not.toBeInTheDocument();
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(screen.getByText('No explanations recorded')).toBeVisible(),
    );
  });
});
