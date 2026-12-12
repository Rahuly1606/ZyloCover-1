import { z } from 'zod';
import { cities, type Profile } from '../account/session';
import { eventTypes, type EventType } from '../cover/domain';

export type ReadingUnit = 'mm' | 'C' | 'CPCB_AQI';
export type Aggregation = 'total' | 'sustained' | 'average24h';
export type Source = 'live' | 'simulated';
export interface SimulationInput {
  type: EventType;
  city: Profile['city'];
  value: number;
  unit: ReadingUnit;
  durationHours: number;
  timestamp: string;
  aggregation: Aggregation;
}
export interface Observation extends SimulationInput {
  id: string;
  windowStart: string;
  windowEnd: string;
  verifiedAt: string | null;
  source: Source;
  providerId?: string | null;
  rejectionReasons?: { field: string; code: string; message: string }[];
  status: string;
  trace: { stage: string; message: string; at: string }[];
}
export function providerDescription(event: Observation) {
  if (event.source !== 'live') return null;
  if (event.providerId === 'openaq')
    return 'OpenAQ station measurements (PM-only CPCB estimate)';
  if (event.providerId === 'open-meteo')
    return event.type === 'aqi'
      ? 'Open-Meteo CAMS model (PM-only CPCB estimate)'
      : 'Open-Meteo weather model (not a station reading)';
  return event.providerId ?? null;
}
export interface Receipt {
  event: Observation;
  duplicate: boolean;
}
export const readingUnits: Record<EventType, ReadingUnit> = {
  rain: 'mm',
  heat: 'C',
  aqi: 'CPCB_AQI',
};
export const units: Record<ReadingUnit, string> = {
  mm: 'mm',
  C: '°C',
  CPCB_AQI: 'CPCB AQI',
};
export const methods: Record<Aggregation, string> = {
  total: 'Accumulated total',
  sustained: 'Consecutive hourly readings',
  average24h: '24-hour average',
};
export const readingHelp: Record<EventType, string> = {
  rain: 'Enter the total rain that fell during the window, not a per-hour rate.',
  heat: 'Use the lowest hourly temperature across the consecutive hours; a single peak does not establish sustained heat.',
  aqi: 'Use the Indian CPCB scale, not a US or European AQI. Choose a consecutive run or a full-day average.',
};
// Example inputs for the simulator only. Policy thresholds and payout multipliers
// live on the server, and none of these sample values is sent as an authorization.
export const exampleValues = {
  rain: { moderate: 80, severe: 140, extreme: 230 },
  heat: { moderate: 42.5, severe: 45, extreme: 48 },
  aqi: { moderate: 410, severe: 455, extreme: 490 },
} as const;
export type Preset = keyof typeof exampleValues.rain | 'custom';
export interface Draft {
  type: EventType;
  city: Profile['city'];
  value: string;
  durationHours: string;
  aggregation: Aggregation;
  endIST: string;
  preset: Preset;
}
export const scenarios = {
  monsoon: {
    label: 'Mumbai monsoon deluge',
    type: 'rain',
    city: 'Mumbai',
    value: '140',
    durationHours: '24',
    aggregation: 'total',
    preset: 'severe',
  },
  heatwave: {
    label: 'Delhi heatwave',
    type: 'heat',
    city: 'Delhi',
    value: '45',
    durationHours: '4',
    aggregation: 'sustained',
    preset: 'severe',
  },
  smog: {
    label: 'Delhi smog episode',
    type: 'aqi',
    city: 'Delhi',
    value: '455',
    durationHours: '4',
    aggregation: 'sustained',
    preset: 'severe',
  },
  below: {
    label: 'Below-threshold event',
    type: 'rain',
    city: 'Mumbai',
    value: '8',
    durationHours: '24',
    aggregation: 'total',
    preset: 'custom',
  },
} as const satisfies Record<string, Omit<Draft, 'endIST'> & { label: string }>;
export type Scenario = keyof typeof scenarios | 'duplicate' | 'custom';
export function makeDraft(key: keyof typeof scenarios): Draft {
  const { type, city, value, durationHours, aggregation, preset } =
    scenarios[key];
  return { type, city, value, durationHours, aggregation, preset, endIST: '' };
}
const validReading = z.strictObject({
  type: z.enum(eventTypes),
  city: z.enum(cities),
  value: z.number().finite(),
  unit: z.enum(['mm', 'C', 'CPCB_AQI']),
  durationHours: z.number().int().positive(),
  timestamp: z.iso.datetime(),
  aggregation: z.enum(['total', 'sustained', 'average24h']),
});
export function buildInput(d: Draft, now = new Date()): SimulationInput {
  if (!d.value.trim() || !d.durationHours.trim())
    throw new Error('Enter the measurement and a whole number of hours.');
  const end = d.endIST ? new Date(`${d.endIST}+05:30`) : now;
  if (!Number.isFinite(end.getTime()) || end.getTime() > now.getTime())
    throw new Error('Use a valid observation end time no later than now.');
  const raw = {
    type: d.type,
    city: d.city,
    value: Number(d.value),
    unit: readingUnits[d.type],
    durationHours: Number(d.durationHours),
    aggregation: d.aggregation,
    timestamp: end.toISOString(),
  };
  const parsed = validReading.safeParse(raw);
  if (!parsed.success)
    throw new Error(
      'Check the measurement and duration. Duration must be a positive whole number of hours.',
    );
  if (
    d.type === 'aqi' &&
    (raw.value < 0 || raw.value > 500 || !Number.isInteger(raw.value))
  )
    throw new Error('Use a whole-number CPCB AQI between 0 and 500.');
  if (d.type === 'rain' && raw.value < 0)
    throw new Error('A rainfall total cannot be negative.');
  if (d.aggregation === 'average24h' && raw.durationHours !== 24)
    throw new Error('A 24-hour average requires exactly 24 hours.');
  return parsed.data;
}
export function readableState(code: string) {
  const words = code.replaceAll(/[-_]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
