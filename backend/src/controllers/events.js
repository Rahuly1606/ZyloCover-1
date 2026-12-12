import { ok } from '../utils/api.js';
import { empty, objectId } from '../validation/accounts.js';
import { adminEventQuery, conditionsQuery } from '../validation/events.js';
import * as events from '../services/events.js';
export async function simulate(req, res) {
  empty.parse(req.query);
  const result = await events.simulateEvent(req.user, req.body);
  return ok(req, res, result, result.duplicate ? 200 : 201);
}
export async function eventList(req, res) {
  const { data, meta } = await events.listEvents(req.user, adminEventQuery.parse(req.query));
  return ok(req, res, data, 200, meta);
}
export async function eventDetail(req, res) {
  empty.parse(req.query);
  return ok(req, res, await events.getEvent(req.user, objectId.parse(req.params.id)));
}
export async function conditions(req, res) {
  const { data, meta } = await events.listConditions(req.user, conditionsQuery.parse(req.query));
  return ok(req, res, data, 200, meta);
}
