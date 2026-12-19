import { isWorkArea } from '../domain/cities.js';
import mongoose from 'mongoose';
import { DAY_MS, istDayStart } from '../weather/windows.js';

const { Schema } = mongoose;
const validDay = (day) => {
  try {
    istDayStart(day);
    return true;
  } catch {
    return false;
  }
};
const day = { type: String, required: true, validate: validDay };
const count = { type: Number, min: 0, required: true, validate: Number.isSafeInteger };
const numberOrNull = (lo, hi) => ({
  type: Number,
  default: null,
  validate: (x) => x === null || (Number.isFinite(x) && lo <= x && x <= hi),
});
const brief = { _id: false, strict: 'throw' };
const pmAqi = numberOrNull(0, 500);
const record = new Schema(
  {
    day,
    rain: numberOrNull(0, 3000),
    heat: {
      type: [numberOrNull(-60, 65)],
      default: undefined,
      required: true,
      validate: (items) => items.length === 8,
    },
    aqi: {
      ...pmAqi,
      validate: (x) => pmAqi.validate(x) && (x === null || Number.isSafeInteger(x)),
    },
  },
  brief,
);
const validDays = new Schema({ rain: count, heat: count, aqi: count }, brief);
const source = new Schema(
  {
    rain: { type: String, enum: ['open-meteo-archive'], required: true },
    heat: { type: String, enum: ['open-meteo-archive'], required: true },
    aqi: { type: String, enum: ['open-meteo-cams'], required: true },
  },
  brief,
);
const schema = new Schema(
  {
    city: { type: String, validate: isWorkArea, required: true, unique: true },
    calibratedAt: { type: Date, required: true },
    years: { ...count, min: 5, max: 10 },
    from: day,
    to: day,
    source: { type: source, required: true },
    validDays: { type: validDays, required: true },
    records: { type: [record], required: true, validate: (rows) => rows.length <= 3660 },
  },
  { strict: 'throw', versionKey: false },
);
schema.pre('validate', function verifyCoverage() {
  if (!validDay(this.from) || !validDay(this.to)) return;
  const start = istDayStart(this.from),
    end = istDayStart(this.to);
  if (end <= start || this.records.length !== (end - start) / DAY_MS) {
    this.invalidate('records', 'History must have one slot per IST date.');
    return;
  }
  const got = { rain: 0, heat: 0, aqi: 0 };
  for (const [i, row] of this.records.entries()) {
    if (!validDay(row.day) || istDayStart(row.day) !== start + i * DAY_MS) {
      this.invalidate('records', 'History dates must be unique and chronological.');
      return;
    }
    for (const type of ['rain', 'aqi']) if (Number.isFinite(row[type])) got[type]++;
    if (row.heat?.length === 8 && row.heat.every(Number.isFinite)) got.heat++;
  }
  if (Object.entries(got).some(([type, n]) => n !== this.validDays?.[type]))
    this.invalidate('validDays', 'History coverage must match the observed data.');
});
export const PricingHistory =
  mongoose.models.PricingHistory ?? mongoose.model('PricingHistory', schema);
