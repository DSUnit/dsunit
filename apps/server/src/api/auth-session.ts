import { randomUUID } from "node:crypto";
import type { Hono } from "hono";

export type UserRole = "super_admin" | "tenant_admin" | "partner" | "vendor";

export interface AuthSession {
  token: string;
  username: string;
  displayName: string;
  role: UserRole;
  orgId?: string;
  createdAt: string;
}

export const SESSION_COOKIE_NAME = "dsunit_sid";

export function getCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export class AuthSessionStore {
  private readonly sessions = new Map<string, AuthSession>();
  private readonly ttlMs: number;
  private validator?: (session: AuthSession) => boolean;

  constructor(ttlMs = DEFAULT_SESSION_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  setValidator(validator: (session: AuthSession) => boolean): void {
    this.validator = validator;
  }

  create(session: Omit<AuthSession, "token" | "createdAt">): AuthSession {
    this.pruneExpired();
    const created: AuthSession = {
      ...session,
      token: randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.sessions.set(created.token, created);
    return created;
  }

  get(token: string | undefined): AuthSession | null {
    if (!token) return null;
    const session = this.sessions.get(token);
    if (!session) return null;
    const ageMs = Date.now() - Date.parse(session.createdAt);
    if (!Number.isFinite(ageMs) || ageMs > this.ttlMs) {
      this.sessions.delete(token);
      return null;
    }
    if (this.validator && !this.validator(session)) {
      this.sessions.delete(token);
      return null;
    }
    return session;
  }

  getFromCookie(cookieHeader: string | undefined): AuthSession | null {
    return this.get(getCookieValue(cookieHeader, SESSION_COOKIE_NAME));
  }

  delete(token: string | undefined): void {
    if (token) this.sessions.delete(token);
  }

  revokeByUsername(username: string): number {
    let removed = 0;
    for (const [token, session] of this.sessions.entries()) {
      if (session.username === username) {
        this.sessions.delete(token);
        removed += 1;
      }
    }
    return removed;
  }

  revokeByOrgId(orgId: string, role?: UserRole): number {
    let removed = 0;
    for (const [token, session] of this.sessions.entries()) {
      if (session.orgId === orgId && (!role || session.role === role)) {
        this.sessions.delete(token);
        removed += 1;
      }
    }
    return removed;
  }

  pruneExpired(): void {
    const now = Date.now();
    for (const [token, session] of this.sessions.entries()) {
      const ageMs = now - Date.parse(session.createdAt);
      if (!Number.isFinite(ageMs) || ageMs > this.ttlMs) {
        this.sessions.delete(token);
      }
    }
  }
}

export function installPartnerApiGuard(app: Hono, sessions: AuthSessionStore): void {
  app.use("*", async (c, next) => {
    const path = c.req.path;
    if (!path.startsWith("/api/")) {
      await next();
      return;
    }

    const session = sessions.getFromCookie(c.req.header("cookie"));
    const isAuthEndpoint =
      path === "/api/ops/auth/login" ||
      path === "/api/ops/auth/logout" ||
      path === "/api/ops/auth/me" ||
      path === "/api/ops/auth/session";
    const isPublicEndpoint =
      path === "/api/health" ||
      isAuthEndpoint ||
      path.startsWith("/api/mobile/") ||
      path === "/api/ops/pay/prepay" ||
      path === "/api/ops/pay/stop";

    if (!session && !isPublicEndpoint) {
      return c.json({ ok: false, error: "Unauthorized" }, 401);
    }

    if (session?.role === "partner" && !isAuthEndpoint) {
      if (path === "/api/partner/work-orders" || path.startsWith("/api/partner/work-orders/")) {
        await next();
        return;
      }
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }

    if (session?.role === "vendor" && !isAuthEndpoint) {
      if (path === "/api/lab/sessions" || path.startsWith("/api/lab/sessions/")) {
        await next();
        return;
      }
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }

    if (
      session &&
      session.role !== "vendor" &&
      (path === "/api/lab/sessions" || path.startsWith("/api/lab/sessions/"))
    ) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    await next();
  });
}
