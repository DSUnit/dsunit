/**
 * Pluggable Authorization Pipeline.
 * v0.1 ships with Local Whitelist / Free Vending / Tap-to-Add resolvers.
 * Future community or commercial plugins can attach OCPI roaming resolvers here.
 */

export type IdTagStatus =
  | "Accepted"
  | "Blocked"
  | "Expired"
  | "Invalid"
  | "ConcurrentTx";

export interface AuthRequest {
  organizationId: string;
  chargePointId: string;
  idTag: string;
}

export interface AuthResult {
  status: IdTagStatus;
  /** Optional expiry date (ISO-8601) returned in OCPP idTagInfo */
  expiryDate?: string;
  /** Optional parentIdTag for group authorization */
  parentIdTag?: string;
  /** Identifier of the resolver that made the decision */
  resolvedBy: string;
}

export interface AuthResolver {
  id: string;
  /** Lower number runs first */
  priority: number;
  /**
   * Return an AuthResult if this resolver can decide the tag,
   * or null to pass to the next resolver in the chain.
   */
  resolve(request: AuthRequest): Promise<AuthResult | null>;
}
