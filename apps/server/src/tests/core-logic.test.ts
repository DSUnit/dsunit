import { describe, expect, it } from "vitest";
import {
  applyMeterSample,
  calculateMonthlySiteSettlement,
  createAccumulator,
  createMeizhouCommercialTariff,
  generateRfidVariants,
  shouldTriggerLowBalanceStop,
} from "../billing/slice-engine.js";
import { LocalAuthResolver } from "../engine/auth-power.js";
import type {
  ChargerRecord,
  IdTagRecord,
  StorageRepository,
} from "../storage/types.js";

describe("slice-engine", () => {
  it("uses the correct tariff for each half-hour slot", () => {
    const snapshot = createMeizhouCommercialTariff(100);
    snapshot.timezoneOffsetMinutes = 0;
    snapshot.slots = snapshot.slots.map((slot) => {
      if (slot.slot === 0) return { ...slot, elecPriceLi: 1000 };
      if (slot.slot === 1) return { ...slot, elecPriceLi: 2000 };
      return slot;
    });

    expect(snapshot.slots).toHaveLength(48);

    const accumulator = createAccumulator(0, new Date("2026-01-01T00:00:00.000Z"));
    applyMeterSample(
      accumulator,
      snapshot,
      1000,
      new Date("2026-01-01T00:29:00.000Z")
    );
    applyMeterSample(
      accumulator,
      snapshot,
      2000,
      new Date("2026-01-01T00:30:00.000Z")
    );

    expect(accumulator.slicesBySlot[0]).toEqual({
      deltaWh: 1000,
      elecLi: 1000,
      svcLi: 100,
    });
    expect(accumulator.slicesBySlot[1]).toEqual({
      deltaWh: 1000,
      elecLi: 2000,
      svcLi: 100,
    });
    expect(accumulator.elecCostLi).toBe(3000);
    expect(accumulator.svcCostLi).toBe(200);
  });

  it("triggers the low-balance stop at and below the three-yuan buffer", () => {
    expect(shouldTriggerLowBalanceStop(1000, 700)).toBe(true);
    expect(shouldTriggerLowBalanceStop(1000, 699)).toBe(false);
  });

  it("applies the 50-yuan monthly minimum up to the 334-kWh threshold", () => {
    const belowThreshold = calculateMonthlySiteSettlement({
      chargerCount: 1,
      totalEnergyWh: 333_000,
    });
    expect(belowThreshold).toMatchObject({
      siteMinGuaranteeFen: 5000,
      actualByEnergyFen: 4995,
      payableFen: 5000,
      triggeredMinimum: true,
      thresholdKwh: 333.33,
    });

    const aboveThreshold = calculateMonthlySiteSettlement({
      chargerCount: 1,
      totalEnergyWh: 334_000,
    });
    expect(aboveThreshold).toMatchObject({
      siteMinGuaranteeFen: 5000,
      actualByEnergyFen: 5010,
      payableFen: 5010,
      triggeredMinimum: false,
    });
  });

  it("multiplies the monthly minimum by the number of chargers", () => {
    expect(
      calculateMonthlySiteSettlement({ chargerCount: 2, totalEnergyWh: 0 }).payableFen
    ).toBe(10_000);
  });

  it("generates raw, big-endian, and little-endian RFID variants", () => {
    expect(generateRfidVariants("12345678")).toEqual({
      tagRaw: "12345678",
      tagHexBe: "00BC614E",
      tagHexLe: "4E61BC00",
    });
  });
});

