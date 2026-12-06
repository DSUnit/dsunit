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
    const path = c.req.path;
    const isAuthEndpoint =
      path === "/api/ops/auth/login" ||
      path === "/api/ops/auth/logout" ||
      path === "/api/ops/auth/me" ||
      path === "/api/ops/auth/session";
    if (session?.role === "partner" && path.startsWith("/api/") && !isAuthEndpoint) {
      if (path === "/api/partner/work-orders" || path.startsWith("/api/partner/work-orders/")) {
        await next();
        return;
      }
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }

    if (session?.role === "vendor" && path.startsWith("/api/") && !isAuthEndpoint) {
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
