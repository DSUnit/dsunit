export interface User {
  username: string;
  displayName: string;
  role: "super_admin" | "tenant_admin" | "partner" | "vendor";
  orgId?: string;
}

interface ApiErrorBody {
  error?: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiClient<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: "include",
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null && "error" in body
        ? (body as ApiErrorBody).error
        : undefined;
    throw new ApiError(message || `请求失败 (${response.status})`, response.status);
  }
  return body as T;
}

export function getCurrentUser(): Promise<{ user: User | null }> {
  return apiClient("/api/ops/auth/session");
}

export function signIn(username: string, password: string): Promise<{ user: User }> {
  return apiClient("/api/ops/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export function signOut(): Promise<{ ok: boolean }> {
  return apiClient("/api/ops/auth/logout", { method: "POST" });
}
