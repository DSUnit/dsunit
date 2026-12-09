import type { Server as HttpServer } from "node:http";
import { serve } from "@hono/node-server";
import { builtinVendorQuirks } from "@dsunit/ext-vendors";
import { createApiApp } from "./api/routes.js";
import { AuthSessionStore } from "./api/auth-session.js";
import { DefaultPowerArbiter, LocalAuthResolver } from "./engine/auth-power.js";
import { InMemoryEventBus } from "./engine/event-bus.js";
import { OcppGateway } from "./gateway/ocpp-gateway.js";
import { LabOcppGateway } from "./gateway/lab-ocpp-gateway.js";
import { TraceInspector } from "./inspector/trace-stream.js";
import { mountLabRoutes } from "./api/lab-routes.js";
import { JsonFileRepository } from "./storage/json-repository.js";
import { JsonLabRepository } from "./storage/lab-json-repository.js";
import { PostgresLabRepository } from "./storage/lab-postgres-repository.js";
import { PostgresRepository } from "./storage/postgres-repository.js";
import type { LabRepository } from "./storage/lab-types.js";
import type { StorageRepository } from "./storage/types.js";
import { mountCommercialRoutes } from "./billing/commercial-bridge.js";
import { mountWebFrontend } from "./web-frontend.js";

async function main() {
  const port = Number(process.env.PORT ?? 3000);
  const dataFile = process.env.DATA_FILE ?? "./data/dsunit-state.json";
  const maxChargersPerOrg = Number(process.env.MAX_CHARGERS_PER_ORG ?? 2);
  const electricityRate = Number(process.env.ELECTRICITY_RATE ?? 0.28);

  const databaseUrl = process.env.DATABASE_URL?.trim();
  const repo: StorageRepository = databaseUrl
    ? new PostgresRepository(databaseUrl)
    : new JsonFileRepository(dataFile);
  await repo.init();
  const labRepo: LabRepository = databaseUrl
    ? new PostgresLabRepository(databaseUrl)
    : new JsonLabRepository(process.env.LAB_DATA_FILE ?? `${dataFile}.lab.json`);
  await labRepo.init();

  const eventBus = new InMemoryEventBus();
  const inspector = new TraceInspector(repo);
  const powerArbiter = new DefaultPowerArbiter();

  const gateway = new OcppGateway(repo, inspector, eventBus, powerArbiter, {
    maxChargersPerOrg,
    electricityRate,
  });
  const labGateway = new LabOcppGateway(labRepo);

  // Wire default authorization resolver & community vendor quirks
  const localAuthResolver = new LocalAuthResolver(repo);
  gateway.registerAuthResolver(localAuthResolver);
  for (const quirk of builtinVendorQuirks) {
    gateway.registerVendorQuirk(quirk);
  }

  // Example internal event subscribers (demonstrating anti-rewrite EventBus)
  eventBus.subscribe("charger.faulted", (evt) => {
    console.warn(
      `[EventBus] FAULT on ${evt.chargePointId} connector #${evt.payload.connectorId}: ${evt.payload.errorCode}` +
        (evt.payload.remediationHint ? ` | Hint: ${evt.payload.remediationHint}` : "")
    );
  });

  eventBus.subscribe("session.stopped", (evt) => {
    const kwh = (evt.payload.totalEnergyWh / 1000).toFixed(3);
    console.info(
      `[EventBus] Session #${evt.payload.transactionId} stopped on ${evt.chargePointId}: ${kwh} kWh (source=${evt.payload.triggerSource})`
    );
  });

  const authSessions = new AuthSessionStore();
  const app = createApiApp(repo, gateway, inspector, authSessions);
  mountLabRoutes(app, labRepo, labGateway, authSessions);
  mountCommercialRoutes(app, repo, gateway, eventBus, authSessions, localAuthResolver, labRepo);
  mountWebFrontend(app);

  const server = serve({
    fetch: app.fetch,
    port,
  });

  const close = () => {
    server.close(() => {
      void Promise.all([
        repo.flushNow ? repo.flushNow() : Promise.resolve(),
        repo.flushWrites ? repo.flushWrites() : Promise.resolve(),
        repo instanceof PostgresRepository ? repo.close() : Promise.resolve(),
        labRepo.close?.() ?? Promise.resolve(),
      ]).catch((error: unknown) => {
        console.error("Failed to flush/close storage on shutdown:", error);
        process.exitCode = 1;
      });
    });
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);

  (server as HttpServer).on("upgrade", (request, socket, head) => {
    if (request.url?.startsWith("/ocpp-lab/1.6/")) {
      void labGateway.handleUpgrade(request, socket, head).catch((error: unknown) => {
        console.error("[LabOCPP] WebSocket upgrade failed:", error);
        socket.write("HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n");
        socket.destroy();
      });
      return;
    }
    gateway.handleUpgrade(request, socket, head);
  });

  console.info(`DSUnit v0.1 server listening on http://localhost:${port}`);
  console.info(`OCPP 1.6J endpoint: ws://localhost:${port}/ocpp/1.6/{orgId}/{cpId}`);
  console.info(`OCPP Lab endpoint: ws://localhost:${port}/ocpp-lab/1.6/{sessionId}/{cpId}`);
}

main().catch((err) => {
  console.error("Fatal error starting DSUnit server:", err);
  process.exit(1);
});
