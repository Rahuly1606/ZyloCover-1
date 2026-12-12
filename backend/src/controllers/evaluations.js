import { ok } from '../utils/api.js';
import { empty, objectId } from '../validation/accounts.js';
import { eventEvaluationQuery, workerEvaluationQuery } from '../validation/evaluations.js';
import { listEventEvaluations, listOwnEvaluations } from '../services/eligibility.js';
import { processEvent } from '../services/events.js';
export const own = async (req, res) => {
  const { data, meta } = await listOwnEvaluations(req.user, workerEvaluationQuery.parse(req.query));
  return ok(req, res, data, 200, meta);
};
export const forEvent = async (req, res) => {
  const { data, meta } = await listEventEvaluations(
    req.user,
    objectId.parse(req.params.id),
    eventEvaluationQuery.parse(req.query),
  );
  return ok(req, res, data, 200, meta);
};
export const processAccepted = async (req, res) => {
  empty.parse(req.query);
  empty.parse(req.body ?? {});
  return ok(req, res, await processEvent(req.user, objectId.parse(req.params.id)));
};
