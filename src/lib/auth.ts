import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type UserRole = 'Store Owner' | 'Super Admin' | 'Cashier';

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  profile: string;
  exp: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
let warnedAboutFallbackSecret = false;

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;

  // Serverless deployments (Vercel) run several isolated instances. A random
  // per-process fallback would invalidate tokens between invocations, so derive
  // a stable fallback from deployment identifiers when SESSION_SECRET is absent.
  const deploymentId = [
    process.env.VERCEL_PROJECT_ID,
    process.env.VERCEL_ENV,
    process.env.VERCEL_URL,
    process.env.VERCEL_DEPLOYMENT_ID,
    process.env.VERCEL_GIT_COMMIT_SHA,
  ]
    .filter((value): value is string => Boolean(value && value.trim()))
    .join('|');

  if (deploymentId) {
    if (!warnedAboutFallbackSecret) {
      warnedAboutFallbackSecret = true;
      console.error(
        '[auth] SESSION_SECRET is missing or shorter than 16 characters. Using a stable deployment-derived fallback; set SESSION_SECRET in Vercel Production for stronger token security.',
      );
    }
    return crypto
      .createHmac('sha256', `shopiq-session-v1:${deploymentId}`)
      .update('shopiq-billing-session-signing-key')
      .digest('hex');
  }

  if (!warnedAboutFallbackSecret) {
    warnedAboutFallbackSecret = true;
    console.warn(
      '[auth] SESSION_SECRET is missing or shorter than 16 characters. Using an ephemeral development secret; configure SESSION_SECRET for persistent sessions.',
    );
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function signSessionToken(user: Omit<SessionUser, 'exp'>, ttlMs = 7 * 24 * 60 * 60 * 1000): string {
  const payload: SessionUser = {
    ...user,
    exp: Date.now() + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${signature}`;
}

export type SessionFailureReason =
  | 'missing'
  | 'malformed'
  | 'invalid_signature'
  | 'expired'
  | 'invalid_payload';

export interface SessionVerification {
  session: SessionUser | null;
  reason?: SessionFailureReason;
}

export function verifySessionTokenDetailed(token: string | undefined | null): SessionVerification {
  if (!token || typeof token !== 'string') return { session: null, reason: 'missing' };
  const parts = token.split('.');
  if (parts.length !== 2) return { session: null, reason: 'malformed' };
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return { session: null, reason: 'malformed' };

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return { session: null, reason: 'invalid_signature' };
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { session: null, reason: 'invalid_signature' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as SessionUser;
    if (!parsed || typeof parsed.id !== 'number' || typeof parsed.email !== 'string') {
      return { session: null, reason: 'invalid_payload' };
    }
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return { session: null, reason: 'expired' };
    }
    return { session: parsed };
  } catch {
    return { session: null, reason: 'invalid_payload' };
  }
}

export function verifySessionToken(token: string | undefined | null): SessionUser | null {
  return verifySessionTokenDetailed(token).session;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const verification = verifySessionTokenDetailed(token);
  if (!verification.session) {
    const reason = verification.reason ?? 'invalid_signature';
    // Log only request metadata and the failure reason. Never log tokens,
    // passwords, request bodies, or customer information.
    console.warn('[auth] rejected protected request', {
      method: req.method,
      path: req.originalUrl?.split('?')[0] ?? req.path,
      reason,
      hasToken: Boolean(token),
      timestamp: new Date().toISOString(),
    });
    res.status(401).json({
      error: 'Authentication required. Please sign in again.',
      code: reason === 'expired' ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED',
    });
    return;
  }
  req.user = verification.session;
  next();
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role !== 'Super Admin') {
    res.status(403).json({ error: 'Super Admin privileges are required for this action.' });
    return;
  }
  next();
}
