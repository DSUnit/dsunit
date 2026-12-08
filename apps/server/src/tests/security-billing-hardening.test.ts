import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AuthSessionStore, getCookieValue } from "../api/auth-session.js";
import {
  applyMeterSample,
  createAccumulator,
  createMeizhouCommercialTariff,
} from "../billing/slice-engine.js";
import { JsonFileRepository } from "../storage/json-repository.js";

describe("security, persistence, and billing precision hardening", () => {
  it("handles malformed cookie encoding safely and expires sessions past TTL", async () => {
    expect(getCookieValue("dsunit_sid=%E0%A4%A", "dsunit_sid")).toBeUndefined();
    expect(getCookieValue("dsunit_sid=abc%20123", "dsunit_sid")).toBe("abc 123");

    const store = new AuthSessionStore(50);
    const created = store.create({
      username: "admin",
      displayName: "Admin",
      role: "super_admin",
    });
    expect(store.get(created.token)?.username).toBe("admin");

    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(store.get(created.token)).toBeNull();
  });

  it("persists and reloads PersistentData tables in JsonFileRepository across restarts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dsunit-json-persist-"));
    const filePath = join(dir, "state.json");
    try {
      const repo1 = new JsonFileRepository(filePath);
      await repo1.init();
      repo1.upsertPersistentData("payment_orders", "DS001", {
        outTradeNo: "DS001",
        status: "REFUNDING",
        refundFen: 1500,
      });
      repo1.upsertPersistentData("refunds", "RF_DS001", {
        outRefundNo: "RF_DS001",
        status: "SUCCESS",
        refundFen: 1500,
      });
      repo1.upsertPersistentData("billing_sessions", "1001", {
        accumulator: { totalEnergyWh: 2500 },
      });
      await repo1.flushNow();

      const repo2 = new JsonFileRepository(filePath);
      await repo2.init();
      expect(repo2.loadPersistentData("payment_orders")).toEqual([
        { key: "DS001", value: { outTradeNo: "DS001", status: "REFUNDING", refundFen: 1500 } },
      ]);
      expect(repo2.loadPersistentData("refunds")).toEqual([
        { key: "RF_DS001", value: { outRefundNo: "RF_DS001", status: "SUCCESS", refundFen: 1500 } },
      ]);

      repo2.deletePersistentData("billing_sessions", "1001");
      await repo2.flushNow();

      const repo3 = new JsonFileRepository(filePath);
      await repo3.init();
      expect(repo3.loadPersistentData("billing_sessions")).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("avoids per-sample rounding drift across many small MeterValues samples", () => {
    const snapshot = createMeizhouCommercialTariff(150);
    snapshot.timezoneOffsetMinutes = 0;
    snapshot.slots = snapshot.slots.map((slot) => ({
      ...slot,
      elecPriceLi: 679,
      svcPriceLi: 150,
    }));

    const accMany = createAccumulator(0, new Date("2026-06-01T10:00:00.000Z"));
    let manyResult = applyMeterSample(accMany, snapshot, 0, new Date("2026-06-01T10:00:00.000Z"));
    for (let i = 1; i <= 100; i += 1) {
      manyResult = applyMeterSample(
        accMany,
        snapshot,
        i * 10, // 10 Wh per tick -> 1000 Wh total
        new Date(Date.parse("2026-06-01T10:00:00.000Z") + i * 1000)
      );
    }

    const accSingle = createAccumulator(0, new Date("2026-06-01T10:00:00.000Z"));
    const singleResult = applyMeterSample(
      accSingle,
      snapshot,
      1000,
      new Date("2026-06-01T10:01:40.000Z")
    );

    expect(manyResult.elecFeeFen).toBe(singleResult.elecFeeFen);
    expect(manyResult.svcFeeFen).toBe(singleResult.svcFeeFen);
    expect(manyResult.totalFen).toBe(singleResult.totalFen);
  });
});
