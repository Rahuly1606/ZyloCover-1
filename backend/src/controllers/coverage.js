import { z } from 'zod';
import { ok } from '../utils/api.js';
import { empty, objectId, pagination } from '../validation/accounts.js';
import * as v from '../validation/coverage.js';
import * as plans from '../services/plans.js';
import * as policies from '../services/policies.js';
const id = (req) => objectId.parse(req.params.id);
const list = async (req, res, result) => {
  const { data, meta } = await result;
  return ok(req, res, data, 200, meta);
};
const noQuery = (req) => empty.parse(req.query);
const blank = (req) => {
  noQuery(req);
  empty.parse(req.body ?? {});
};
export const listPlans = (admin) => (req, res) =>
  list(
    req,
    res,
    plans.listPlans(req.user, (admin ? v.adminPlanList : v.planList).parse(req.query), admin),
  );
export const getPlan = (admin) => async (req, res) => {
  noQuery(req);
  return ok(req, res, await plans.getPlan(req.user, id(req), admin));
};
export const estimate = async (req, res) => {
  blank(req);
  return ok(req, res, await plans.estimate(req.user, id(req)));
};
export const createPlan = async (req, res) => {
  noQuery(req);
  return ok(req, res, await plans.createPlan(req.user, v.planWrite.parse(req.body)), 201);
};
export const editPlan = async (req, res) => {
  noQuery(req);
  return ok(req, res, await plans.changePlan(req.user, id(req), v.planEdit.parse(req.body)));
};
export const archivePlan = async (req, res) => {
  blank(req);
  return ok(req, res, await plans.changePlan(req.user, id(req), null));
};
export const revisions = (req, res) =>
  list(
    req,
    res,
    plans.listRevisions(req.user, id(req), z.strictObject(pagination).parse(req.query)),
  );
export const draft = async (req, res) => {
  noQuery(req);
  return ok(
    req,
    res,
    await policies.draftPolicy(req.user, v.policyDraft.parse(req.body).planId),
    201,
  );
};
import { overview, operations } from '../services/overview.js';
export const dashboard = async (req, res) => {
  noQuery(req);
  res.set('Cache-Control', 'private, no-store');
  return ok(req, res, await overview(req.user));
};
export const monitoring = async (req, res) => {
  noQuery(req);
  res.set('Cache-Control', 'private, no-store');
  return ok(req, res, await operations());
};
export const listPolicies = (req, res) =>
  list(req, res, policies.listPolicies(req.user, v.policyList.parse(req.query)));
export const getPolicy = async (req, res) => {
  noQuery(req);
  return ok(req, res, await policies.getPolicy(req.user, id(req)));
};
export const activate = async (req, res) => {
  blank(req);
  return ok(req, res, await policies.activatePolicy(req.user, id(req)));
};
export const cancel = async (req, res) => {
  blank(req);
  return ok(req, res, await policies.cancelPolicy(req.user, id(req)));
};
