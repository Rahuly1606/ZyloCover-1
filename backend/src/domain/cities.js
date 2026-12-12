// One backend geography registry. Legacy schemas consume the exact city strings.
export const CITY_COORDS = Object.freeze({
  Mumbai: Object.freeze({ lat: 19.08, lon: 72.88 }),
  Delhi: Object.freeze({ lat: 28.61, lon: 77.21 }),
  Bengaluru: Object.freeze({ lat: 12.97, lon: 77.59 }),
  Chennai: Object.freeze({ lat: 13.08, lon: 80.27 }),
});
export const CITIES = Object.freeze(Object.keys(CITY_COORDS));
