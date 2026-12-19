import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { isSandboxModeEnabled, resetSandboxDatabase } from '../db/sandbox-runtime.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

export function createSandboxRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  router.post(
    '/system/sandbox/reset',
    requireAuth,
    requireRoles('ADMIN'),
    (_req: AuthedRequest, res: Response) => {
      try {
        if (!isSandboxModeEnabled()) {
          res.status(403).json({
            error: 'SANDBOX_NOT_ACTIVE',
            message: 'La reinitialisation Sandbox est strictement interdite hors HELYS_SANDBOX_MODE=true.',
          });
          return;
        }
        const summary = resetSandboxDatabase(db);
        res.json({ ok: true, sandboxMode: true, ...summary });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  return router;
}
