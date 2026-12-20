import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import { describe, expect, it, vi } from 'vitest';
import App from './App';
import type { User } from './account/session';

function mount(path = '/status', supplied?: QueryClient) {
  const q =
    supplied ??
    new QueryClient({
      defaultOptions: {
        queries: { gcTime: 0, retry: false },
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
  return q;
}
const healthy = { data: { success: true, data: { status: 'ready' } } };
const worker: User = {
  id: 'fixture-worker',
  role: 'worker',
  email: 'worker@local.example',
  displayName: 'Demo rider',
  disabled: false,
  profile: { city: 'Mumbai', occupation: 'courier', platform: 'Demo team' },
};
function endpoint(handler: (path: string, data: unknown) => unknown) {
  return vi.spyOn(axios, 'request').mockImplementation(async (options) => ({
    data: {
      success: true,
      data:
        options.url === '/api/v1/payouts'
          ? []
          : await handler(options.url ?? '', options.data),
      error: null,
      meta: {},
    },
  }));
}
function rejected(status: number, message: string) {
  return {
    isAxiosError: true,
    response: {
      status,
      data: { success: false, error: { code: 'UNAVAILABLE', message } },
    },
  };
}
describe('connection status', () => {
  it('keeps the prototype indicator visible while the request is pending', () => {
    vi.spyOn(axios, 'get').mockImplementation(() => new Promise(() => {}));
    mount();
    expect(screen.getByText('Simulated prototype')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Checking connection');
    expect(screen.getByRole('button', { name: 'Check again' })).toBeDisabled();
  });
  it('renders ready only after the API returns its documented status', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue(healthy);
    mount();
    expect(await screen.findByText('API is ready')).toBeVisible();
    expect(get).toHaveBeenCalledWith(
      '/api/v1/health',
      expect.objectContaining({ timeout: 5000 }),
    );
  });
  it('rejects malformed readiness responses rather than pretending to connect', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { ok: true } });
    mount();
    expect(await screen.findByText('Cannot confirm readiness')).toBeVisible();
  });
  it('lets the user retry after an outage', async () => {
    const get = vi
      .spyOn(axios, 'get')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(healthy);
    mount();
    expect(await screen.findByText('Cannot confirm readiness')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('API is ready')).toBeVisible();
    expect(get).toHaveBeenCalledTimes(2);
  });
});
describe('account and workspace', () => {
  it('preserves the password when toggling visibility', () => {
    mount('/login');
    const input = screen.getByLabelText('Password');
    fireEvent.change(input, { target: { value: 'demo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveValue('demo');
  });
  it('shows waiting and staleness using the server clock and saved policy location', async () => {
    endpoint((path) =>
      path.endsWith('/overview')
        ? {
            now: '2026-05-02T10:00:00Z',
            city: 'Delhi',
            coverage: {
              id: 'test',
              name: 'Demo week',
              ready: '2026-05-03T10:00:00Z',
              ends: '2026-05-08T10:00:00Z',
              renew: false,
              premium: 8900,
              daily: 35000,
              eventLimit: 35000,
              weeklyLimit: 120000,
              dailyRemainingPaise: 35000,
              weeklyRemainingPaise: 100000,
              annualRemainingPaise: 1180000,
            },
            reading: { type: 'rain', windowEnd: '2026-04-30T10:00:00Z' },
          }
        : worker,
    );
    mount('/worker');
    expect(
      await screen.findByRole('heading', { name: 'Waiting period' }),
    ).toBeVisible();
    expect(screen.getByText(/Delhi · Weather evidence/)).toBeVisible();
    expect(screen.getByText(/over a day old/)).toBeVisible();
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '100000');
    expect(screen.getByText(/Weekly renewal off/)).toBeVisible();
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    const reminder = screen.getByLabelText(
      'Show a dashboard reminder on this browser',
    );
    fireEvent.change(reminder, { target: { value: '48' } });
    expect(reminder).toHaveValue('48');
    expect(setItem).toHaveBeenCalledWith('zylo-term-reminder-hours', '48');
  });
  it('returns focus on Escape from the portal menu', async () => {
    endpoint(() => worker);
    mount('/worker');
    const menu = await screen.findByRole('button', {
      name: /Worker portal Menu/,
    });
    fireEvent.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(screen.getByRole('link', { name: 'Overview' }), {
      key: 'Escape',
    });
    expect(menu).toHaveFocus();
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
  it('does not show a private page to an unsigned visitor', async () => {
    endpoint(() => {
      throw rejected(401, 'Sign in to continue.');
    });
    mount('/worker');
    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeVisible();
    expect(screen.queryByText('Worker overview')).not.toBeInTheDocument();
  });
  it('sends a worker away from the admin layout', async () => {
    endpoint(() => worker);
    mount('/admin');
    expect(
      await screen.findByRole('heading', { name: 'Worker overview' }),
    ).toBeVisible();
    expect(screen.queryByText('Operator desk')).not.toBeInTheDocument();
  });
  it('shows a recoverable account error rather than treating an outage as sign-out', async () => {
    let offline = true;
    endpoint(() => {
      if (offline) throw rejected(503, 'Database temporarily unavailable.');
      return worker;
    });
    mount('/worker');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Database temporarily unavailable.',
    );
    offline = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { name: 'Worker overview' }),
    ).toBeVisible();
  });
  it('validates registration before sending any data', async () => {
    const req = endpoint(() => worker);
    mount('/register');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Enter a display name.')).toBeVisible();
    expect(req).not.toHaveBeenCalled();
  });
  it('registers, collects only profile fields, and displays the saved profile', async () => {
    const bare = { ...worker, profile: null };
    const calls: Array<[string, unknown]> = [];
    endpoint((path, data) => {
      calls.push([path, data]);
      return path.endsWith('/me/profile') ? worker : bare;
    });
    mount('/register');
    fireEvent.change(screen.getByLabelText('Display name'), {
      target: { value: worker.displayName },
    });
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: worker.email },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: crypto.randomUUID() },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByRole('heading', {
        name: 'Complete your work profile',
      }),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText('Occupation'), {
      target: { value: 'courier' },
    });
    fireEvent.change(screen.getByLabelText('Platform'), {
      target: { value: 'Demo team' },
    });
    fireEvent.change(screen.getByLabelText('Working city'), {
      target: { value: 'Mumbai' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Work profile saved.')).toBeVisible();
    expect(screen.getByText('Mumbai')).toBeVisible();
    expect(calls).toContainEqual(['/api/v1/me/profile', worker.profile]);
    expect(Object.keys(calls[0]?.[1] as object).sort()).toEqual([
      'displayName',
      'email',
      'password',
    ]);
  });
  it('logs out on the server and discards cached private data', async () => {
    const req = endpoint((path) =>
      path.endsWith('/auth/logout') ? { signedOut: true } : worker,
    );
    const q = mount('/worker');
    q.setQueryData(['private-rows', worker.id], ['worker-only']);
    expect(
      await screen.findByRole('heading', { name: 'Worker overview' }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeVisible();
    expect(req).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/api/v1/auth/logout', method: 'POST' }),
    );
    expect(q.getQueryData(['private-rows', worker.id])).toBeUndefined();
  });
  it('displays rejected credentials without routing into a private workspace', async () => {
    endpoint(() => {
      throw rejected(401, 'The email or password was not accepted.');
    });
    mount('/login');
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: worker.email },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: crypto.randomUUID() },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The email or password was not accepted.',
      ),
    );
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });
  it('offers a working route home from unknown locations', () => {
    mount('/unknown');
    expect(
      screen.getByRole('heading', { name: 'Page not found' }),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Return home' })).toHaveAttribute(
      'href',
      '/',
    );
  });
});
