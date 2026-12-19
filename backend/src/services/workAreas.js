import { CITIES, isWorkArea } from '../domain/cities.js';
import { Policy } from '../models/Policy.js';
import { User } from '../models/User.js';
export async function monitoredAreas() {
  const [workers, policies] = await Promise.all([
    User.distinct('profile.city', { role: 'worker', disabled: false }),
    Policy.distinct('coverageCity', { status: 'ACTIVE', endsAt: { $gt: new Date() } }),
  ]);
  return [...new Set([...CITIES, ...[...policies, ...workers].sort()].filter(isWorkArea))];
}
