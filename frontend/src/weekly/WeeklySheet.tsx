import { type ReactNode } from 'react';
import { Badge, Button, Table } from '../ui';
import { asInr, disclaimer, perilNames, perils, type Plan } from './contracts';
import './weekly.css';

export function PreviewHeading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <header className="zc-week-heading">
      <h1>{title}</h1>
      <p className="zc-lead">{description}</p>
      <p className="zc-week-disclaimer">{disclaimer}</p>
    </header>
  );
}

export function ScrollRegion({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      className="zc-week-scroll"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      {children}
    </div>
  );
}

export function PlanComparison({
  plans,
  selectedPlanId,
  onSelect,
}: {
  plans: Plan[];
  selectedPlanId: string;
  onSelect: (id: string) => void;
}) {
  const rows: [string, (plan: Plan) => ReactNode][] = [
    [
      'Simulated price band / week',
      (p) => `${asInr(p.minWeeklyPaise)}–${asInr(p.maxWeeklyPaise)}`,
    ],
    ['Daily benefit before caps', (p) => asInr(p.dailyBenefitPaise)],
    ['Weekly limit', (p) => asInr(p.weeklyLimitPaise)],
    ['Rolling 12-month limit', (p) => asInr(p.annualLimitPaise)],
    ['Wait on first activation', (p) => `${p.firstWaitHours} hours`],
    [
      'Proposed term',
      (p) =>
        `${p.termDays} days${p.autoRenew ? ', simulated auto-renewal' : ''}`,
    ],
    ...perils.map((type): [string, (plan: Plan) => ReactNode] => [
      perilNames[type],
      (p) => {
        const tiers = p.perils[type];
        if (!tiers?.length) return 'Not covered';
        return tiers.some((t) => t.id === 'T0')
          ? 'Covered with early trigger'
          : 'Covered';
      },
    ]),
    [
      'Exclusions in addition to uncovered perils',
      (p) => (p.exclusions.length ? p.exclusions.join('; ') : 'None listed'),
    ],
  ];
  return (
    <section className="zc-week-section" aria-labelledby="weekly-compare">
      <h2 id="weekly-compare">Compare weekly plans</h2>
      <p className="zc-week-note">
        Proposed terms only. Your active coverage and its payout rules do not
        change.
      </p>
      <ScrollRegion label="Scrollable weekly plan comparison">
        <Table
          caption="Proposed weekly coverage and limits (simulated)"
          headers={[
            'Plan terms',
            ...plans.map((p) => (
              <span className="zc-week-plan-title" key={p.id}>
                {p.name}
                {p.recommended && <Badge tone="success">Recommended</Badge>}
              </span>
            )),
          ]}
          className="zc-week-table zc-week-compare"
        >
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {plans.map((p) => (
                  <td
                    key={p.id}
                    className={
                      p.recommended ? 'zc-week-recommended' : undefined
                    }
                  >
                    {value(p)}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row">Choose a preview</th>
              {plans.map((p) => (
                <td key={p.id}>
                  <Button
                    variant="secondary"
                    aria-pressed={p.id === selectedPlanId}
                    onClick={() => onSelect(p.id)}
                  >
                    {p.id === selectedPlanId
                      ? `${p.name} selected`
                      : `Preview ${p.name}`}
                  </Button>
                </td>
              ))}
            </tr>
          </tbody>
        </Table>
      </ScrollRegion>
    </section>
  );
}
