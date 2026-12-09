export const LAB_TEST_ACTIONS = [
  "BootNotification",
  "Heartbeat",
  "Authorize",
  "StartTransaction",
  "MeterValues",
  "SetChargingProfile",
  "Reset",
] as const;

export type LabTestAction = (typeof LAB_TEST_ACTIONS)[number];
export type LabCaseStatus = "NOT_RUN" | "PASSED" | "FAILED";
export type LabSessionStatus = "ACTIVE" | "SUBMITTED";
export type LabReportStatus = "PENDING_AUDIT" | "APPROVED" | "REJECTED";

export interface LabTestCase {
  action: LabTestAction;
  status: LabCaseStatus;
  detail?: string;
  updatedAt?: string;
}

export interface LabMessageSummary {
  direction: "inbound" | "outbound";
  messageType: "CALL" | "CALLRESULT" | "CALLERROR";
  messageId: string;
  action: string;
  sha256: string;
  payloadSummary: string;
  timestamp: string;
}

export interface LabSessionRecord {
  id: string;
  ownerUsername?: string;
  chargePointId: string;
  vendor: string;
  model: string;
  firmwareVersion: string;
  status: LabSessionStatus;
  createdAt: string;
  connectedAt?: string;
  disconnectedAt?: string;
  transactionId?: number;
  cases: LabTestCase[];
  messages: LabMessageSummary[];
}

export interface LabReportSnapshot {
  id: string;
  sessionId: string;
  status: "PENDING_AUDIT";
  vendor: string;
  model: string;
  firmwareVersion: string;
  submittedAt: string;
  passRate: number;
  passedCount: number;
  totalCount: number;
  cases: LabTestCase[];
  messages: LabMessageSummary[];
  integrityHash: string;
}

export interface LabReportAudit {
  id: string;
  reportId: string;
  status: Exclude<LabReportStatus, "PENDING_AUDIT">;
  reviewer: string;
  comment: string;
  createdAt: string;
}

export interface LabReportRecord extends Omit<LabReportSnapshot, "status"> {
  status: LabReportStatus;
  audits: LabReportAudit[];
}

export interface LabRepository {
  init(): Promise<void>;
  createSession(session: LabSessionRecord): Promise<void>;
  getSession(id: string): Promise<LabSessionRecord | undefined>;
  listSessions(): Promise<LabSessionRecord[]>;
  saveSession(session: LabSessionRecord): Promise<void>;
  renameSessionOwner?(oldUsername: string, newUsername: string): Promise<number>;
  createReport(report: LabReportSnapshot): Promise<void>;
  getReport(id: string): Promise<LabReportRecord | undefined>;
  listReports(): Promise<LabReportRecord[]>;
  addReportAudit(audit: LabReportAudit): Promise<boolean>;
  close?(): Promise<void>;
}
