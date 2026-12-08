import type {
  AuthRequest,
  AuthResolver,
  AuthResult,
  EffectivePowerLimit,
  PowerArbiter,
  PowerLimitRequest,
  PowerLimitSource,
} from "@dsunit/ocpp-core";
import type { StorageRepository } from "../storage/types.js";

/**
 * Local Authorization Resolver supporting:
 * - free: Free Vending mode (accepts any idTag)
 * - tap_to_add: Automatically registers the presented RFID tag and accepts it
 * - whitelist: Accepts only active, non-expired tags in StorageRepository,
 *   enforcing balance and single-session lock for prepaid cards
 */
export class LocalAuthResolver implements AuthResolver {
  public readonly id = "local-auth-resolver";
  public readonly priority = 100;

  constructor(
    private readonly repo: StorageRepository,
    private getSafetyBufferFen: (orgId: string) => number = () => 300
  ) {}

  setSafetyBufferResolver(resolver: (orgId: string) => number): void {
    this.getSafetyBufferFen = resolver;
  }

  async resolve(request: AuthRequest): Promise<AuthResult | null> {
    const charger = this.repo.getCharger(request.organizationId, request.chargePointId);
    const mode = charger?.authMode ?? "whitelist";

    if (mode === "free") {
      return { status: "Accepted", resolvedBy: `${this.id}:free` };
    }

    const existing = this.repo.getIdTag(request.organizationId, request.idTag);

    if (mode === "tap_to_add") {
      if (!existing) {
        this.repo.upsertIdTag({
          id: `tap-${Date.now()}`,
          organizationId: request.organizationId,
          tagId: request.idTag,
          label: `Tap-to-Add (${request.chargePointId})`,
          active: true,
          billingMode: "postpaid",
          balanceFen: 0,
          activeTxId: null,
          createdAt: new Date().toISOString(),
        });
      }
      return { status: "Accepted", resolvedBy: `${this.id}:tap_to_add` };
    }

    if (!existing) {
      return { status: "Invalid", resolvedBy: `${this.id}:whitelist` };
    }
    if (!existing.active) {
      return { status: "Blocked", resolvedBy: `${this.id}:whitelist` };
    }
    if (existing.expiresAt && Date.parse(existing.expiresAt) < Date.now()) {
      return {
        status: "Expired",
        expiryDate: existing.expiresAt,
        resolvedBy: `${this.id}:whitelist`,
      };
    }

    // 储值/定额扣费模式卡：校验并发占用与最低可用余额（安全垫 3.00 元）
    if (existing.billingMode === "prepaid") {
      if (existing.activeTxId !== null && existing.activeTxId !== undefined) {
        return { status: "ConcurrentTx", resolvedBy: `${this.id}:prepaid_concurrent` };
      }
      const balanceFen = existing.balanceFen ?? 0;
      const safetyBufferFen = Math.max(0, this.getSafetyBufferFen(request.organizationId));
      if (balanceFen <= safetyBufferFen) {
        return { status: "Blocked", resolvedBy: `${this.id}:prepaid_insufficient_balance` };
      }
    }

    return {
      status: "Accepted",
      expiryDate: existing.expiresAt,
      resolvedBy: `${this.id}:whitelist`,
    };
  }
}

export class DefaultPowerArbiter implements PowerArbiter {
  private activeLimits = new Map<string, Map<PowerLimitSource, PowerLimitRequest>>();

  private key(chargePointId: string, connectorId: number): string {
    return `${chargePointId}::${connectorId}`;
  }

  async submitLimit(request: PowerLimitRequest): Promise<EffectivePowerLimit> {
    const k = this.key(request.chargePointId, request.connectorId);
    let sourceMap = this.activeLimits.get(k);
    if (!sourceMap) {
      sourceMap = new Map();
      this.activeLimits.set(k, sourceMap);
    }
    sourceMap.set(request.source, request);

    let winner = request;
    for (const candidate of sourceMap.values()) {
      if (candidate.validUntil && Date.parse(candidate.validUntil) < Date.now()) {
        sourceMap.delete(candidate.source);
        continue;
      }
      if (candidate.limitValue < winner.limitValue) {
        winner = candidate;
      }
    }

    return {
      chargePointId: request.chargePointId,
      connectorId: request.connectorId,
      limitValue: winner.limitValue,
      unit: winner.unit,
      winningSource: winner.source,
    };
  }

  async clearLimit(
    chargePointId: string,
    connectorId: number,
    source: PowerLimitSource
  ): Promise<void> {
    const k = this.key(chargePointId, connectorId);
    this.activeLimits.get(k)?.delete(source);
  }
}