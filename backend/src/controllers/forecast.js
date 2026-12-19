import { workArea } from '../domain/cities.js';
import { z } from 'zod';
import { ok } from '../utils/api.js';

const queryInput = z.strictObject({ city: workArea });
export function forecastController(service) {
  return async (req, res) => {
    const { city } = queryInput.parse(req.query);
    return ok(req, res, await service.getForecast(city));
  };
}
