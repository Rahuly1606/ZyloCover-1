import { workArea } from '../domain/cities.js';
import { z } from 'zod';
import { ok } from '../utils/api.js';

const queryInput = z.strictObject({ city: workArea, partial: z.literal('1').optional() });
export function forecastController(service) {
  return async (req, res) => {
    const { city, partial } = queryInput.parse(req.query);
    return ok(req, res, await service.getForecast(city, partial === '1'));
  };
}
