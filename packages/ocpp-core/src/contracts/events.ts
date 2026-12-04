/**
 * Canonical Domain Events emitted by DSUnit Core.
 * Downstream modules (Payment Webhooks, O&M Fault Ticketing, MQTT/HA Bridge)
 * subscribe to these events without modifying OCPP protocol handlers.
 */

export type DomainEventType =
  | "charger.connected"
  | "charger.disconnected"
  | "charger.status_changed"
  | "charger.faulted"
  | "session.started"
  | "session.meter_updated"
  | "session.stopped";

export interface DomainEventEnvelope<TType extends DomainEventType, TPayload> {
  /** Unique event ID (UUIDv4) for idempotent webhook delivery */
  eventId: string;
  /** Event discriminator */
  type: TType;
  /** ISO-8601 UTC timestamp */
  occurredAt: string;
  /** Tenant / Organization owning the charger */
  organizationId: string;
  /** Logical charger identifier */
  chargePointId: string;
  /** Event-specific structured payload */
  payload: TPayload;
}

export interface ChargerFaultedPayload {
  connectorId: number;
  errorCode: string;
  vendorId?: string;
  vendorErrorCode?: string;
  info?: string;
  /** Optional remediation hint resolved from VendorQuirk error dictionary */
  remediationHint?: string;
}

export interface SessionStartedPayload {
  sessionId: string;
  transactionId: number;
  connectorId: number;
  idTag: string;
  meterStartWh: number;
  triggerSource: SessionTriggerSource;
  externalRefId?: string;
}

export interface SessionMeterUpdatedPayload {
  sessionId: string;
  transactionId: number;
  connectorId: number;
  energyWh: number;
  powerW?: number;
  currentA?: number;
  socPercent?: number;
}

export interface SessionStoppedPayload {
  sessionId: string;
  transactionId: number;
  connectorId: number;
  meterStartWh: number;
  meterStopWh: number;
  totalEnergyWh: number;
  stopReason?: string;
  triggerSource: SessionTriggerSource;
  externalRefId?: string;
}

export type SessionTriggerSource =
  | "rfid"
  | "cpo_ui"
  | "payment_kiosk"
  | "roaming"
  | "api";

export type DSUnitDomainEvent =
  | DomainEventEnvelope<"charger.faulted", ChargerFaultedPayload>
  | DomainEventEnvelope<"session.started", SessionStartedPayload>
  | DomainEventEnvelope<"session.meter_updated", SessionMeterUpdatedPayload>
  | DomainEventEnvelope<"session.stopped", SessionStoppedPayload>;

export type DomainEventHandler<TEvent extends DSUnitDomainEvent = DSUnitDomainEvent> = (
  event: TEvent
) => Promise<void> | void;

export interface EventBus {
  publish(event: DSUnitDomainEvent): Promise<void>;
  subscribe<TType extends DSUnitDomainEvent["type"]>(
    type: TType,
    handler: DomainEventHandler<Extract<DSUnitDomainEvent, { type: TType }>>
  ): () => void;
}
