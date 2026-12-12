import { sampleTimes } from './windows.js';

// CPCB/MoEFCC health breakpoints, in µg/m³ for 24-hour particulate averages:
// https://www.pib.gov.in/newsite/PrintRelease.aspx?relid=110654
// The published severe band is open-ended (250+ / 430+). For this PM-only
// prototype we extend the preceding band's concentration width to place 500 at
// 380 (PM2.5) and 510 (PM10), then cap. These are not official 500 breakpoints.
const bands = {
  pm25: [
    [0, 30, 0, 50],
    [31, 60, 51, 100],
    [61, 90, 101, 200],
    [91, 120, 201, 300],
    [121, 250, 301, 400],
    [251, 380, 401, 500],
  ],
  pm10: [
    [0, 50, 0, 50],
    [51, 100, 51, 100],
    [101, 250, 101, 200],
    [251, 350, 201, 300],
    [351, 430, 301, 400],
    [431, 510, 401, 500],
  ],
};

export const validPm = (value) => Number.isFinite(value) && value >= 0;

function subIndex(concentration, pollutant) {
  if (!validPm(concentration)) return null;
  // Match the integer boundaries without mixing ranges. Round the 24-hour
  // average once, not the hourly measurements used to calculate that average.
  const integer = Math.round(concentration);
  const band = bands[pollutant].find(([, high]) => integer <= high);
  if (!band) return 500;
  const [low, high, indexLow, indexHigh] = band;
  return Math.round(indexLow + ((indexHigh - indexLow) * (integer - low)) / (high - low));
}

// Reduced PM-only estimate; unlike official CPCB AQI, one valid PM pollutant
// suffices. Use null when neither pollutant qualifies rather than inventing 0.
export function computeCpcbAqi({ pm25_24h, pm10_24h } = {}) {
  const values = [subIndex(pm25_24h, 'pm25'), subIndex(pm10_24h, 'pm10')].filter((v) => v !== null);
  return values.length ? Math.max(...values) : null;
}

export function meanValidPmHours(readings) {
  const values = readings.filter(validPm);
  if (values.length < 16 || values.length > 24) return null;
  return values.reduce((mean, value, i) => mean + (value - mean) / (i + 1), 0);
}

// CAMS fallback only: the provider's instantaneous PM samples are bucketed
// by their UTC timestamps. Missing samples stay missing (no zero fill).
export function modelAqi(series, window) {
  const times = [...sampleTimes(window)];
  if (times.length !== 24) return null;
  const get = (t, key) => (series instanceof Map ? series.get(t)?.[key] : series?.[key]?.get(t));
  return computeCpcbAqi({
    pm25_24h: meanValidPmHours(times.map((t) => get(t, 'pm2_5'))),
    pm10_24h: meanValidPmHours(times.map((t) => get(t, 'pm10'))),
  });
}
