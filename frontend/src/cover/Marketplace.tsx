import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useOutletContext } from 'react-router-dom';
import { CloudRain, ThermometerSun, Wind } from 'lucide-react';
import { type User } from '../account/session';
import { apiPage, errorText } from '../api';
import { Badge, Card, EmptyState, ErrorState, Skeleton, Table } from '../ui';
import {
  events,
  eventTypes,
  exclusions,
  inr,
  pageSize,
  ruleLine,
  words,
  type Plan,
} from './domain';
import { Page, Pager } from './parts';
const icons = { rain: CloudRain, heat: ThermometerSun, aqi: Wind };
export default function Marketplace() {
  const u = useOutletContext<User>();
  const [page, setPage] = useState(1),
    [picked, setPicked] = useState<string[] | null>(null);
  const query = useQuery({
    queryKey: ['worker-plans', u.id, page],
    queryFn: ({ signal }) =>
      apiPage<Plan[]>('/plans', { params: { page, limit: pageSize }, signal }),
    retry: false,
  });
  const plans = query.data?.data.filter((p) => p.active) ?? [];
  const selection = (picked ?? plans.slice(0, 2).map((p) => p.id)).filter(
    (id) => plans.some((p) => p.id === id),
  );
  const compared = plans.filter((p) => selection.includes(p.id));
  const choose = (id: string) =>
    setPicked(
      selection.includes(id)
        ? selection.filter((i) => i !== id)
        : [...selection, id].slice(0, 3),
    );
  return (
    <Page
      title="Plan marketplace"
      help="Compare the cover you would have on a disrupted shift. These are simulated plans, not insurance offers."
    >
      {u.profile &&
        plans.length > 0 &&
        !plans.some((p) => p.terms.cityPercent[u.profile!.city] != null) && (
          <Card>
            <h2>Weekly options in {u.profile.city}</h2>
            <p>
              The Shift catalogue below has no saved rate for this location.
              Check the weekly calculator for local pricing and availability.
            </p>
            <Link className="zc-inline-link" to="/worker/benefit-calculator">
              Explore weekly plans
            </Link>
          </Card>
        )}
      {!u.profile && (
        <Card>
          <p>
            Set your occupation and working city to get a personal estimate.
          </p>
          <Link className="zc-inline-link" to="/worker/profile">
            Complete work profile
          </Link>
        </Card>
      )}
      {query.isPending ? (
        <Skeleton label="Loading plans" />
      ) : query.isError ? (
        <ErrorState
          message={errorText(query.error)}
          onRetry={() => void query.refetch()}
        />
      ) : plans.length === 0 ? (
        <EmptyState
          title="No plans are available"
          description="An operator can publish a plan from the plan desk."
        />
      ) : (
        <>
          <div className="zc-plan-grid">
            {plans.map((p) => (
              <Card className="zc-plan-ticket" key={p.id}>
                <div className="zc-cover-title">
                  <h2>{p.name}</h2>
                  <Badge>v{p.version}</Badge>
                </div>
                <p className="zc-subnote">Daily benefit</p>
                <p className="zc-cover-amount">
                  {inr(p.terms.dailyBenefitPaise)}
                </p>
                <p className="zc-subnote">
                  Up to {inr(p.terms.perEventLimitPaise)} for one event.
                </p>
                <div className="zc-cover-types">
                  {p.terms.coveredTypes.map((k) => {
                    const Icon = icons[k];
                    return (
                      <span key={k}>
                        <Icon aria-hidden="true" size={16} />
                        {events[k].name}
                      </span>
                    );
                  })}
                </div>
                <div className="zc-ticket-foot">
                  <Link className="zc-inline-link" to={`/worker/plans/${p.id}`}>
                    View {p.name}
                  </Link>
                  <label>
                    <input
                      type="checkbox"
                      checked={selection.includes(p.id)}
                      disabled={
                        !selection.includes(p.id) && selection.length >= 3
                      }
                      onChange={() => choose(p.id)}
                    />
                    Compare <span className="zc-sr">{p.name}</span>
                  </label>
                </div>
              </Card>
            ))}
          </div>
          <Pager
            page={page}
            total={query.data?.meta.total}
            limit={pageSize}
            onChange={(n) => {
              setPage(n);
              setPicked(null);
            }}
          />
          <Card>
            <h2>Side-by-side comparison</h2>
            <p className="zc-subnote">
              Choose up to three plans on this page. Amounts are simulated INR.
            </p>
            {compared.length === 0 ? (
              <EmptyState
                title="Choose plans to compare"
                description="Select Compare on at least one plan above."
              />
            ) : (
              <Table
                caption="Selected plan terms"
                headers={['Plan term', ...compared.map((p) => p.name)]}
              >
                <tbody>
                  {(
                    [
                      [
                        'Base premium',
                        (p: Plan) => inr(p.terms.basePremiumPaise),
                      ],
                      [
                        'Daily benefit',
                        (p: Plan) => inr(p.terms.dailyBenefitPaise),
                      ],
                      [
                        'Per event',
                        (p: Plan) => inr(p.terms.perEventLimitPaise),
                      ],
                      [
                        'Annual limit',
                        (p: Plan) => inr(p.terms.annualLimitPaise),
                      ],
                      [
                        'Waiting period',
                        (p: Plan) => words(p.terms.waitingHours, 'hour'),
                      ],
                      [
                        'Policy term',
                        (p: Plan) => words(p.terms.termDays, 'day'),
                      ],
                      [
                        'Excluded occupations',
                        (p: Plan) => exclusions(p.terms),
                      ],
                      ...eventTypes.map((k) => [
                        events[k].name,
                        (p: Plan) =>
                          p.terms.coveredTypes.includes(k)
                            ? ruleLine(k, p.terms.rules[k])
                            : 'Not covered',
                      ]),
                    ] as [string, (p: Plan) => string][]
                  ).map(([label, value]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      {compared.map((p) => (
                        <td key={p.id}>{value(p)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </>
      )}
    </Page>
  );
}
