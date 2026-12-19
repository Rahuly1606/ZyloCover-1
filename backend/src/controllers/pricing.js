import { z } from 'zod';
import { ok } from '../utils/api.js';
import { empty, objectId } from '../validation/accounts.js';
import { catalogList, planEdit, planWrite, quoteInput } from '../validation/pricing.js';
import * as service from '../services/pricingCatalogue.js';

const id = (req) => objectId.parse(req.params.id);
const noQuery = (req) => empty.parse(req.query);
const respond = async (req, res, result) => {
  const { data, meta } = await result;
  return ok(req, res, data, 200, meta);
};
export const list = (req, res) =>
  respond(req, res, service.listWeeklyPlans(req.user, catalogList.parse(req.query)));
export const adminList = (req, res) =>
  respond(req, res, service.listWeeklyPlans(req.user, catalogList.parse(req.query), true));
export const quote = async (req, res) => {
  noQuery(req);
  return ok(req, res, await service.priceQuote(req.user, quoteInput.parse(req.body)));
};
export const backtest = async (req, res) => {
  noQuery(req);
  return ok(req, res, await service.priceBacktest(req.user, quoteInput.parse(req.body)));
};
export const makePlan = async (req, res) => {
  noQuery(req);
  return ok(req, res, await service.createWeeklyPlan(req.user, planWrite.parse(req.body)), 201);
};
export const edit = async (req, res) => {
  noQuery(req);
  return ok(req, res, await service.changeWeeklyPlan(req.user, id(req), planEdit.parse(req.body)));
};
export const archive = async (req, res) => {
  noQuery(req);
  empty.parse(req.body ?? {});
  return ok(req, res, await service.changeWeeklyPlan(req.user, id(req), null));
};
export const revisions = (req, res) =>
  respond(req, res, service.listWeeklyRevisions(req.user, id(req), catalogList.parse(req.query)));
export const watch = (req, res) =>
  respond(
    req,
    res,
    service.lossRatioWatch(
      req.user,
      catalogList
        .extend({ areaPage: z.coerce.number().int().min(1).max(1000).default(1) })
        .parse(req.query),
    ),
  );
