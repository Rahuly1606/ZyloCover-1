import { z } from 'zod';
import { Ticket } from '../models/Ticket.js';
import { ok, ApiError } from '../utils/api.js';
import { pagination, objectId, empty } from '../validation/accounts.js';
import { transaction } from '../utils/transaction.js';
import { appendAudit } from '../services/audit.js';

const text = z.string().trim().min(1).max(1000);
export async function list(req, res) {
  const { page, limit } = z.strictObject(pagination).parse(req.query);
  const filter = req.user.role === 'admin' ? {} : { ownerId: req.user._id };
  const [rows, total] = await Promise.all([
    Ticket.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Ticket.countDocuments(filter),
  ]);
  return ok(req, res, rows, 200, { page, limit, total });
}
export async function create(req, res) {
  empty.parse(req.query);
  const data = z
    .strictObject({ category: z.enum(['Payout', 'Weather', 'Policy', 'Account']), question: text })
    .parse(req.body);
  const ticket = await transaction(async (session) => {
    const t = await new Ticket({ ...data, ownerId: req.user._id }).save({ session });
    await appendAudit(
      { actorId: req.user._id, action: 'ticket.created', entityType: 'ticket', entityId: t._id },
      session,
    );
    return t;
  });
  return ok(req, res, ticket, 201);
}
export async function resolve(req, res) {
  empty.parse(req.query);
  const id = objectId.parse(req.params.id);
  const { resolution } = z.strictObject({ resolution: text }).parse(req.body);
  const ticket = await transaction(async (session) => {
    const t = await Ticket.findOneAndUpdate(
      { _id: id, resolution: null },
      { $set: { resolution } },
      { new: true, session },
    );
    if (!t)
      throw new ApiError(
        409,
        'TICKET_CLOSED',
        'Ticket unavailable or already answered. Refresh the list.',
      );
    await appendAudit(
      { actorId: req.user._id, action: 'ticket.resolved', entityType: 'ticket', entityId: id },
      session,
    );
    return t;
  });
  return ok(req, res, ticket);
}
