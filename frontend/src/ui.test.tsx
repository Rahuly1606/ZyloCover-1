import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Public from './Public';
import {
  Badge,
  Button,
  Card,
  ChartFrame,
  EmptyState,
  ErrorState,
  Field,
  Modal,
  Skeleton,
  StatTile,
  Table,
  Toast,
} from './ui';

describe('shared controls and states', () => {
  it('links a field label, hint and error to the real control', () => {
    render(
      <Field
        label="Working area"
        hint="Choose your usual city"
        error="Select a city"
      >
        <select id="work-city">
          <option>Choose</option>
        </select>
      </Field>,
    );
    const select = screen.getByLabelText('Working area');
    expect(select).toHaveAttribute('id', 'work-city');
    expect(select).toHaveAccessibleDescription(
      'Choose your usual city Select a city',
    );
    expect(select).toBeInvalid();
  });
  it('defaults buttons to non-submit and respects disabled', () => {
    const click = vi.fn();
    render(
      <Button disabled onClick={click}>
        Save
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn).toHaveAttribute('type', 'button');
    fireEvent.click(btn);
    expect(click).not.toHaveBeenCalled();
  });
  it('traps modal focus, closes on Escape and returns focus', () => {
    function Probe() {
      const [open, change] = useState(false);
      return (
        <>
          <Button onClick={() => change(true)}>Inspect</Button>
          <Modal
            open={open}
            title="Inspect policy"
            onClose={() => change(false)}
          >
            <p>Only a simulated action.</p>
            <Button onClick={() => change(false)}>Keep policy</Button>
          </Modal>
        </>
      );
    }
    render(<Probe />);
    const opener = screen.getByRole('button', { name: 'Inspect' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Inspect policy' });
    const first = screen.getByRole('button', { name: 'Close dialog' });
    const last = screen.getByRole('button', { name: 'Keep policy' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
  it('announces loading and errors, and offers a retry action', () => {
    const retry = vi.fn();
    render(
      <>
        <Skeleton label="Loading observations" />
        <ErrorState message="Connection interrupted" onRetry={retry} />
        <EmptyState title="No observations yet" />
      </>,
    );
    expect(
      screen.getByRole('status', { name: 'Loading observations' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Connection interrupted',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
    expect(
      screen.getByRole('heading', { name: 'No observations yet' }),
    ).toBeVisible();
  });
  it('provides semantic labels for data and messages', () => {
    const dismiss = vi.fn();
    render(
      <Card>
        <Badge tone="simulated">Simulated</Badge>
        <Table caption="Transactions" headers={['Date', 'Amount']}>
          <tbody>
            <tr>
              <td>Test date</td>
              <td>Test amount</td>
            </tr>
          </tbody>
        </Table>
        <StatTile label="Count" value={0} />
        <ChartFrame title="By city" description="No records">
          <div>Chart area</div>
        </ChartFrame>
        <Toast tone="success" onDismiss={dismiss}>
          Saved
        </Toast>
      </Card>,
    );
    expect(
      screen.getByRole('table', { name: 'Transactions' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Amount' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('figure', { name: 'By city' })).toBeInTheDocument();
    expect(screen.getByText('Simulated')).toBeVisible();
    expect(screen.getByText('0')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));
    expect(dismiss).toHaveBeenCalledOnce();
  });
});
describe('public product guide', () => {
  it('links to the real account flows and each named section', () => {
    render(
      <MemoryRouter>
        <Public />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', { name: 'Create a worker account' }),
    ).toHaveAttribute('href', '/register');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login',
    );
    for (const name of [
      'What’s covered',
      'How it works',
      'Questions',
      'Contact',
    ]) {
      const href = screen.getByRole('link', { name }).getAttribute('href');
      expect(document.getElementById(href!.slice(1))).toBeInTheDocument();
    }
    expect(
      screen.getByRole('img', { name: 'A shift interrupted by rain' }),
    ).toHaveAccessibleDescription(/not a map of observations/);
  });
});
