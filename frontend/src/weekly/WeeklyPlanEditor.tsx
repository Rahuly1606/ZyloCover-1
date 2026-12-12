import { useRef, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { errorText } from '../api';
import { Button, Card, ErrorState, Field } from '../ui';
import {
  hundredths,
  perilNames,
  perils,
  perilUnits,
  planSchema,
  tierIds,
  weeklyApi,
  type Peril,
  type Plan,
  type PlanWrite,
  type Tier,
} from './contracts';

type TierField = Partial<Tier> & { key: number };
const moneyFields = [
  ['dailyBenefitPaise', 'Daily benefit (₹)'],
  ['weeklyLimitPaise', 'Weekly payout limit (₹)'],
  ['annualLimitPaise', 'Rolling 12-month payout limit (₹)'],
  ['minWeeklyPaise', 'Minimum weekly price (₹)'],
  ['maxWeeklyPaise', 'Maximum weekly price (₹)'],
] as const;
const perilMap = <T,>(fn: (p: Peril) => T): Record<Peril, T> => ({
  rain: fn('rain'),
  heat: fn('heat'),
  aqi: fn('aqi'),
});
const allowedTierIds = (p: Peril) =>
  p === 'aqi' ? (['T1', 'T2'] as const) : tierIds;
const range = { rain: [0, 3000], heat: [-60, 65], aqi: [0, 500] } as const;

export default function WeeklyPlanEditor({
  plan,
  onCancel,
  onSaved,
}: {
  plan?: Plan;
  onCancel: () => void;
  onSaved: (saved: Plan) => void;
}) {
  const rowKey = useRef(10);
  const [bands, setBands] = useState<Record<Peril, TierField[]>>(() =>
    perilMap((p) =>
      (plan?.perils[p] ?? []).map((row, i) => ({ ...row, key: i })),
    ),
  );
  const [included, setIncluded] = useState(() =>
    perilMap((p) => (plan?.perils[p]?.length ?? 0) > 0),
  );
  const [validation, setValidation] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (data: PlanWrite) =>
      weeklyApi(
        planSchema,
        plan
          ? `/admin/pricing/plans/${encodeURIComponent(plan.id)}`
          : '/admin/pricing/plans',
        {
          method: plan ? 'PUT' : 'POST',
          data: plan ? { ...data, version: plan.version } : data,
        },
      ),
    onSuccess: onSaved,
  });
  function add(p: Peril) {
    const next = rowKey.current++;
    setBands((old) => ({ ...old, [p]: [...old[p], { key: next }] }));
  }
  function toggle(p: Peril, checked: boolean) {
    if (checked && bands[p].length === 0) add(p);
    setIncluded((old) => ({ ...old, [p]: checked }));
  }
  function remove(p: Peril, id: number) {
    setBands((old) => ({
      ...old,
      [p]: old[p].filter((row) => row.key !== id),
    }));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidation(null);
    const form = new FormData(event.currentTarget);
    const read = (key: string) => String(form.get(key) ?? '').trim();
    function number(key: string, name: string) {
      const raw = read(key);
      const result = Number(raw);
      if (!raw || !Number.isFinite(result)) throw new Error(`Enter ${name}.`);
      return result;
    }
    try {
      const typedPerils: PlanWrite['perils'] = {};
      for (const p of perils) {
        if (!included[p]) continue;
        if (!bands[p].length)
          throw new Error(
            `Add at least one ${perilNames[p].toLowerCase()} tier or exclude that peril.`,
          );
        const seen = new Set<Tier['id']>();
        typedPerils[p] = bands[p].map((row, i) => {
          const key = `${p}-${row.key}`;
          const id = allowedTierIds(p).find((t) => t === read(`${key}-id`));
          if (!id || seen.has(id))
            throw new Error(
              `Choose distinct tier keys for ${perilNames[p].toLowerCase()}.`,
            );
          seen.add(id);
          const threshold = number(
            `${key}-threshold`,
            `${perilNames[p].toLowerCase()} tier ${i + 1} threshold`,
          );
          const multiplierBps = hundredths(
            read(`${key}-multiplier`),
            `${perilNames[p].toLowerCase()} benefit multiplier`,
          );
          if (
            multiplierBps === undefined ||
            multiplierBps < 1 ||
            multiplierBps > 10_000
          )
            throw new Error(
              'Benefit multipliers must be greater than 0% and no greater than 100%.',
            );
          return { id, threshold, multiplierBps };
        });
        const current = typedPerils[p];
        const first = current[0]?.id;
        if (first !== 'T1' && (p === 'aqi' || first !== 'T0'))
          throw new Error(
            `Start ${perilNames[p].toLowerCase()} at ${p === 'aqi' ? 'T1' : 'T0 or T1'}.`,
          );
        if (
          current.some(
            (tier, i) =>
              i > 0 &&
              (tier.threshold <= current[i - 1]!.threshold ||
                tier.multiplierBps < current[i - 1]!.multiplierBps ||
                tierIds.indexOf(tier.id) !==
                  tierIds.indexOf(current[i - 1]!.id) + 1),
          )
        )
          throw new Error(
            `Use contiguous ${perilNames[p].toLowerCase()} tier keys with increasing thresholds and nondecreasing multipliers.`,
          );
      }
      if (!Object.keys(typedPerils).length)
        throw new Error('Include at least one peril.');
      const [name, code] = [read('name'), read('code')];
      if (!name || !code) throw new Error('Enter a plan name and code.');
      if (!/^[a-z][a-z0-9_-]{0,31}$/.test(code))
        throw new Error(
          'Start the plan code with a lowercase letter and use only lowercase letters, digits, underscores or hyphens.',
        );
      const termDays = plan?.termDays ?? 7;
      const firstWaitHours = number(
        'firstWaitHours',
        'the first waiting period in hours',
      );
      const amount = (key: (typeof moneyFields)[number][0]) => {
        const parsed = hundredths(
          read(key),
          moneyFields.find(([k]) => k === key)?.[1] ?? 'amount',
        );
        if (parsed === undefined || parsed < 1)
          throw new Error('Plan amounts must be positive.');
        return parsed;
      };
      const data: PlanWrite = {
        code,
        name,
        termDays,
        firstWaitHours,
        recommended: form.has('recommended'),
        autoRenew: plan?.autoRenew ?? true,
        dailyBenefitPaise: amount('dailyBenefitPaise'),
        weeklyLimitPaise: amount('weeklyLimitPaise'),
        annualLimitPaise: amount('annualLimitPaise'),
        minWeeklyPaise: amount('minWeeklyPaise'),
        maxWeeklyPaise: amount('maxWeeklyPaise'),
        perils: typedPerils,
        exclusions: read('exclusions')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      };
      if (data.minWeeklyPaise % 100 || data.maxWeeklyPaise % 100)
        throw new Error('Use whole rupees for the weekly price band.');
      if (
        data.maxWeeklyPaise < data.minWeeklyPaise ||
        data.annualLimitPaise < data.weeklyLimitPaise
      )
        throw new Error(
          'The maximum weekly price and annual limit must not be lower than their respective minimum or weekly limit.',
        );
      save.mutate(data);
    } catch (error) {
      setValidation(errorText(error));
    }
  }
  return (
    <Card className="zc-week-editor">
      <h3>{plan ? `Revise ${plan.name}` : 'Create a preview plan'}</h3>
      <p className="zc-week-note">
        {plan
          ? `Editing version ${plan.version}. Saving creates a new version and retains the old one.`
          : 'New entries appear in the comparison and calculator, not in the active policy marketplace.'}
      </p>
      <form className="zc-form zc-week-form" onSubmit={submit}>
        <div className="zc-week-fields">
          <Field label="Plan name">
            <input
              name="name"
              defaultValue={plan?.name}
              maxLength={80}
              required
            />
          </Field>
          <Field label="Plan code" hint="Short, stable code for this plan.">
            <input
              name="code"
              defaultValue={plan?.code}
              readOnly={!!plan}
              maxLength={32}
              required
            />
          </Field>
          <Field label="First wait (hours)">
            <input
              name="firstWaitHours"
              type="number"
              min="0"
              max="167"
              step="1"
              defaultValue={plan?.firstWaitHours}
              required
            />
          </Field>
          {moneyFields.map(([key, label]) => (
            <Field key={key} label={label}>
              <input
                name={key}
                inputMode="decimal"
                defaultValue={plan ? String(plan[key] / 100) : undefined}
                maxLength={17}
                required
              />
            </Field>
          ))}
        </div>
        <p className="zc-week-note">
          {plan?.termDays ?? 7}-day simulated term, with auto-renewal in the
          preview only.
        </p>
        <div className="zc-week-checks">
          <label>
            <input
              name="recommended"
              type="checkbox"
              defaultChecked={plan?.recommended}
            />{' '}
            Recommended in comparison
          </label>
        </div>
        {perils.map((p) => (
          <fieldset className="zc-week-peril-editor" key={p}>
            <legend>{perilNames[p]}</legend>
            <label className="zc-week-checks">
              <input
                type="checkbox"
                checked={included[p]}
                onChange={(e) => toggle(p, e.target.checked)}
              />{' '}
              Include {perilNames[p].toLowerCase()}
            </label>
            {included[p] && (
              <>
                {bands[p].map((row, i) => {
                  const title = `${perilNames[p]} tier ${i + 1}`;
                  const key = `${p}-${row.key}`;
                  return (
                    <div className="zc-week-tier-editor" key={row.key}>
                      <Field label={`${title} key`}>
                        <select
                          name={`${key}-id`}
                          defaultValue={row.id ?? ''}
                          required
                        >
                          <option value="" disabled>
                            Choose tier
                          </option>
                          {allowedTierIds(p).map((id) => (
                            <option key={id}>{id}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label={`${title} threshold (${perilUnits[p]})`}>
                        <input
                          name={`${key}-threshold`}
                          type="number"
                          step={p === 'aqi' ? '1' : 'any'}
                          min={range[p][0]}
                          max={range[p][1]}
                          defaultValue={row.threshold}
                          required
                        />
                      </Field>
                      <Field label={`${title} multiplier (%)`}>
                        <input
                          name={`${key}-multiplier`}
                          inputMode="decimal"
                          defaultValue={
                            row.multiplierBps === undefined
                              ? ''
                              : String(row.multiplierBps / 100)
                          }
                          required
                        />
                      </Field>
                      <Button
                        variant="quiet"
                        aria-label={`Remove ${title.toLowerCase()}`}
                        disabled={bands[p].length < 2}
                        onClick={() => remove(p, row.key)}
                      >
                        Remove
                      </Button>
                    </div>
                  );
                })}
                <Button
                  variant="secondary"
                  disabled={bands[p].length >= allowedTierIds(p).length}
                  onClick={() => add(p)}
                >
                  Add {perilNames[p].toLowerCase()} tier
                </Button>
              </>
            )}
          </fieldset>
        ))}
        <Field label="Exclusions (one per line)">
          <textarea
            name="exclusions"
            rows={3}
            maxLength={2000}
            defaultValue={plan?.exclusions.join('\n')}
          />
        </Field>
        {validation && (
          <p className="zc-week-warning" role="alert">
            {validation}
          </p>
        )}
        {save.isError && (
          <ErrorState
            title="Could not save preview plan"
            message={errorText(save.error)}
          />
        )}
        <div className="zc-actions">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending
              ? 'Saving…'
              : plan
                ? 'Save new version'
                : 'Create plan'}
          </Button>
          <Button
            variant="secondary"
            onClick={onCancel}
            disabled={save.isPending}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
