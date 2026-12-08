import type { SessionTriggerSource } from "@dsunit/ocpp-core";

export type AuthMode = "whitelist" | "free" | "tap_to_add";
export type CardBillingMode = "postpaid" | "prepaid";
export type RfidLedgerType = "TOPUP" | "CONSUME" | "REFUND" | "ADJUSTMENT";

export interface ChaosConfig {
  delayMs: number;
  forceReject: boolean;
  dropNextMessage: boolean;
}

export interface ConnectorState {
  connectorId: number;
  status: string;
  errorCode: string;
  info?: string;
  vendorErrorCode?: string;
  updatedAt: string;
}

export interface ChargerRecord {
  id: string;
  organizationId: string;
  chargePointId: string;
  name: string;
  vendor?: string;
  model?: string;
  firmwareVersion?: string;
  authMode: AuthMode;
  online: boolean;
  lastHeartbeatAt?: string;
  connectedAt?: string;
  connectors: Record<number, ConnectorState>;
  chaosConfig: ChaosConfig;
}

export interface IdTagRecord {
  id: string;
  organizationId: string;
  tagId: string;
  label: string;
  active: boolean;
  expiresAt?: string;
  createdAt: string;
  billingMode?: CardBillingMode;
  balanceFen?: number;
  activeTxId?: number | null;
}

export interface RfidLedgerEntry {
  id: string;
  organizationId: string;
  tagId: string;
  type: RfidLedgerType;
  deltaFen: number;
  balanceAfterFen: number;
  refTxId?: number;
  operator: string;
  remark: string;
  createdAt: string;
}

export interface SessionRecord {
  id: string;
  organizationId: string;
  chargePointId: string;
  transactionId: number;
  connectorId: number;
  idTag: string;
  triggerSource: SessionTriggerSource;
  externalRefId?: string;
  meterStartWh: number;
  meterStopWh?: number;
  lastMeterWh: number;
  currentPowerW?: number;
  startedAt: string;
  stoppedAt?: string;
  stopReason?: string;
  stopReasonLabel?: string;
  estimatedCost?: number;
}

export interface ValidationIssue {
  field: string;
  severity: "error" | "warning";
  message: string;
  remediation: string;
}

export interface OcppTraceEntry {
  id: string;
  organizationId: string;
  chargePointId: string;
  direction: "inbound" | "outbound";
  messageType: "CALL" | "CALLRESULT" | "CALLERROR";
  messageId: string;
  action: string;
  payload: unknown;
  validationIssues: ValidationIssue[];
  quirkApplied?: string;
  timestamp: string;
}

export type WorkOrderType = "install" | "repair";
export type WorkOrderStatus =
  | "PENDING"
  | "ASSIGNED"
  | "IN_PROGRESS"
  | "PENDING_REVIEW"
  | "COMPLETED";

export interface WorkOrderRecord {
  id: string;
  organizationId: string;
  chargePointId: string;
  chargePointIds?: string[];
  generalFault?: boolean;
  type: WorkOrderType;
  status: WorkOrderStatus;
  title: string;
  description: string;
  assigneePartner?: string;
  partnerName?: string;
  dispatchedAt?: string;
  evidenceNotes?: string;
  evidencePhotos: string[];
  createdAt: string;
  updatedAt: string;
}

export type PersistentDataTable =
  | "payment_orders"
  | "refunds"
  | "commercial_configs"
  | "ops_accounts"
  | "billing_sessions";

export interface PersistentDataRecord {
  key: string;
  value: unknown;
}

export interface StorageRepository {
  init(): Promise<void>;
  flushNow?(): Promise<void>;
  flushWrites?(): Promise<void>;
  getLastWriteError?(): Error | null;
  upsertOrganization?(organization: { id: string; name: string }): void;
  loadPersistentData?(table: PersistentDataTable): PersistentDataRecord[];
  upsertPersistentData?(table: PersistentDataTable, key: string, value: unknown): void;
  deletePersistentData?(table: PersistentDataTable, key: string): void;
  listChargers(organizationId?: string): ChargerRecord[];
  getCharger(organizationId: string, chargePointId: string): ChargerRecord | undefined;
  upsertCharger(charger: ChargerRecord): ChargerRecord;

  listIdTags(organizationId: string): IdTagRecord[];
  getIdTag(organizationId: string, tagId: string): IdTagRecord | undefined;
  upsertIdTag(tag: IdTagRecord): IdTagRecord;
  deleteIdTag(organizationId: string, tagId: string): boolean;

  appendRfidLedger(entry: RfidLedgerEntry): RfidLedgerEntry;
  listRfidLedger(organizationId: string, tagId?: string, limit?: number): RfidLedgerEntry[];

  listSessions(organizationId?: string): SessionRecord[];
  getSessionByTransactionId(transactionId: number): SessionRecord | undefined;
  getActiveSession(
    organizationId: string,
    chargePointId: string,
    connectorId: number
  ): SessionRecord | undefined;
  nextTransactionId(): number;
  upsertSession(session: SessionRecord): SessionRecord;

  listWorkOrders(organizationId?: string): WorkOrderRecord[];
  getWorkOrder(id: string): WorkOrderRecord | undefined;
  upsertWorkOrder(workOrder: WorkOrderRecord): WorkOrderRecord;

  appendTrace(entry: OcppTraceEntry): void;
  listTraces(organizationId?: string, chargePointId?: string, limit?: number): OcppTraceEntry[];
  clearTraces(organizationId?: string, chargePointId?: string): void;
}