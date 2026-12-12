import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Link,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router-dom';
import { type User, occupationText } from '../account/session';
import { api, errorText } from '../api';
import { Badge, Button, Card, ErrorState, Skeleton, Toast } from '../ui';
import type { Plan, Policy, Premium } from './domain';
import { Page, PremiumBreakdown, TermsSheet } from './parts';
export default function PlanDetail() {
  const { id = '' } = useParams();
  return <PlanView key={id} id={id} />;
}
function PlanView({ id }: { id: string }) {
  const u = useOutletContext<User>(),
    navigate = useNavigate(),
    qc = useQueryClient();
  const [asked, setAsked] = useState(false);
  const plan = useQuery({
    queryKey: ['plan', u.id, id],
    queryFn: ({ signal }) => api<Plan>(`/plans/${id}`, { signal }),
    retry: false,
  });
  const quote = useQuery({
    queryKey: [
      'estimate',
      u.id,
      id,
      plan.data?.version,
      u.profile?.city,
      u.profile?.occupation,
    ],
    enabled: !!u.profile && !!plan.data && asked,
    queryFn: ({ signal }) =>
      api<Premium>(`/plans/${id}/estimate`, {
        method: 'POST',
        data: {},
        signal,
      }),
    retry: false,
  });
  const draft = useMutation({
    mutationFn: () =>
      api<Policy>('/policies', { method: 'POST', data: { planId: id } }),
    onSuccess: async (p) => {
      qc.setQueryData(['policy', u.id, p.id], p);
      await qc.invalidateQueries({ queryKey: ['policies', u.id] });
      navigate(`/worker/policies/${p.id}`);
    },
  });
  return (
    <Page
      title={plan.data?.name ?? 'Plan details'}
      help="Review the terms, then get a premium estimate for your saved work profile."
    >
      <Link className="zc-inline-link" to="/worker/plans">
        Back to marketplace
      </Link>
      {plan.isPending ? (
        <Skeleton label="Loading plan" />
      ) : plan.isError ? (
        <ErrorState
          message={errorText(plan.error)}
          onRetry={() => void plan.refetch()}
        />
      ) : (
        <>
          <div className="zc-cover-title">
            <Badge>Plan version {plan.data.version}</Badge>
            <Badge tone="simulated">Illustrative terms</Badge>
          </div>
          <TermsSheet terms={plan.data.terms} />
          {!u.profile ? (
            <Card>
              <h2>Complete your work profile first</h2>
              <Link to="/worker/profile" className="zc-inline-link">
                Set working city and occupation
              </Link>
            </Card>
          ) : (
            <Card>
              <h2>Premium estimator</h2>
              <p className="zc-subnote">
                Estimate for {occupationText[u.profile.occupation]} in{' '}
                {u.profile.city}.
              </p>
              {!asked ? (
                <Button onClick={() => setAsked(true)}>Get my estimate</Button>
              ) : quote.isPending ? (
                <Skeleton label="Calculating estimate" />
              ) : quote.isError ? (
                <ErrorState
                  title="Could not calculate the estimate"
                  message={errorText(quote.error)}
                  onRetry={() => void quote.refetch()}
                />
              ) : (
                <>
                  <PremiumBreakdown quote={quote.data} />
                  <p className="zc-subnote">
                    Save a draft to review the exact terms before activation. No
                    cover starts in draft.
                  </p>
                  <Button
                    disabled={draft.isPending}
                    onClick={() => draft.mutate()}
                  >
                    {draft.isPending ? 'Saving draft…' : 'Create policy draft'}
                  </Button>
                  {draft.isError && (
                    <Toast tone="error">
                      {errorText(draft.error)} Check{' '}
                      <Link to="/worker/policies" className="zc-inline-link">
                        My policies
                      </Link>{' '}
                      before trying again.
                    </Toast>
                  )}
                </>
              )}
            </Card>
          )}
        </>
      )}
    </Page>
  );
}
