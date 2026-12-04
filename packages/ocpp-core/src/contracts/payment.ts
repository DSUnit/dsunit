import type { SessionMeterUpdatedPayload, SessionStoppedPayload } from "./events.js";

/**
 * Contract for Standalone Payment Kiosks & PSP Integrations (packages/extensions/payments/).
 * DSUnit controls the physical charger and provides objective metering;
 * the PaymentBridge owns pre-authorization, capture, receipts, and financial compliance.
 */

export interface ExternalStartRequest {
  organizationId: string;
  chargePointId: string;
  connectorId: number;
  /** Idempotency / pre-authorization reference from the payment provider or Kiosk */
  externalRefId: string;
  /** Virtual or tokenized idTag sent in RemoteStartTransaction */
  idTag: string;
  /** Optional energy or power cap requested by the payment session */
  maxEnergyWh?: number;
}

export interface ExternalStopRequest {
  organizationId: string;
  chargePointId: string;
  externalRefId: string;
  reason?: "user_requested" | "preauth_limit_reached" | "payment_cancelled";
}

export interface PaymentSessionControl {
  startSession(request: ExternalStartRequest): Promise<{ accepted: boolean; reason?: string }>;
  stopSession(request: ExternalStopRequest): Promise<{ accepted: boolean; reason?: string }>;
}

export interface PaymentBridge {
  /** Unique provider ID, e.g. "mock-kiosk" or "payter-cloud" */
  id: string;
  displayName: string;

  /** Initialize the bridge with DSUnit's session control handle */
  initialize(control: PaymentSessionControl): Promise<void>;

  /** Receive periodic metering updates for pre-auth limit enforcement */
  onMeterUpdate?(event: SessionMeterUpdatedPayload): Promise<void>;

  /** Receive final verified meter readings to capture funds and issue receipt */
  onSessionStopped(event: SessionStoppedPayload): Promise<void>;
}
