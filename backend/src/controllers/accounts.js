import { ok } from '../utils/api.js';
import { publicUser } from '../models/User.js';
import { clearSessionCookie, setSessionCookie } from '../middleware/auth.js';
import * as service from '../services/accounts.js';
import { listAudit } from '../services/audit.js';
import * as input from '../validation/accounts.js';

export function accountControllers(config) {
  return {
    register: async (req, res) => {
      input.empty.parse(req.query);
      const user = await service.register(input.registerInput.parse(req.body));
      setSessionCookie(res, service.issueToken(user, config), config);
      return ok(req, res, publicUser(user), 201);
    },
    login: async (req, res) => {
      input.empty.parse(req.query);
      const user = await service.login(input.loginInput.parse(req.body));
      setSessionCookie(res, service.issueToken(user, config), config);
      return ok(req, res, publicUser(user));
    },
    password: async (req, res) => {
      input.empty.parse(req.query);
      await service.changePassword(req.user, input.passwordChange.parse(req.body));
      clearSessionCookie(res, config);
      return ok(req, res, { signedOut: true });
    },
    logout: async (req, res) => {
      input.empty.parse(req.query);
      input.empty.parse(req.body ?? {});
      await service.revokeSessions(req.user);
      clearSessionCookie(res, config);
      return ok(req, res, { signedOut: true });
    },
    me: (req, res) => {
      input.empty.parse(req.query);
      return ok(req, res, publicUser(req.user));
    },
    profile: async (req, res) => {
      input.empty.parse(req.query);
      const user = await service.updateOwnProfile(req.user, input.profileInput.parse(req.body));
      return ok(req, res, publicUser(user));
    },
    workers: async (req, res) => {
      const { data, meta } = await service.listWorkers(
        req.user,
        input.workerQuery.parse(req.query),
      );
      return ok(req, res, data, 200, meta);
    },
    status: async (req, res) => {
      input.empty.parse(req.query);
      const user = await service.changeWorkerStatus(
        req.user,
        input.objectId.parse(req.params.id),
        input.workerStatusInput.parse(req.body).disabled,
      );
      return ok(req, res, publicUser(user));
    },
    audit: async (req, res) => {
      const { data, meta } = await listAudit(req.user, input.auditQuery.parse(req.query));
      return ok(req, res, data, 200, meta);
    },
  };
}
