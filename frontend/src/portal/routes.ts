import { lazy } from 'react';
import type { ComponentType } from 'react';
import { Policies, PolicyDetail } from '../cover/Policies';
import ProfilePage from '../account/ProfilePage';
import {
  WorkerBenefitCalculator,
  AdminWeeklyPricing,
} from '../weekly/WeeklyRouteEntry';
import { WorkerPayouts, AdminPayouts } from '../payments/Payouts';
import { Transactions, Notifications } from '../payments/Ledger';
import { WorkerExplanations } from '../eligibility/Evaluations';
import {
  Conditions,
  EventDetail,
  EventMonitor,
} from '../weather/ObservationPages';

const Support = lazy(() => import('../operator/Support'));
const Security = lazy(() => import('../account/Security'));
const Workers = lazy(() => import('../operator/Workers'));
const AuditLog = lazy(() => import('../operator/AuditLog'));
const Marketplace = lazy(() => import('../cover/Marketplace'));
const PlanDetail = lazy(() => import('../cover/PlanDetail'));
const AdminPlans = lazy(() => import('../cover/AdminPlans'));
const Simulator = lazy(() => import('../weather/Simulator'));
const Forecast = lazy(() => import('../weather/Forecast'));

/** Feature pages use the authenticated user via useOutletContext<User>().
 * Register routes here so navigation cannot link to a missing screen.
 * Use nav:false for parameterized detail routes. */
export interface PortalFeature {
  path: string;
  label: string;
  Component: ComponentType;
  nav?: boolean;
}
export const workerFeatures: PortalFeature[] = [
  {
    path: 'security',
    label: 'Account security',
    Component: Security,
    nav: false,
  },
  { path: 'plans', label: 'Plan marketplace', Component: Marketplace },
  {
    path: 'benefit-calculator',
    label: 'Benefit calculator',
    Component: WorkerBenefitCalculator,
  },
  {
    path: 'plans/:id',
    label: 'Plan details',
    Component: PlanDetail,
    nav: false,
  },
  { path: 'policies', label: 'My policies', Component: Policies },
  {
    path: 'policies/:id',
    label: 'Policy record',
    Component: PolicyDetail,
    nav: false,
  },
  {
    path: 'explanations',
    label: 'Eligibility explanations',
    Component: WorkerExplanations,
  },
  { path: 'payouts', label: 'Payout history', Component: WorkerPayouts },
  {
    path: 'transactions',
    label: 'Transaction ledger',
    Component: Transactions,
  },
  { path: 'notifications', label: 'Notifications', Component: Notifications },
  { path: 'conditions', label: 'Local conditions', Component: Conditions },
  {
    path: 'forecast',
    label: '72-hour forecast',
    Component: Forecast,
  },
  { path: 'support', label: 'Support desk', Component: Support },
  { path: 'profile', label: 'Work profile', Component: ProfilePage },
];
export const adminFeatures: PortalFeature[] = [
  {
    path: 'security',
    label: 'Account security',
    Component: Security,
    nav: false,
  },
  { path: 'support', label: 'Support desk', Component: Support },
  { path: 'workers', label: 'Worker accounts', Component: Workers },
  { path: 'audit', label: 'Audit log', Component: AuditLog },
  { path: 'simulator', label: 'Event simulator', Component: Simulator },
  { path: 'events', label: 'Event monitor', Component: EventMonitor },
  {
    path: 'events/:id',
    label: 'Event record',
    Component: EventDetail,
    nav: false,
  },
  { path: 'payouts', label: 'Payout management', Component: AdminPayouts },
  { path: 'plans', label: 'Plan desk', Component: AdminPlans },
  {
    path: 'weekly-pricing',
    label: 'Weekly pricing',
    Component: AdminWeeklyPricing,
  },
];
