import { randomUUID } from "node:crypto";
import type { OcppTraceEntry, StorageRepository, ValidationIssue } from "../storage/types.js";

export type TraceSubscriber = (entry: OcppTraceEntry) => void;

export class TraceInspector {
  private subscribers = new Set<TraceSubscriber>();

  constructor(private readonly repo: StorageRepository) {}

  record(params: {
    organizationId: string;
    chargePointId: string;
    direction: "inbound" | "outbound";
    messageType: "CALL" | "CALLRESULT" | "CALLERROR";
    messageId: string;
    action: string;
    payload: unknown;
    validationIssues?: ValidationIssue[];
    quirkApplied?: string;
  }): OcppTraceEntry {
    const entry: OcppTraceEntry = {
      id: randomUUID(),
      organizationId: params.organizationId,
      chargePointId: params.chargePointId,
      direction: params.direction,
      messageType: params.messageType,
      messageId: params.messageId,
      action: params.action,
      payload: params.payload,
      validationIssues: params.validationIssues ?? [],
      quirkApplied: params.quirkApplied,
      timestamp: new Date().toISOString(),
    };

    this.repo.appendTrace(entry);

    for (const sub of this.subscribers) {
      try {
        sub(entry);
      } catch {
        // Ignore disconnected subscriber errors
      }
    }

    return entry;
  }

  subscribe(fn: TraceSubscriber): () => void {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  }
}
