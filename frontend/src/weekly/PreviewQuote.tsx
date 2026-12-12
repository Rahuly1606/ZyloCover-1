import { lazy, Suspense, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarDays, ReceiptText } from 'lucide-react';
import { cities } from '../account/session';
import { errorText } from '../api';
import { Rows } from '../cover/parts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Skeleton,
  Table,
} from '../ui';
import { PlanComparison, ScrollRegion } from './WeeklySheet';
import {
  asInr,
  backtestSchema,
  catalogSchema,
  displayNumber,
  hundredths,
  multiplier,
  percent,
  perilNames,
  perilUnits,
  quoteSchema,
  ratio,
  sourceName,
  weeklyApi,
  weeklyKey,
  type Backtest,
  type Catalog,
  type Quote,
  type Scenario,
} from './contracts';

const HistoryChart = lazy(() => import('./WeeklyChart'));
const months = new Intl.DateTimeFormat('en-IN', {
  month: 'long',
  timeZone: 'UTC',
});

function QuoteReceipt({
  result,
  choosePlan,
}: {
  result: Quote;
  choosePlan: (id: string) => void;
}) {
  const { quote: q, plan, suggestion } = result;
  return (
    <article className="zc-week-receipt" aria-label="Weekly price receipt">
      <div className="zc-week-receipt-head">
        <ReceiptText aria-hidden="true" size={22} />
        <h3>{plan.name}: weekly receipt</h3>
        <Badge tone="simulated">Simulated</Badge>
      </div>
      <div className="zc-week-due">
        <p>This week’s price</p>
        <p className="zc-week-total">
          <strong>{asInr(q.finalWeeklyPaise)}</strong>
          <span> / week</span>
        </p>
        <p>
          Annual average:{' '}
          <strong>{asInr(q.annualAverageWeeklyPaise)} / week</strong>
        </p>
      </div>
      <p className="zc-week-note">
        Version {plan.version},{' '}
        {months.format(new Date(Date.UTC(2000, q.month - 1, 1)))} seasonal
        estimate, {q.termWeeks}-week option. This quote does not activate a
        policy.
      </p>
      {q.affordabilityWarning && (
        <aside className="zc-week-warning" aria-label="Affordability warning">
          <strong>Above the affordability guardrail</strong>
          <p>
            This simulated price is {percent(q.premiumShareOfWeeklyEarnings)} of
            your declared weekly earnings.
          </p>
          {suggestion ? (
            <Button
              variant="secondary"
              onClick={() => choosePlan(suggestion.planId)}
            >
              Preview {suggestion.planName} at{' '}
              {asInr(suggestion.finalWeeklyPaise)} / week
            </Button>
          ) : (
            <p>No cheaper comparison was returned for these inputs.</p>
          )}
        </aside>
      )}
      <Rows
        rows={[
          ['Effective daily benefit', asInr(q.effectiveDailyPaise)],
          ['Maximum in one policy week', asInr(q.weeklyLimitPaise)],
          ['Maximum in rolling 12 months', asInr(q.annualLimitPaise)],
          [
            'Premium share of weekly earnings',
            q.premiumShareOfWeeklyEarnings === null
              ? 'Enter weekly earnings'
              : percent(q.premiumShareOfWeeklyEarnings),
          ],
          [
            'Daily income replacement',
            q.incomeReplacementRatio === null
              ? 'Enter daily earnings'
              : percent(q.incomeReplacementRatio),
          ],
          ['Annual benefit-to-premium ratio', ratio(q.benefitToPremiumRatio)],
        ]}
      />
      <details className="zc-week-details">
        <summary>How this price was calculated</summary>
        <p className="zc-week-note">
          The engine estimates loss for each covered peril, divides the total by
          the target loss ratio, adjusts for occupation, applies the plan’s
          price band, then applies the discounts and rounds the weekly price.
        </p>
        <Rows
          rows={[
            ...(q.targetLossRatioBps === undefined
              ? []
              : [
                  [
                    'Target loss ratio',
                    percent(q.targetLossRatioBps / 10_000),
                  ] as [string, string],
                ]),
            ['Expected weekly loss', asInr(q.expectedWeeklyLossPaise)],
            [
              'Technical price before occupation and limits',
              asInr(q.technicalWeeklyPaise),
            ],
            ['Occupation factor', multiplier(q.occupationFactorBps)],
            ['List price after band', asInr(q.listWeeklyPaise)],
            [
              'Plan price band adjustment',
              q.clampApplied === 'min'
                ? 'Raised to plan minimum'
                : q.clampApplied === 'max'
                  ? 'Capped at plan maximum'
                  : 'None',
            ],
            ['Claim-free discount', percent(q.noClaimDiscountBps / 10_000)],
            ['Prepay discount', percent(q.prepayDiscountBps / 10_000)],
            ['Expected loss / final price', percent(q.expectedLossRatio)],
          ]}
        />
        {q.underpriced && (
          <p className="zc-week-warning">
            Loss-ratio watch: the technical price exceeds the plan’s maximum.
            This does not change the list-price band.
          </p>
        )}
        <div className="zc-week-risk">
          {q.perils.map((p) => (
            <section key={p.type}>
              <h4>{perilNames[p.type]}</h4>
              <p>
                {displayNumber(p.triggerDaysPerYear)} trigger days/year ·{' '}
                {displayNumber(p.seasonFactor)}× season factor ·{' '}
                {multiplier(p.avgTierMultiplierBps)} average tier
              </p>
              <p>
                <strong>{asInr(p.expectedLossPaise)}</strong> expected per week
              </p>
              <p className="zc-week-note">
                {sourceName(p.source)}
                {p.years ? ` · ${displayNumber(p.years)} years` : ''}
                {p.validDays !== undefined && p.validDays !== null
                  ? ` · ${p.validDays} valid days`
                  : ''}
              </p>
            </section>
          ))}
        </div>
      </details>
    </article>
  );
}