describe("LocalAuthResolver", () => {
  const organizationId = "org-test";
  const chargePointId = "cp-test";

  function createRepository(
    tag?: IdTagRecord,
    authMode: ChargerRecord["authMode"] = "whitelist"
  ): StorageRepository {
    const charger: ChargerRecord = {
      id: chargePointId,
      organizationId,
      chargePointId,
      name: "Test charger",
      authMode,
      online: true,
      connectors: {},
      chaosConfig: {
        delayMs: 0,
        forceReject: false,
        dropNextMessage: false,
      },
    };
    const tags = tag ? [tag] : [];
    const workOrders: import("../storage/types.js").WorkOrderRecord[] = [];

    return {
      init: async () => {},
      listChargers: (orgId) =>
        orgId && orgId !== organizationId ? [] : [charger],
      getCharger: (orgId, cpId) =>
        orgId === organizationId && cpId === chargePointId ? charger : undefined,
      upsertCharger: (record) => record,
      listIdTags: (orgId) => tags.filter((record) => record.organizationId === orgId),
      getIdTag: (orgId, tagId) =>
        tags.find(
          (record) => record.organizationId === orgId && record.tagId === tagId
        ),
      upsertIdTag: (record) => {
        const index = tags.findIndex(
          (current) =>
            current.organizationId === record.organizationId &&
            current.tagId === record.tagId
        );
        if (index >= 0) tags[index] = record;
        else tags.push(record);
        return record;
      },
      deleteIdTag: (orgId, tagId) => {
        const index = tags.findIndex(
          (record) => record.organizationId === orgId && record.tagId === tagId
        );
        if (index < 0) return false;
        tags.splice(index, 1);
        return true;
      },
      appendRfidLedger: (entry) => entry,
      listRfidLedger: () => [],
      listSessions: () => [],
      getSessionByTransactionId: () => undefined,
      getActiveSession: () => undefined,
      nextTransactionId: () => 1,
      upsertSession: (session) => session,
      listWorkOrders: (orgId) =>
        orgId ? workOrders.filter((workOrder) => workOrder.organizationId === orgId) : workOrders,
      getWorkOrder: (id) => workOrders.find((workOrder) => workOrder.id === id),
      upsertWorkOrder: (workOrder) => {
        const index = workOrders.findIndex((current) => current.id === workOrder.id);
        if (index >= 0) workOrders[index] = workOrder;
        else workOrders.push(workOrder);
        return workOrder;
      },
      appendTrace: () => {},
      listTraces: () => [],
      clearTraces: () => {},
    };
  }

  function createTag(overrides: Partial<IdTagRecord> = {}): IdTagRecord {
    return {
      id: "tag-record",
      organizationId,
      tagId: "tag-1",
      label: "Test tag",
      active: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      ...overrides,
    };
  }

  function request(idTag = "tag-1") {
    return { organizationId, chargePointId, idTag };
  }

  it("returns Invalid for an unregistered tag", async () => {
    const resolver = new LocalAuthResolver(createRepository());

    await expect(resolver.resolve(request())).resolves.toMatchObject({
      status: "Invalid",
    });
  });

  it("accepts a postpaid tag without enforcing a stored balance", async () => {
    const resolver = new LocalAuthResolver(
      createRepository(createTag({ billingMode: "postpaid", balanceFen: 0 }))
    );

    await expect(resolver.resolve(request())).resolves.toMatchObject({
      status: "Accepted",
    });
  });

  it("blocks a prepaid tag at the three-yuan safety buffer", async () => {
    const resolver = new LocalAuthResolver(
      createRepository(createTag({ billingMode: "prepaid", balanceFen: 300 }))
    );

    await expect(resolver.resolve(request())).resolves.toMatchObject({
      status: "Blocked",
      resolvedBy: "local-auth-resolver:prepaid_insufficient_balance",
    });
  });

  it("returns ConcurrentTx for a prepaid tag with an active transaction", async () => {
    const resolver = new LocalAuthResolver(
      createRepository(
        createTag({
          billingMode: "prepaid",
          balanceFen: 1000,
          activeTxId: 42,
        })
      )
    );

    await expect(resolver.resolve(request())).resolves.toMatchObject({
      status: "ConcurrentTx",
      resolvedBy: "local-auth-resolver:prepaid_concurrent",
    });
  });
});
