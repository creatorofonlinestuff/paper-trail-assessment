/** Express middleware enforcing the RBAC hierarchy on the server. */

import type { NextFunction, Response } from 'express';
import type { AuthRequest } from './auth.ts';
import { getRoleAssignment } from '../db/rbacRepositories.ts';
import {
  hasPermission,
  hasRole,
  parseOwnerPolicy,
  resolveActor,
  type AppRole,
  type RbacActor,
  type SubAdminPermission,
} from '../lib/rbac.ts';

export interface RbacRequest extends AuthRequest {
  rbacActor?: RbacActor;
}

/** Fast-fails on a missing uid before touching the database. */
export async function loadRbacActor(req: AuthRequest): Promise<RbacActor | null> {
  if (!req.uid) return null;
  const assignment = await getRoleAssignment(req.uid).catch(() => null);
  return resolveActor({
    uid: req.uid,
    email: req.email,
    assignment,
    policy: parseOwnerPolicy(process.env),
  });
}

export function requireRole(minimum: AppRole) {
  return async (req: RbacRequest, res: Response, next: NextFunction) => {
    try {
      const actor = await loadRbacActor(req);
      if (!actor || !hasRole(actor, minimum)) {
        res.status(403).json({ error: 'Forbidden: insufficient role.' });
        return;
      }
      req.rbacActor = actor;
      next();
    } catch {
      res.status(403).json({ error: 'Forbidden.' });
    }
  };
}

export function requirePermission(permission: SubAdminPermission) {
  return async (req: RbacRequest, res: Response, next: NextFunction) => {
    try {
      const actor = await loadRbacActor(req);
      if (!actor || !hasPermission(actor, permission)) {
        res.status(403).json({ error: `Forbidden: missing permission ${permission}.` });
        return;
      }
      req.rbacActor = actor;
      next();
    } catch {
      res.status(403).json({ error: 'Forbidden.' });
    }
  };
}
