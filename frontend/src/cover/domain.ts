import { type Profile, occupationText } from '../account/session';

export type EventType = 'rain' | 'heat' | 'aqi';
export type Occupation = Profile['occupation'];
export const eventTypes = ['rain', 'heat', 'aqi'] as const;
export const levels = ['moderate', 'severe', 'extreme'] as const;
export const events = {
  rain: { name: 'Heavy rain', unit: 'mm' },
  heat: { name: 'Extreme heat', unit: '°C' },
  aqi: { name: 'Severe air pollution', unit: 'CPCB AQI' },
} as const;
export interface Trigger {
  threshold: number;
  durationHours: number;
  severe: number;
  extreme: number;
}
export interface Terms {
  weekly?: {
    weeklyLimitPaise: number;
    perils: Record<
      string,
      { id: string; threshold: number; multiplierBps: number }[]
    >;
  };
  basePremiumPaise: number;
  dailyBenefitPaise: number;
  perEventLimitPaise: number;
  annualLimitPaise: number;
  waitingHours: number;
  termDays: number;
  tierPercent: number;
  occupationPercent: Record<Occupation, number>;
  cityPercent: Partial<Record<Profile['city'], number>>;
  coveredTypes: EventType[];
  rules: Record<EventType, Trigger>;
  severityPercent: Record<(typeof levels)[number], number>;
  excludedOccupations: Occupation[];
}
export interface Plan {
  id: string;
  name: string;
  version: number;
  active: boolean;
  terms: Terms;
}
export interface Premium {
  basePremiumPaise: number;
  occupationPercent: number;
  cityPercent: number;
  tierPercent: number;
  premiumPaise: number;
}
export interface Policy {
  renewWeekly?: boolean;
  id: string;
  planId: string;
  ownerId: string;
  status: 'DRAFT' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED';
  coverageCity: Profile['city'];
  occupation: Occupation;
  startsAt: string | null;
  endsAt: string | null;
  cancelledAt: string | null;
  snapshot: Pick<Plan, 'name' | 'version' | 'terms'>;
  premium: Premium;
  paidPaise: number;
  reservedPaise: number;
}
const price = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
export const inr = (paise: number) =>
  Number.isSafeInteger(paise) ? price.format(paise / 100) : 'Not available';
const moment = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});
export function ist(value: string | null) {
  if (!value) return 'Not set';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? 'Not available'
    : `${moment.format(d)} IST`;
}
export const words = (value: number, singular: string) =>
  `${value} ${singular}${value === 1 ? '' : 's'}`;
export const factor = (p: number) =>
  `${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 4 })}×`;
export const exclusions = (t: Terms) =>
  t.excludedOccupations.map((k) => occupationText[k]).join(', ') || 'None';
export const statusNames = {
  DRAFT: 'Draft',
  ACTIVE: 'Active',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
} as const;
export const ruleLine = (id: EventType, t: Trigger) =>
  `${t.threshold} ${events[id].unit} or more ${id === 'rain' ? 'in' : 'for at least'} ${words(t.durationHours, 'hour')}${id === 'heat' ? ' (consecutive)' : ''}`;
export const pageSize = 12;
