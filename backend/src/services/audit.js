import { Audit } from '../models/Audit.js';
import { ApiError } from '../utils/api.js';

// Only server-authored action names and explicitly chosen, non-secret metadata belong here.
export async function appendAudit(
  { actorId = null, action, entityType, entityId, details = {} },
  session,
) {
  const entry = new Audit({ actorId, action, entityType, entityId: String(entityId), details });
  return entry.save(session ? { session } : {});
}
export async function listAudit(actor, { page, limit, sort, ...filters }) {
  if (actor?.role !== 'admin' || actor.disabled)
    throw new ApiError(403, 'FORBIDDEN', 'Administrator access required.');
  const direction = sort === 'oldest' ? 1 : -1;
  const [items, total] = await Promise.all([
    Audit.find(filters)
      .sort({ createdAt: direction, _id: direction })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Audit.countDocuments(filters),
  ]);
  return {
    data: items.map(({ _id, ...item }) => ({ id: String(_id), ...item })),
    meta: { page, limit, total },
  };
}
