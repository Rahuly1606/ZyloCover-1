import { z } from 'zod';
import { CITIES } from '../domain/cities.js';
import { ok } from '../utils/api.js';

const queryInput = z.strictObject({ city: z.enum(CITIES) });
export function forecastController(service) {
  return async (req, res) => {
    const { city } = queryInput.parse(req.query);
    return ok(req, res, await service.getForecast(city));
  };
}
