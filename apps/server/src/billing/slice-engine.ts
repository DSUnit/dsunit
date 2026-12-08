import type { TariffSnapshot, TariffSlotRule } from "../db/schema.js";

/** 生成梅州工商业（单一制不满1kV）48 时段默认模板 */
export function createMeizhouCommercialTariff(
  svcPriceLi = 150, // 默认 0.15 元/度（单位 B2B）; B2C 可传 250 或 300
  name = "梅州工商业分时标准模板"
): TariffSnapshot {
  const slots: TariffSlotRule[] = [];
  for (let slot = 0; slot < 48; slot += 1) {
    const hour = Math.floor(slot / 2);
    let period: TariffSlotRule["period"] = "flat";
    let elecPriceLi = 679; // 平段 0.679 元/度

    if (hour >= 0 && hour < 8) {
      period = "valley";
      elecPriceLi = 317; // 低谷 0.317 元/度
    } else if ((hour >= 10 && hour < 12) || (hour >= 14 && hour < 19)) {
      period = "peak";
      elecPriceLi = 1088; // 高峰 1.088 元/度
    }

    slots.push({ slot, period, elecPriceLi, svcPriceLi });
  }

  return {
    tariffId: "tariff-meizhou-default",
    version: 1,
    name,
    timezoneOffsetMinutes: 480, // UTC+8
    slots,
    timeStepSec: 0,
    timeStepPriceLi: 0,
    idleGraceSec: 1800, // 充满后 30 分钟豁免
    idlePricePerMinLi: 0, // 默认先不收占位费，按场地按需开启
    idleCapFen: 2000, // 占位封顶 20 元
    idleFreeStartHour: 22,
    idleFreeEndHour: 8,
    flatFeeFen: 0,
  };
}

/** 计算给定时间戳对应的本地 48 时段索引 (0..47) */
export function getSlotIndex(date: Date, timezoneOffsetMinutes = 480): number {
  const localMs = date.getTime() + timezoneOffsetMinutes * 60_000;
  const localDate = new Date(localMs);
  const hour = localDate.getUTCHours();
  const minute = localDate.getUTCMinutes();
  return hour * 2 + (minute >= 30 ? 1 : 0);
}

export interface BillingSliceAccumulator {
  totalEnergyWh: number;
  elecCostLi: number;
  svcCostLi: number;
  elecCostWhLi?: number;
  svcCostWhLi?: number;
  chargingDurationSec: number;
  idleDurationSec: number;
  lastMeterWh: number;
  lastSampledAt: Date;
  slicesBySlot: Record<number, { deltaWh: number; elecLi: number; svcLi: number }>;
}

export interface CostBreakdownFen {
  elecFeeFen: number;
  svcFeeFen: number;
  timeFeeFen: number;
  idleFeeFen: number;
  flatFeeFen: number;
  totalFen: number;
}

export function createAccumulator(meterStartWh: number, startedAt: Date): BillingSliceAccumulator {
  return {
    totalEnergyWh: 0,
    elecCostLi: 0,
    svcCostLi: 0,
    elecCostWhLi: 0,
    svcCostWhLi: 0,
    chargingDurationSec: 0,
    idleDurationSec: 0,
    lastMeterWh: meterStartWh,
    lastSampledAt: startedAt,
    slicesBySlot: {},
  };
}

/** 每次收到 MeterValues 时调用：按当前半小时槽精确切片累加 */
export function applyMeterSample(
  acc: BillingSliceAccumulator,
  snapshot: TariffSnapshot,
  currentMeterWh: number,
  sampledAt: Date,
  isIdle = false
): CostBreakdownFen {
  const deltaWh = Math.max(0, currentMeterWh - acc.lastMeterWh);
  const deltaSec = Math.max(
    0,
    Math.round((sampledAt.getTime() - acc.lastSampledAt.getTime()) / 1000)
  );

  const slotIdx = getSlotIndex(sampledAt, snapshot.timezoneOffsetMinutes);
  const rule = snapshot.slots[slotIdx] ?? snapshot.slots[0]!;

  // 内部按精确 wh * priceLi 累计，避免每次采样四舍五入产生累计误差
  const sliceElecWhLi = deltaWh * rule.elecPriceLi;
  const sliceSvcWhLi = deltaWh * rule.svcPriceLi;
  const prevElecWhLi = acc.elecCostWhLi ?? acc.elecCostLi * 1000;
  const prevSvcWhLi = acc.svcCostWhLi ?? acc.svcCostLi * 1000;

  acc.totalEnergyWh += deltaWh;
  acc.elecCostWhLi = prevElecWhLi + sliceElecWhLi;
  acc.svcCostWhLi = prevSvcWhLi + sliceSvcWhLi;
  acc.elecCostLi = Math.round(acc.elecCostWhLi / 1000);
  acc.svcCostLi = Math.round(acc.svcCostWhLi / 1000);

  if (isIdle) {
    acc.idleDurationSec += deltaSec;
  } else {
    acc.chargingDurationSec += deltaSec;
  }

  const prev = acc.slicesBySlot[slotIdx] ?? { deltaWh: 0, elecLi: 0, svcLi: 0 };
  const slotDeltaWh = prev.deltaWh + deltaWh;
  acc.slicesBySlot[slotIdx] = {
    deltaWh: slotDeltaWh,
    elecLi: Math.round((slotDeltaWh * rule.elecPriceLi) / 1000),
    svcLi: Math.round((slotDeltaWh * rule.svcPriceLi) / 1000),
  };

  acc.lastMeterWh = Math.max(acc.lastMeterWh, currentMeterWh);
  acc.lastSampledAt = sampledAt;

  return summarizeCostFen(acc, snapshot);
}

