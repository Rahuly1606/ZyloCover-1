import { lazy, Suspense } from 'react';
import { Skeleton } from '../ui';

const Worker = lazy(() => import('./WorkerBenefitCalculator'));
const Admin = lazy(() => import('./AdminWeeklyPricing'));

export function WorkerBenefitCalculator() {
  return (
    <Suspense fallback={<Skeleton label="Loading benefit calculator" />}>
      <Worker />
    </Suspense>
  );
}
export function AdminWeeklyPricing() {
  return (
    <Suspense fallback={<Skeleton label="Loading weekly pricing" />}>
      <Admin />
    </Suspense>
  );
}
