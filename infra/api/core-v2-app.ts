import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { ActorContext } from '../../core/operations/types.ts';
import {
  createAuthAndInventoryRouter,
  createSessionSigner,
} from './auth-and-inventory-router.ts';
import { createOperationsRouter } from './operations-router.ts';
import { createLedgerRouter } from './ledger-router.ts';
import { createNightAuditRouter } from './night-audit-router.ts';
import { createUserPreferencesRouter } from './user-preferences-router.ts';
import { createPropertySettingsRouter } from './property-settings-router.ts';
import { createBackupRouter } from './backup-router.ts';
import { createOnboardingRouter } from './onboarding-router.ts';
import { createDashboardRouter } from './dashboard-router.ts';
import { createMorningBriefRouter } from './morning-brief-router.ts';
import { createStaffRouter } from './staff-router.ts';
import { createPoliceRouter } from './police-router.ts';
import { createLogbookRouter } from './logbook-router.ts';
import { createMealRouter } from './meal-router.ts';
import { createGroupRouter } from './group-router.ts';
import { createArRouter } from './ar-router.ts';
import { createPaymentLinksRouter } from './payment-links-router.ts';
import { createComplaintsRouter } from './complaints-router.ts';
import { createImportRouter } from './import-router.ts';
import { createSandboxRouter } from './sandbox-router.ts';
import { createSyncRouter } from './sync-router.ts';
import { createHardwareAndChannelsRouter } from './hardware-and-channels-router.ts';
import { createMiceRouter } from './mice-router.ts';
import { createSpaRouter } from './spa-router.ts';
import { createPosRouter } from './pos-router.ts';
import { createEconomatRouter } from './economat-router.ts';
import { createUsaliRouter } from './usali-router.ts';
import { createYieldRouter } from './yield-router.ts';

export interface CoreV2ApiOptions {
  readonly sessionSecret?: string;
}

export interface HelysApiBundle {
  readonly v2Router: Router;
  readonly apiAliasRouter: Router;
  readonly signer: ReturnType<typeof createSessionSigner>;
}

/**
 * Assemble l'API unifiée Helys Core V2 (Auth, Onboarding multi-hôtels, Dashboard KPI,
 * Inventaire, Front Desk, Housekeeping, Grand-Livre REA, Caisse aveugle, Facturation PDF,
 * Night Audit & Rapports). Aucune route ni dépendance Qodra Flow.
 */
export function createHelysApiBundle(db: DatabaseSync, options?: CoreV2ApiOptions): HelysApiBundle {
  const v2Router = Router();
  const apiAliasRouter = Router();
  const signer = createSessionSigner(options?.sessionSecret);

  const resolveActor = (req: Parameters<typeof signer.extractFromRequest>[0]): ActorContext | null => {
    const payload = signer.extractFromRequest(req);
    if (!payload) return null;
    return { userId: payload.userId, role: payload.role };
  };

  const onboardingRouter = createOnboardingRouter(db, signer);
  const dashboardRouter = createDashboardRouter(db, signer);

  v2Router.use(createAuthAndInventoryRouter(db, signer));
  v2Router.use(createUserPreferencesRouter(db, signer));
  v2Router.use(createPropertySettingsRouter(db, signer));
  v2Router.use(createBackupRouter(db, signer));
  v2Router.use(createSandboxRouter(db, signer));
  v2Router.use(createImportRouter(db, signer));
  v2Router.use(createStaffRouter(db, signer));
  v2Router.use(onboardingRouter);
  v2Router.use(dashboardRouter);
  v2Router.use(createMorningBriefRouter(db, signer));
  v2Router.use(createOperationsRouter(db, { resolveActor }));
  v2Router.use(createComplaintsRouter(db, signer));
  v2Router.use(createLogbookRouter(db, signer));
  v2Router.use(createMealRouter(db, signer));
  v2Router.use(createGroupRouter(db, signer));
  v2Router.use(createArRouter(db, signer));
  v2Router.use(createPaymentLinksRouter(db, signer));
  v2Router.use(createSyncRouter(db, signer));
  v2Router.use(createHardwareAndChannelsRouter(db, signer));
  v2Router.use(createMiceRouter(db, signer));
  v2Router.use(createSpaRouter(db, signer));
  v2Router.use(createPosRouter(db, signer));
  v2Router.use(createEconomatRouter(db, signer));
  v2Router.use(createUsaliRouter(db, signer));
  v2Router.use(createYieldRouter(db, signer));
  v2Router.use(createPoliceRouter(db, signer));
  v2Router.use(createLedgerRouter(db, { resolveActor }));
  v2Router.use(createNightAuditRouter(db, { resolveActor }));

  // Aliases directs /api/onboarding/complete et /api/dashboard/summary partageant le même signer
  apiAliasRouter.use(onboardingRouter);
  apiAliasRouter.use(dashboardRouter);

  return { v2Router, apiAliasRouter, signer };
}

export function createCoreV2ApiRouter(db: DatabaseSync, options?: CoreV2ApiOptions): Router {
  return createHelysApiBundle(db, options).v2Router;
}
