import { randomUUID } from "node:crypto";
import type { Hono } from "hono";

export type UserRole = "super_admin" | "tenant_admin" | "partner";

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
    if (rawKey === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export class AuthSessionStore {
  private readonly sessions = new Map<string, AuthSession>();

  create(session: Omit<AuthSession, "token" | "createdAt">): AuthSession {
    const created: AuthSession = {
      ...session,
      token: randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.sessions.set(created.token, created);
    return created;
  }

  get(token: string | undefined): AuthSession | null {
    return token ? this.sessions.get(token) ?? null : null;
  }

  getFromCookie(cookieHeader: string | undefined): AuthSession | null {
    return this.get(getCookieValue(cookieHeader, SESSION_COOKIE_NAME));
  }

  delete(token: string | undefined): void {
    if (token) this.sessions.delete(token);
  }
}

export function installPartnerApiGuard(app: Hono, sessions: AuthSessionStore): void {
  app.use("*", async (c, next) => {
    const session = sessions.getFromCookie(c.req.header("cookie"));
    if (
      session?.role === "partner" &&
      c.req.path !== "/api/ops/auth/logout" &&
      c.req.path !== "/api/ops/auth/me" &&
      c.req.path !== "/api/ops/auth/session" &&
      !(
        c.req.path === "/api/partner/work-orders" ||
        c.req.path.startsWith("/api/partner/work-orders/") ||
        c.req.path === "/api/lab/sessions" ||
        c.req.path.startsWith("/api/lab/sessions/")
      )
    ) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    await next();
  });
}
