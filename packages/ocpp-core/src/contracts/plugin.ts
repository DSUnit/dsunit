import type { AuthResolver } from "./auth.js";
import type { EventBus } from "./events.js";
import type { PaymentBridge } from "./payment.js";
import type { PowerArbiter } from "./power.js";
import type { VendorQuirk } from "./vendor.js";

/**
 * Open-Core Plugin Registry Contract.
 * Enables both community extensions (Apache-2.0) and future commercial modules
 * to register cleanly against DSUnit Core without modifying core source code.
 */

export interface PluginContext {
  eventBus: EventBus;
  registerVendorQuirk(quirk: VendorQuirk): void;
  registerAuthResolver(resolver: AuthResolver): void;
  registerPaymentBridge(bridge: PaymentBridge): void;
  getPowerArbiter(): PowerArbiter;
}

export interface DSUnitPlugin {
  name: string;
  version: string;
  register(context: PluginContext): Promise<void> | void;
  shutdown?(): Promise<void> | void;
}
