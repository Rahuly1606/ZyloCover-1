import india from './india.json' with { type: 'json' };
import { z } from 'zod';
// Keep existing pilot coordinates and policy keys stable.
const pilot = {
  Mumbai: Object.freeze({ lat: 19.08, lon: 72.88 }),
  Delhi: Object.freeze({ lat: 28.61, lon: 77.21 }),
  Bengaluru: Object.freeze({ lat: 12.97, lon: 77.59 }),
  Chennai: Object.freeze({ lat: 13.08, lon: 80.27 }),
};
export const CITIES = Object.freeze(Object.keys(pilot));
export const CITY_COORDS = Object.freeze({
  ...Object.fromEntries(india.map(([name, , lat, lon]) => [name, Object.freeze({ lat, lon })])),
  ...pilot,
});
export const isWorkArea = (value) => typeof value === 'string' && Object.hasOwn(CITY_COORDS, value);
export const workArea = z.string().refine(isWorkArea, 'Choose a listed Indian work area.');
const directory = india.map(([name, state, , , alias, native]) => ({
  name,
  state,
  alias,
  search: [name, alias, state, ...native].map((v) => v.toLowerCase().normalize()),
}));
export function searchAreas(term, page = 1) {
  const query = term.toLowerCase().trim().normalize();
  const rank = ({ search: [name, alias] }) =>
    name === query || alias === query
      ? 0
      : name.startsWith(query) || alias.startsWith(query)
        ? 1
        : 2;
  const matches = directory
    .filter((row) => row.search.some((s) => s.includes(query)))
    .sort((a, b) => rank(a) - rank(b));
  return {
    total: directory.length,
    count: matches.length,
    areas: matches
      .slice((page - 1) * 40, page * 40)
      .map(({ name, state, alias }) => ({ name, state, alias })),
  };
}
