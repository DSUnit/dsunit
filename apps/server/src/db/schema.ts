import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

/** 1. 运营商 / 托管场站租户表（多租户隔离根表） */
export const organizations = pgTable("organizations", {
  id: text("id").primaryKey(), // 如 "org-meizhou-01"
  slug: text("slug").notNull().unique(), // 用于 OCPP 接入路径 /ocpp/1.6/{slug}/{cpId}
  name: text("name").notNull(), // 如 "梅州东山优能-试点1号场"
  settlementMode: text("settlement_mode", {
    enum: ["b2b_min_guarantee", "b2c_self_operated", "saas_wechat_partner"],
  })
    .notNull()
    .default("b2b_min_guarantee"),
  // B2B 保底参数（整型分/厘）：默认单桩 5000 分(50元)保底，超出按 150 厘(0.15元/度)
  minFeePerChargerFen: integer("min_fee_per_charger_fen").notNull().default(5000),
  b2bUnitRateLi: integer("b2b_unit_rate_li").notNull().default(150),
  wechatSubMchid: text("wechat_sub_mchid"), // 未来外部独立运营商服务商子商户号
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** 2. 48 时段动态计费模板表 */
export interface TariffSlotRule {
  slot: number; // 0..47（每 30 分钟一格，0 = 00:00-00:30）
  period: "valley" | "flat" | "peak" | "super_peak";
  elecPriceLi: number; // 基础电费（厘/度，1元 = 1000厘）
  svcPriceLi: number; // 充电服务费（厘/度）
}

export interface TariffSnapshot {
  tariffId: string;
  version: number;
  name: string;
  timezoneOffsetMinutes: number; // 默认 480 (UTC+8)
  slots: TariffSlotRule[]; // 长度 48
  timeStepSec: number; // 按时长计费步长（如 600 秒 = 10分钟，0 表示不启用）
  timeStepPriceLi: number; // 每步长单价（厘）
  idleGraceSec: number; // 充满后占位豁免秒数（如 1800 = 30分钟）
  idlePricePerMinLi: number; // 占位单价（厘/分钟）
  idleCapFen: number; // 单次占位封顶（分，如 2000 = 20元）
  idleFreeStartHour: number; // 夜间免占位起始小时（如 22）
  idleFreeEndHour: number; // 夜间免占位结束小时（如 8）
  flatFeeFen: number; // 单次固定启动费（分）
}

export const tariffs = pgTable(
  "tariffs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id),
    name: text("name").notNull(),
    version: integer("version").notNull().default(1),
    configJson: jsonb("config_json").$type<TariffSnapshot>().notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("idx_tariffs_org").on(t.organizationId)]
);

/** 3. 零成本 RFID / NFC 白名单表（三态自动索引） */
export const rfidTags = pgTable(
  "rfid_tags",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id),
    label: text("label").notNull(), // 如 "张三-手机空白卡"
    tagRaw: text("tag_raw").notNull(), // 原始录入值或首次刷桩锁定的真实值
    tagHexBe: text("tag_hex_be"), // 大端十六进制变体
    tagHexLe: text("tag_hex_le"), // 小端反转十六进制变体
    lockedFormat: boolean("locked_format").notNull().default(false), // 首次刷桩命中后锁定
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_rfid_org_raw").on(t.organizationId, t.tagRaw),
    index("idx_rfid_org_hex_be").on(t.organizationId, t.tagHexBe),
    index("idx_rfid_org_hex_le").on(t.organizationId, t.tagHexLe),
  ]
);

/** 4. 微信服务号 JSAPI 预付订单主表（9 状态机） */
export const paymentOrders = pgTable(
  "payment_orders",
  {
    outTradeNo: text("out_trade_no").primaryKey(), // 商户唯一单号，写入 OCPP externalRefId
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id),
    chargePointId: text("charge_point_id").notNull(),
    connectorId: integer("connector_id").notNull(),
    openid: text("openid").notNull(),
    wxTransactionId: text("wx_transaction_id"),
    ocppTransactionId: integer("ocpp_transaction_id"),
    status: text("status", {
      enum: [
        "PENDING_PAY",
        "CLOSED",
        "PAID",
        "STARTING",
        "START_FAILED",
        "CHARGING",
        "STOPPING",
        "STALE_SESSION",
        "SETTLING",
        "REFUNDING",
        "REFUND_FAILED",
        "COMPLETED",
      ],
    })
      .notNull()
      .default("PENDING_PAY"),
    // 全整型分（1元 = 100分），价费分离
    prepaidFen: integer("prepaid_fen").notNull(),
    elecFeeFen: integer("elec_fee_fen").notNull().default(0),
    svcFeeFen: integer("svc_fee_fen").notNull().default(0),
    idleFeeFen: integer("idle_fee_fen").notNull().default(0),
    actualFen: integer("actual_fen").notNull().default(0),
    refundFen: integer("refund_fen").notNull().default(0),
    writeOffFen: integer("write_off_fen").notNull().default(0), // 断网超支核销额
    totalEnergyWh: integer("total_energy_wh").notNull().default(0),
    tariffSnapshotJson: jsonb("tariff_snapshot_json").$type<TariffSnapshot>().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    startedAt: timestamp("started_at"),
    stoppedAt: timestamp("stopped_at"),
  },
  (t) => [
    index("idx_orders_org_status").on(t.organizationId, t.status),
    index("idx_orders_cp_conn").on(t.chargePointId, t.connectorId, t.status),
  ]
);

/** 5. 退款流水表（唯一键幂等 + 指数退避重试） */
export const refundRecords = pgTable(
  "refund_records",
  {
    outRefundNo: text("out_refund_no").primaryKey(), // 固定规则: RF_${outTradeNo}
    outTradeNo: text("out_trade_no")
      .notNull()
      .references(() => paymentOrders.outTradeNo),
    wxRefundId: text("wx_refund_id"),
    refundFen: integer("refund_fen").notNull(),
    reason: text("reason", {
      enum: ["START_FAILED", "SETTLEMENT_CHANGE", "STALE_FORCE_CLOSE"],
    }).notNull(),
    status: text("status", { enum: ["PENDING", "SUCCESS", "FAILED"] })
      .notNull()
      .default("PENDING"),
    retryCount: integer("retry_count").notNull().default(0),
    nextRetryAt: timestamp("next_retry_at"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("idx_refund_retry").on(t.status, t.nextRetryAt)]
);

/** Service installation and maintenance work orders. */
export const workOrders = pgTable(
  "work_orders",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    chargePointId: text("charge_point_id").notNull(),
    type: text("type", { enum: ["install", "repair"] }).notNull(),
    status: text("status", {
      enum: ["PENDING", "ASSIGNED", "IN_PROGRESS", "PENDING_REVIEW", "COMPLETED"],
    })
      .notNull()
      .default("PENDING"),
    title: text("title").notNull(),
    description: text("description").notNull(),
    assigneePartner: text("assignee_partner"),
    evidenceNotes: text("evidence_notes"),
    evidencePhotos: text("evidence_photos").array().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_work_orders_org_status").on(t.organizationId, t.status),
    index("idx_work_orders_partner_status").on(t.assigneePartner, t.status),
  ]
);