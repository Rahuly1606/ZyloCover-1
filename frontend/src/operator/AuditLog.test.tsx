import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import axios, { type AxiosRequestConfig } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import AuditLog from './AuditLog';
const entry = {
  id: 'e1',
  action: 'event.verified',
  entityType: 'event',
  entityId: 'weather-123',
  createdAt: '2026-01-15T09:30:00.000Z',
  actorId: null,
  details: {
    source: 'simulated',
    note: '<em>Illustrative</em>',
    window: { hours: 24 },
  },
};
function mount(
  get: (
    p: Record<string, unknown>,
  ) =>
    | { data: unknown; total: number }
    | Promise<{ data: unknown; total: number }>,
) {
  const spy = vi
    .spyOn(axios, 'request')
    .mockImplementation(async (o: AxiosRequestConfig) => {
      expect(o.url).toBe('/api/v1/admin/audit');
      const r = await get(o.params);
      return {
        data: { success: true, data: r.data, meta: { total: r.total } },
      };
    });
  const q = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  render(
    <QueryClientProvider client={q}>
      <MemoryRouter initialEntries={['/audit']}>
        <Routes>
          <Route element={<Outlet context={{ id: 'operator' }} />}>
            <Route path="audit" element={<AuditLog />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return spy;
}
describe('operator audit trail', () => {
  it('labels only documented sources, shows system actors, and renders structured details as text', async () => {
    mount(() => ({
      data: [
        entry,
        {
          ...entry,
          id: 'e2',
          action: 'policy.activated',
          entityType: 'policy',
          entityId: 'p1',
          details: {},
          actorId: 'admin-42',
        },
      ],
      total: 2,
    }));
    const list = await screen.findByRole('list', { name: 'Audit entries' });
    const [obs, policy] = within(list).getAllByRole('listitem');
    if (!obs || !policy) throw new Error('Expected two audit entries');
    expect(within(obs).getByText('Event verified')).toBeVisible();
    expect(within(obs).getByText('Simulated')).toBeVisible();
    expect(within(obs).getByText(/System/)).toBeVisible();
    expect(within(policy).queryByText('Simulated')).toBeNull();
    expect(within(policy).queryByText('Live')).toBeNull();
    fireEvent.click(within(obs).getByText('Recorded details'));
    expect(within(obs).getByText('<em>Illustrative</em>')).toBeVisible();
    expect(obs.querySelector('em')).toBeNull();
    expect(within(obs).getByText('event.verified')).toBeVisible();
  });
  it('uses server pagination and submits exact-match filters, resetting to page one', async () => {
    const spy = mount((p) => ({
      data: p.action ? [] : [{ ...entry, entityId: `record-${p.page}` }],
      total: p.action ? 0 : 55,
    }));
    await screen.findByText(/record-1/);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText(/record-2/);
    fireEvent.change(screen.getByLabelText('Action key'), {
      target: { value: ' profile.updated ' },
    });
    fireEvent.change(screen.getByLabelText('Time order'), {
      target: { value: 'oldest' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(await screen.findByText('No matching audit entries')).toBeVisible();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          page: 1,
          action: 'profile.updated',
          sort: 'oldest',
        }),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await screen.findByText(/record-1/);
    expect(screen.getByLabelText('Action key')).toHaveValue('');
  });
  it('shows a recoverable error rather than turning malformed data into an empty log', async () => {
    let valid = false;
    mount(() => ({
      data: valid ? [] : [{ ...entry, createdAt: null }],
      total: valid ? 0 : 1,
    }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'unreadable record',
    );
    valid = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh log' }));
    expect(await screen.findByText('No audit entries recorded')).toBeVisible();
  });
});