/** 汇总当前订单各分项费用（转换为整型分） */
export function summarizeCostFen(
  acc: BillingSliceAccumulator,
  snapshot: TariffSnapshot
): CostBreakdownFen {
  const elecFeeFen =
    acc.elecCostWhLi !== undefined
      ? Math.round(acc.elecCostWhLi / 10_000)
      : Math.round(acc.elecCostLi / 10);
  const svcFeeFen =
    acc.svcCostWhLi !== undefined
      ? Math.round(acc.svcCostWhLi / 10_000)
      : Math.round(acc.svcCostLi / 10);

  let timeFeeFen = 0;
  if (snapshot.timeStepSec > 0 && snapshot.timeStepPriceLi > 0 && acc.chargingDurationSec > 0) {
    const steps = Math.ceil(acc.chargingDurationSec / snapshot.timeStepSec);
    timeFeeFen = Math.round((steps * snapshot.timeStepPriceLi) / 10);
  }

  let idleFeeFen = 0;
  if (snapshot.idlePricePerMinLi > 0 && acc.idleDurationSec > snapshot.idleGraceSec) {
    const billableMins = Math.ceil((acc.idleDurationSec - snapshot.idleGraceSec) / 60);
    const rawIdleFen = Math.round((billableMins * snapshot.idlePricePerMinLi) / 10);
    idleFeeFen = snapshot.idleCapFen > 0 ? Math.min(rawIdleFen, snapshot.idleCapFen) : rawIdleFen;
  }

  const flatFeeFen = snapshot.flatFeeFen;
  const totalFen = elecFeeFen + svcFeeFen + timeFeeFen + idleFeeFen + flatFeeFen;

  return { elecFeeFen, svcFeeFen, timeFeeFen, idleFeeFen, flatFeeFen, totalFen };
}

/** 预付费 3 元安全垫检测：返回 true 表示应立刻下发 RemoteStopTransaction */
export function shouldTriggerLowBalanceStop(
  prepaidFen: number,
  currentTotalFen: number,
  safetyBufferFen = 300 // 默认 3.00 元
): boolean {
  return prepaidFen - currentTotalFen <= safetyBufferFen;
}

/** 结单退差计算（防断网超支产生负数退款） */
export function calculateSettlementRefund(prepaidFen: number, actualFen: number) {
  if (actualFen <= prepaidFen) {
    return { refundFen: prepaidFen - actualFen, writeOffFen: 0 };
  }
  return { refundFen: 0, writeOffFen: actualFen - prepaidFen };
}

/** B2B 全场打包月度保底结算（如 10 桩保底 500 元，超 3333.3 度按 0.15 元/度） */
export function calculateMonthlySiteSettlement(params: {
  chargerCount: number;
  totalEnergyWh: number;
  minFeePerChargerFen?: number; // 默认 5000 (50元)
  unitRateLi?: number; // 默认 150 (0.15元/度)
}) {
  const minFeePerCharger = params.minFeePerChargerFen ?? 5000;
  const unitRateLi = params.unitRateLi ?? 150;

  const siteMinGuaranteeFen = params.chargerCount * minFeePerCharger;
  const actualByEnergyFen = Math.round(((params.totalEnergyWh / 1000) * unitRateLi) / 10);
  const payableFen = Math.max(siteMinGuaranteeFen, actualByEnergyFen);
  const thresholdKwh = Number(((siteMinGuaranteeFen * 10) / unitRateLi).toFixed(2));

  return {
    chargerCount: params.chargerCount,
    totalKwh: Number((params.totalEnergyWh / 1000).toFixed(3)),
    siteMinGuaranteeFen,
    actualByEnergyFen,
    payableFen,
    triggeredMinimum: actualByEnergyFen < siteMinGuaranteeFen,
    thresholdKwh,
  };
}

/** RFID 手动录入十进制卡号自动生成三态变体（原文 + 大端 Hex + 小端反转 Hex） */
export function generateRfidVariants(rawInput: string) {
  const clean = rawInput.trim().toUpperCase();
  if (!/^\d+$/.test(clean)) {
    return { tagRaw: clean, tagHexBe: clean, tagHexLe: clean };
  }
  const num = BigInt(clean);
  let hexBe = num.toString(16).toUpperCase();
  if (hexBe.length % 2 !== 0) hexBe = `0${hexBe}`;
  hexBe = hexBe.padStart(8, "0");

  // 按字节反转得到小端 Hex
  const bytes = hexBe.match(/.{2}/g) ?? [];
  const hexLe = bytes.reverse().join("");
  return { tagRaw: clean, tagHexBe: hexBe, tagHexLe: hexLe };
}