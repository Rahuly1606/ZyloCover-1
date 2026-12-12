import { ok } from '../utils/api.js';
import { empty, objectId } from '../validation/accounts.js';
import * as v from '../validation/ledger.js';
import * as ledger from '../services/ledger.js';

const paged = (schema, get) => async (req, res) => {
  const { data, meta } = await get(req.user, schema.parse(req.query));
  return ok(req, res, data, 200, meta);
};
export const ownPayouts = paged(v.ownPayoutQuery, ledger.listOwnPayouts);
export const adminPayouts = paged(v.adminPayoutQuery, ledger.listAdminPayouts);
export const ownTransactions = paged(v.transactionQuery, ledger.listOwnTransactions);
export const ownNotifications = paged(v.notificationQuery, ledger.listOwnNotifications);
const action = (run) => async (req, res) => {
  // Commands accept an identifier, not a replacement amount, ownership or state.
  empty.parse(req.query);
  empty.parse(req.body ?? {});
  return ok(req, res, await run(req.user, objectId.parse(req.params.id)));
};
export const markRead = action(ledger.markNotificationRead);
export const retry = action(ledger.retryFailedPayout);