function BenefitSchedule({ result }: { result: Quote }) {
  return (
    <section className="zc-week-section" aria-labelledby="weekly-schedule">
      <h2 id="weekly-schedule">Simulated payout schedule</h2>
      <p className="zc-week-note">
        Amounts are for one qualifying window with the entered daily earnings,
        before any remaining-limit or waiting-period reductions. These are
        estimates, not actual payouts.
      </p>
      <ScrollRegion label="Scrollable simulated payout schedule">
        <Table
          caption="Benefits by peril and tier"
          headers={['Peril', 'Tier', 'Range', 'Multiplier', 'Simulated amount']}
          className="zc-week-table"
        >
          <tbody>
            {result.quote.schedule.map((s) => (
              <tr key={`${s.type}-${s.tier}`}>
                <th scope="row">{perilNames[s.type]}</th>
                <td>{s.tier}</td>
                <td>
                  {displayNumber(s.threshold)} {perilUnits[s.type]}
                  {s.upperExclusive == null
                    ? ' or more'
                    : ` to under ${displayNumber(s.upperExclusive)}`}
                </td>
                <td>{multiplier(s.multiplierBps)}</td>
                <td className="zc-week-money">{asInr(s.amountPaise)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </ScrollRegion>
    </section>
  );
}

function History({ data }: { data: Backtest }) {
  return (
    <div className="zc-week-history">
      <Badge tone="simulated">
        Hypothetical, based on historical weather, simulated
      </Badge>
      <p className="zc-week-note">
        Archive interval: {data.from} to {data.to}.
      </p>
      {data.coverage && (
        <p className="zc-week-note" aria-label="Archive coverage">
          {Object.entries(data.coverage.validDays)
            .map(
              ([type, days]) =>
                `${perilNames[type as keyof typeof perilNames]}: ${days} of ${data.coverage?.expectedDays} valid days`,
            )
            .join('; ')}
        </p>
      )}
      {data.partial && (
        <p className="zc-week-warning">
          The archive is incomplete for this scenario. Only available readings
          were replayed; missing windows are not counted as quiet days.
        </p>
      )}
      <Rows
        rows={[
          ['Simulated total benefits', asInr(data.totalPaidPaise)],
          ['Simulated total premiums', asInr(data.totalPremiumPaise)],
          ['Net (benefits less premiums)', asInr(data.netPaise)],
        ]}
      />
      <Suspense fallback={<Skeleton label="Loading chart" />}>
        <HistoryChart months={data.months} />
      </Suspense>
      <details className="zc-week-details">
        <summary>Monthly data</summary>
        <ScrollRegion label="Scrollable monthly backtest results">
          <Table
            caption="Historical preview, by month"
            headers={['Month', 'Simulated benefits', 'Simulated premiums']}
            className="zc-week-table"
          >
            <tbody>
              {data.months.map((m) => (
                <tr key={m.month}>
                  <th scope="row">{m.month}</th>
                  <td>{asInr(m.paidPaise)}</td>
                  <td>{asInr(m.premiumPaise)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </ScrollRegion>
      </details>
    </div>
  );
}

function QuoteWorkbench({
  catalog,
  city,
  refreshCatalogue,
}: {
  catalog: Catalog;
  city?: Scenario['city'];
  refreshCatalogue: () => void;
}) {
  const plans = catalog.plans.filter((p) => p.active);
  const [picked, setPicked] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const selection =
    plans.find((p) => p.id === picked) ??
    plans.find((p) => p.recommended) ??
    plans[0];
  const quote = useMutation({
    mutationKey: [...weeklyKey, 'quote'],
    gcTime: 0,
    mutationFn: (scenario: Scenario) =>
      weeklyApi(quoteSchema, '/pricing/quote', {
        method: 'POST',
        data: scenario,
      }),
  });
  const replay = useMutation({
    mutationKey: [...weeklyKey, 'backtest'],
    gcTime: 0,
    mutationFn: (scenario: Scenario) =>
      weeklyApi(backtestSchema, '/pricing/backtest', {
        method: 'POST',
        data: scenario,
      }),
  });
  const clear = () => {
    quote.reset();
    replay.reset();
    setInputError(null);
  };
  const choose = (id: string) => {
    setPicked(id);
    clear();
  };
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (name: string) => String(form.get(name) ?? '');
    clear();
    try {
      const requestedCity = cities.find((c) => c === get('city'));
      const occupation = catalog.occupations.find(
        (o) => o.value === get('occupation'),
      );
      const termWeeks = catalog.terms.find((t) => t === Number(get('term')));
      if (!selection || !requestedCity || !occupation || !termWeeks)
        throw new Error('Choose a plan, city, occupation and term.');
      const claimFree = get('claimFreeWeeks');
      const claimFreeWeeks = claimFree === '' ? undefined : Number(claimFree);
      if (
        claimFreeWeeks !== undefined &&
        (!Number.isSafeInteger(claimFreeWeeks) || claimFreeWeeks < 0)
      )
        throw new Error('Use a whole number of claim-free weeks.');
      const declaredDailyEarningsPaise = hundredths(
        get('daily'),
        'daily earnings',
        true,
      );
      const declaredWeeklyEarningsPaise = hundredths(
        get('weekly'),
        'weekly earnings',
        true,
      );
      if (declaredDailyEarningsPaise === 0 || declaredWeeklyEarningsPaise === 0)
        throw new Error('Enter positive earnings or leave the field blank.');
      quote.mutate({
        planId: selection.id,
        city: requestedCity,
        occupation: occupation.value,
        termWeeks,
        ...(claimFreeWeeks !== undefined && { claimFreeWeeks }),
        ...(declaredDailyEarningsPaise !== undefined && {
          declaredDailyEarningsPaise,
        }),
        ...(declaredWeeklyEarningsPaise !== undefined && {
          declaredWeeklyEarningsPaise,
        }),
      });
    } catch (err) {
      setInputError(errorText(err));
    }
  }
  if (!selection || !catalog.occupations.length || !catalog.terms.length)
    return (
      <EmptyState
        title="No weekly preview plans"
        description="The current catalogue has no quotable preview. Your active cover is unchanged."
      />
    );
  const stale =
    !!quote.data &&
    (quote.data.plan.id !== selection.id ||
      quote.data.plan.version !== selection.version);
  const result = stale ? undefined : quote.data;
  return (
    <>
      <div className="zc-week-workbench">
        <Card className="zc-week-form-card">
          <h2>Price your work week</h2>
          <p className="zc-week-note">
            Enter a scenario. Earnings are optional and self-reported; they are
            not verified income.
          </p>
          <form
            className="zc-form zc-week-form"
            onSubmit={submit}
            onChange={clear}
          >
            <Field
              label="Plan"
              hint="These plans are for comparison, not activation."
            >
              <select
                name="plan"
                value={selection.id}
                onChange={(e) => choose(e.target.value)}
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.recommended ? ' (recommended)' : ''}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="City">
              <select name="city" defaultValue={city ?? ''} required>
                <option value="" disabled>
                  Select a city
                </option>
                {cities.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Occupation">
              <select name="occupation" defaultValue="" required>
                <option value="" disabled>
                  Select an occupation
                </option>
                {catalog.occupations.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Prepay option (weeks)">
              <select name="term" defaultValue={catalog.terms[0]} required>
                {catalog.terms.map((w) => (
                  <option key={w} value={w}>
                    {w} {w === 1 ? 'week' : 'weeks'}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Declared daily earnings (₹, optional)"
              hint="Used to show the daily income cap and replacement percentage."
            >
              <input
                name="daily"
                inputMode="decimal"
                autoComplete="off"
                maxLength={17}
              />
            </Field>
            <Field
              label="Declared weekly earnings (₹, optional)"
              hint="Enter your own weekly figure; the calculator does not assume how many days you work."
            >
              <input
                name="weekly"
                inputMode="decimal"
                autoComplete="off"
                maxLength={17}
              />
            </Field>
            <Field label="Consecutive claim-free weeks (optional)">
              <input
                name="claimFreeWeeks"
                type="number"
                min="0"
                max="520"
                step="1"
                inputMode="numeric"
              />
            </Field>
            {inputError && (
              <p className="zc-week-warning" role="alert">
                {inputError}
              </p>
            )}
            <Button type="submit" disabled={quote.isPending}>
              {quote.isPending ? 'Calculating…' : 'Calculate weekly price'}
            </Button>
          </form>
        </Card>
        <div
          className="zc-week-quote-slot"
          aria-live="polite"
          aria-atomic="false"
        >
          {quote.isPending ? (
            <Skeleton label="Calculating weekly price" lines={5} />
          ) : quote.isError ? (
            <ErrorState
              title="Could not calculate a price"
              message={errorText(quote.error)}
              onRetry={() => quote.variables && quote.mutate(quote.variables)}
            />
          ) : stale ? (
            <ErrorState
              title="Plan changed"
              message="The proposed terms have changed. Refresh the plan catalogue before comparing this receipt."
              onRetry={refreshCatalogue}
            />
          ) : result ? (
            <QuoteReceipt result={result} choosePlan={choose} />
          ) : (
            <EmptyState
              title="Your weekly receipt"
              description="Calculate a weekly price to see the estimated benefit, how discounts apply and whether it fits your declared budget."
            />
          )}
        </div>
      </div>
      {result && (
        <>
          <BenefitSchedule result={result} />
          <section
            className="zc-week-section"
            aria-labelledby="weekly-backtest"
          >
            <div className="zc-week-section-lead">
              <CalendarDays size={21} aria-hidden="true" />
              <h2 id="weekly-backtest">Replay the historical weather</h2>
            </div>
            <p className="zc-week-note">
              See how the proposed benefit formula would have behaved over the
              last 12 months of available history. Nothing is charged, credited
              or added to your account.
            </p>
            <Button
              variant="secondary"
              disabled={replay.isPending}
              onClick={() => quote.variables && replay.mutate(quote.variables)}
            >
              {replay.isPending ? 'Replaying…' : 'Run historical backtest'}
            </Button>
            <div className="zc-week-backtest-output" aria-live="polite">
              {replay.isPending && (
                <Skeleton label="Replaying historical weather" />
              )}
              {replay.isError && (
                <ErrorState
                  title="Historical backtest could not run"
                  message={errorText(replay.error)}
                />
              )}
              {replay.data &&
                (replay.data.available ? (
                  <History data={replay.data} />
                ) : (
                  <EmptyState
                    title="Historical backtest unavailable"
                    description={replay.data.reason}
                  />
                ))}
            </div>
          </section>
        </>
      )}
      <PlanComparison
        plans={plans}
        selectedPlanId={selection.id}
        onSelect={choose}
      />
    </>
  );
}

export function WeeklyPreview({ city }: { city?: Scenario['city'] }) {
  const catalog = useQuery({
    queryKey: [...weeklyKey, 'catalog'],
    queryFn: ({ signal }) =>
      weeklyApi(catalogSchema, '/pricing/plans', { signal }),
  });
  if (catalog.isPending)
    return <Skeleton label="Loading weekly preview plans" />;
  if (catalog.isError)
    return (
      <ErrorState
        title="Could not load weekly preview plans"
        message={errorText(catalog.error)}
        onRetry={() => void catalog.refetch()}
      />
    );
  return (
    <QuoteWorkbench
      catalog={catalog.data}
      city={city}
      refreshCatalogue={() => void catalog.refetch()}
    />
  );
}
