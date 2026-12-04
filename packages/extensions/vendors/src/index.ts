import type { VendorQuirk } from "@dsunit/ocpp-core";
import { acmeWallboxQuirk } from "./example-acme.js";

export const builtinVendorQuirks: VendorQuirk[] = [acmeWallboxQuirk];

export { acmeWallboxQuirk };
