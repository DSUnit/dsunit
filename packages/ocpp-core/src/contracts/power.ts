/**
 * Priority-based Power Arbitration Contract.
 * Resolves competing current/power limits (Manual UI slider, Site Load Balancing,
 * Solar Surplus EMS / Home Assistant, Grid Safety) before issuing SetChargingProfile.
 */

export type PowerLimitSource =
  | "grid_safety"        // Highest priority: breaker / transformer protection
  | "site_ems"           // Commercial dynamic load balancing
  | "home_automation"    // Home Assistant / solar surplus / dynamic tariff
  | "manual_ui";         // User current slider in Lite CPO / PWA

export interface PowerLimitRequest {
  chargePointId: string;
  connectorId: number;
  source: PowerLimitSource;
  /** Priority weight (higher wins or minimum safe limit is enforced by arbiter policy) */
  priority: number;
  /** Target limit in Amperes (AC) or Watts (DC) */
  limitValue: number;
  unit: "A" | "W";
  /** Optional expiration timestamp (ISO-8601) for temporary overrides */
  validUntil?: string;
}

export interface EffectivePowerLimit {
  chargePointId: string;
  connectorId: number;
  limitValue: number;
  unit: "A" | "W";
  winningSource: PowerLimitSource;
}

export interface PowerArbiter {
  submitLimit(request: PowerLimitRequest): Promise<EffectivePowerLimit>;
  clearLimit(chargePointId: string, connectorId: number, source: PowerLimitSource): Promise<void>;
}
