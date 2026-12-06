import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";

const webDistPath = resolve(
  fileURLToPath(new URL("../../web/dist", import.meta.url))
);

export function hasWebBuild(): boolean {
  return existsSync(resolve(webDistPath, "index.html"));
}

export function readWebIndex(): string {
  return readFileSync(resolve(webDistPath, "index.html"), "utf8");
}

export function mountWebFrontend(app: Hono): void {
  if (!hasWebBuild()) return;

  const staticFiles = serveStatic({ root: relative(process.cwd(), webDistPath) });
  const isReservedPath = (path: string) =>
    path === "/api" ||
    path.startsWith("/api/") ||
    path === "/ocpp" ||
    path.startsWith("/ocpp/") ||
    path === "/ocpp-lab" ||
    path.startsWith("/ocpp-lab/") ||
    path === "/m" ||
    path.startsWith("/m/");

  app.use("*", async (c, next) => {
    const path = c.req.path;
    if (c.req.method !== "GET" || isReservedPath(path)) {
      return next();
    }
    await staticFiles(c, next);
  });

  app.notFound((c) =>
    c.req.method === "GET" && !isReservedPath(c.req.path)
      ? c.html(readWebIndex())
      : c.text("404 Not Found", 404)
  );
}
