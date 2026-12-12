import type { ReactNode } from 'react';
import { Badge, Button, Card, Table } from '../ui';
import {
  events,
  exclusions,
  factor,
  inr,
  levels,
  ruleLine,
  statusNames,
  words,
  type Policy,
  type Premium,
  type Terms,
} from './domain';
import './coverage.css';

export function Page({
  title,
  help,
  children,
}: {
  title: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <section className="zc-panel-body zc-cover-page">
      <h1>{title}</h1>
      {help && <p className="zc-lead">{help}</p>}
      {children}
    </section>
  );
}
export function PolicyStatus({ status }: { status: Policy['status'] }) {
  return (
    <Badge
      tone={
        status === 'ACTIVE'
          ? 'success'
          : status === 'DRAFT'
            ? 'info'
            : 'neutral'
      }
    >
      {statusNames[status]}
    </Badge>
  );
}
export function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="zc-readout">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export function PremiumBreakdown({
  quote,
  title = 'Your simulated premium',
}: {
  quote: Premium;
  title?: string;
}) {
  return (
    <Card className="zc-cover-quote">
      <h2>{title}</h2>
      <p className="zc-cover-amount">{inr(quote.premiumPaise)}</p>
      <p className="zc-subnote">
        For the policy term. No money will be collected.
      </p>
      <Rows
        rows={[
          ['Base premium', inr(quote.basePremiumPaise)],
          ['Occupation factor', factor(quote.occupationPercent)],
          ['City factor', factor(quote.cityPercent)],
          ['Coverage tier factor', factor(quote.tierPercent)],
        ]}
      />
      <p className="zc-subnote">
        Base premium × occupation factor × city factor × coverage tier factor.
      </p>
    </Card>
  );
}
export function TermsSheet({ terms: t }: { terms: Terms }) {
  return (
    <Card className="zc-cover-sheet">
      <h2>Illustrative cover terms</h2>
      <Rows
        rows={[
          ['Daily benefit', inr(t.dailyBenefitPaise)],
          ['Per-event limit', inr(t.perEventLimitPaise)],
          ['Annual limit', inr(t.annualLimitPaise)],
          ['Policy term', words(t.termDays, 'day')],
          ['Waiting period', words(t.waitingHours, 'hour')],
          ['Excluded occupations', exclusions(t)],
        ]}
      />
      <h3>Disruption triggers</h3>
      <p className="zc-subnote">
        These are plan thresholds, not weather observations.
      </p>
      <Table
        caption="Minimum measurements for this plan"
        headers={['Event', 'Minimum trigger', 'Severe from', 'Extreme from']}
      >
        <tbody>
          {t.coveredTypes.map((k) => (
            <tr key={k}>
              <th scope="row">{events[k].name}</th>
              <td>{ruleLine(k, t.rules[k])}</td>
              <td>
                {t.rules[k].severe} {events[k].unit}
              </td>
              <td>
                {t.rules[k].extreme} {events[k].unit}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <h3>Benefit multipliers</h3>
      <p className="zc-subnote">
        {levels
          .map(
            (k) =>
              `${k.charAt(0).toUpperCase()}${k.slice(1)}: ${factor(t.severityPercent[k])}`,
          )
          .join('; ')}
        . Limits still apply.
      </p>
    </Card>
  );
}
export function Pager({
  page,
  total,
  limit,
  onChange,
}: {
  page: number;
  total?: number;
  limit: number;
  onChange: (p: number) => void;
}) {
  if (total === undefined || total <= limit) return null;
  const n = Math.ceil(total / limit);
  return (
    <nav className="zc-cover-pager" aria-label="List pages">
      <Button
        variant="secondary"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        Previous page
      </Button>
      <span>
        Page {page} of {n}
      </span>
      <Button
        variant="secondary"
        disabled={page >= n}
        onClick={() => onChange(page + 1)}
      >
        Next page
      </Button>
    </nav>
  );
}
