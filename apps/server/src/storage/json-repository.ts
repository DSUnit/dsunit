import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  ChargerRecord,
  IdTagRecord,
  OcppTraceEntry,
  SessionRecord,
  StorageRepository,
} from "./types.js";

interface PersistedState {
  nextTransactionId: number;
  chargers: ChargerRecord[];
  idTags: IdTagRecord[];
  sessions: SessionRecord[];
  traces: OcppTraceEntry[];
}

const MAX_TRACES_PER_CHARGER = 1000;

/**
 * Lightweight In-Memory + Debounced JSON File Repository (v0.1 Option A).
 * Zero native C++ dependencies; human-readable state file for effortless debugging.
 */
export class JsonFileRepository implements StorageRepository {
  private readonly filePath: string;
  private chargers = new Map<string, ChargerRecord>();
  private idTags = new Map<string, IdTagRecord>();
  private sessions = new Map<number, SessionRecord>();
  private traces: OcppTraceEntry[] = [];
  private txCounter = 1000;
  private flushTimer: NodeJS.Timeout | undefined;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  private chargerKey(orgId: string, cpId: string): string {
    return `${orgId}::${cpId}`;
  }

  private tagKey(orgId: string, tagId: string): string {
    return `${orgId}::${tagId.toUpperCase()}`;
  }

  async init(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, "utf-8");
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      this.txCounter = typeof parsed.nextTransactionId === "number" ? parsed.nextTransactionId : 1000;

      for (const charger of parsed.chargers ?? []) {
        // Reset online state on server boot
        this.chargers.set(this.chargerKey(charger.organizationId, charger.chargePointId), {
          ...charger,
          online: false,
        });
      }
      for (const tag of parsed.idTags ?? []) {
        this.idTags.set(this.tagKey(tag.organizationId, tag.tagId), tag);
      }
      for (const session of parsed.sessions ?? []) {
        this.sessions.set(session.transactionId, session);
      }
      this.traces = Array.isArray(parsed.traces) ? parsed.traces : [];
    } catch {
      // Seed a default demo RFID tag for quick testing
      this.upsertIdTag({
        id: "seed-tag-1",
        organizationId: "default-org",
        tagId: "DEADBEEF01",
        label: "Default Test RFID Card",
        active: true,
        createdAt: new Date().toISOString(),
      });
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
    }
    this.flushTimer = setTimeout(() => {
      void this.flushNow();
    }, 500);
  }

  async flushNow(): Promise<void> {
    const state: PersistedState = {
      nextTransactionId: this.txCounter,
      chargers: Array.from(this.chargers.values()),
      idTags: Array.from(this.idTags.values()),
      sessions: Array.from(this.sessions.values()),
      traces: this.traces.slice(-2000),
    };
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(state, null, 2), "utf-8");
  }

  listChargers(organizationId?: string): ChargerRecord[] {
    const all = Array.from(this.chargers.values());
    if (!organizationId) return all;
    return all.filter((c) => c.organizationId === organizationId);
  }

  getCharger(organizationId: string, chargePointId: string): ChargerRecord | undefined {
    return this.chargers.get(this.chargerKey(organizationId, chargePointId));
  }

  upsertCharger(charger: ChargerRecord): ChargerRecord {
    this.chargers.set(this.chargerKey(charger.organizationId, charger.chargePointId), charger);
    this.scheduleFlush();
    return charger;
  }

  listIdTags(organizationId: string): IdTagRecord[] {
    return Array.from(this.idTags.values()).filter((t) => t.organizationId === organizationId);
  }

  getIdTag(organizationId: string, tagId: string): IdTagRecord | undefined {
    return this.idTags.get(this.tagKey(organizationId, tagId));
  }

  upsertIdTag(tag: IdTagRecord): IdTagRecord {
    const normalized: IdTagRecord = { ...tag, tagId: tag.tagId.toUpperCase() };
    this.idTags.set(this.tagKey(tag.organizationId, normalized.tagId), normalized);
    this.scheduleFlush();
    return normalized;
  }

  deleteIdTag(organizationId: string, tagId: string): boolean {
    const deleted = this.idTags.delete(this.tagKey(organizationId, tagId));
    if (deleted) this.scheduleFlush();
    return deleted;
  }

  listSessions(organizationId?: string): SessionRecord[] {
    const all = Array.from(this.sessions.values()).sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt)
    );
    if (!organizationId) return all;
    return all.filter((s) => s.organizationId === organizationId);
  }

  getSessionByTransactionId(transactionId: number): SessionRecord | undefined {
    return this.sessions.get(transactionId);
  }

  getActiveSession(
    organizationId: string,
    chargePointId: string,
    connectorId: number
  ): SessionRecord | undefined {
    for (const session of this.sessions.values()) {
      if (
        session.organizationId === organizationId &&
        session.chargePointId === chargePointId &&
        session.connectorId === connectorId &&
        !session.stoppedAt
      ) {
        return session;
      }
    }
    return undefined;
  }

  nextTransactionId(): number {
    this.txCounter += 1;
    this.scheduleFlush();
    return this.txCounter;
  }

  upsertSession(session: SessionRecord): SessionRecord {
    this.sessions.set(session.transactionId, session);
    this.scheduleFlush();
    return session;
  }

  appendTrace(entry: OcppTraceEntry): void {
    this.traces.push(entry);
    // Enforce per-charger ring buffer limit
    let countForCharger = 0;
    for (let i = this.traces.length - 1; i >= 0; i -= 1) {
      const item = this.traces[i];
      if (
        item &&
        item.organizationId === entry.organizationId &&
        item.chargePointId === entry.chargePointId
      ) {
        countForCharger += 1;
        if (countForCharger > MAX_TRACES_PER_CHARGER) {
          this.traces.splice(i, 1);
        }
      }
    }
    this.scheduleFlush();
  }

  listTraces(organizationId?: string, chargePointId?: string, limit = 100): OcppTraceEntry[] {
    const filtered = this.traces.filter((t) => {
      if (organizationId && t.organizationId !== organizationId) return false;
      if (chargePointId && t.chargePointId !== chargePointId) return false;
      return true;
    });
    return filtered.slice(-limit).reverse();
  }

  clearTraces(organizationId?: string, chargePointId?: string): void {
    if (!organizationId && !chargePointId) {
      this.traces = [];
    } else {
      this.traces = this.traces.filter((t) => {
        const matchOrg = !organizationId || t.organizationId === organizationId;
        const matchCp = !chargePointId || t.chargePointId === chargePointId;
        return !(matchOrg && matchCp);
      });
    }
    this.scheduleFlush();
  }
}
