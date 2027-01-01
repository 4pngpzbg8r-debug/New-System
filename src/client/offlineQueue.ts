import { api, ApiError, idempotencyKey } from "./api.js";

const STORAGE_KEY = "PLAYPAUSE_OFFLINE_QUEUE_V1";
const SYNC_CHANNEL_NAME = "playpause-sync-v1";

export type SafeQueuedKind = "ticket_notes" | "team_message" | "cafe_tables" | "cafe_table_status";

export interface QueuedOperation {
  id: string;
  kind: SafeQueuedKind;
  endpoint: string;
  method: "POST" | "PATCH" | "PUT";
  body: unknown;
  idempotencyKey: string;
  createdAt: string;
  label: string;
  attempts?: number;
}

export interface SyncSignal {
  source: string;
  reason: string;
  at: number;
}

type QueueListener = (count: number) => void;
const queueListeners = new Set<QueueListener>();
let flushInFlight: Promise<{
  flushed: number;
  remaining: number;
  droppedConflicts: number;
  droppedLabels: string[];
}> | null = null;
let sharedBroadcastChannel: BroadcastChannel | null = null;
let remoteSyncBroadcaster: ((signal: SyncSignal) => void) | null = null;
const tabId =
  globalThis.crypto?.randomUUID?.() || `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function registerRemoteSyncBroadcaster(
  broadcaster: ((signal: SyncSignal) => void) | null,
): void {
  remoteSyncBroadcaster = broadcaster;
}

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!sharedBroadcastChannel) {
    try {
      sharedBroadcastChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return sharedBroadcastChannel;
}

/** Notify other open tabs and connected devices immediately after a server mutation succeeds. */
export function broadcastSyncSignal(reason = "mutation") {
  const msg: SyncSignal = { source: tabId, reason, at: Date.now() };
  const ch = getBroadcastChannel();
  if (ch) {
    try {
      ch.postMessage(msg);
    } catch {
      /* ignore closed channel errors */
    }
  }
  if (remoteSyncBroadcaster) {
    try {
      remoteSyncBroadcaster(msg);
    } catch {
      /* ignore detached realtime broadcast errors */
    }
  }
}

/** Listen for instant same-device cross-tab sync signals emitted by other tabs. */
export function subscribeSyncSignals(listener: (signal: SyncSignal) => void): () => void {
  const ch = getBroadcastChannel();
  if (!ch) return () => {};
  const handler = (event: MessageEvent<SyncSignal>) => {
    const payload = event?.data;
    if (!payload || payload.source === tabId) return;
    listener(payload);
  };
  ch.addEventListener("message", handler);
  return () => ch.removeEventListener("message", handler);
}

function emitQueueCount(items: QueuedOperation[]) {
  const count = items.length;
  for (const listener of queueListeners) {
    try {
      listener(count);
    } catch {
      /* ignore listener errors */
    }
  }
}

export function subscribeOfflineQueue(listener: QueueListener): () => void {
  queueListeners.add(listener);
  try {
    listener(readOfflineQueue().length);
  } catch {
    /* ignore initial callback errors */
  }
  return () => {
    queueListeners.delete(listener);
  };
}

export function readOfflineQueue(): QueuedOperation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: QueuedOperation[]) {
  const trimmed = items.slice(-50);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Storage quota or restricted mode; ignore safely.
    }
  }
  emitQueueCount(trimmed);
}

export function enqueueSafeOperation(
  op: Omit<QueuedOperation, "id" | "idempotencyKey" | "createdAt">,
): QueuedOperation {
  const entry: QueuedOperation = {
    ...op,
    id: idempotencyKey(),
    idempotencyKey: idempotencyKey(),
    createdAt: new Date().toISOString(),
    attempts: 0,
  };
  const current = readOfflineQueue();
  // Coalesce repeated status/layout updates for the exact same endpoint so only the newest state replays.
  if (op.kind === "cafe_table_status" || op.kind === "cafe_tables") {
    const filtered = current.filter((item) => !(item.kind === op.kind && item.endpoint === op.endpoint));
    filtered.push(entry);
    writeOfflineQueue(filtered);
  } else {
    current.push(entry);
    writeOfflineQueue(current);
  }
  return entry;
}

export function isOfflineTransportError(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (error instanceof ApiError)
    return (
      error.status >= 500 ||
      error.status === 0 ||
      error.status === 408 ||
      error.status === 429 ||
      error.code === "database_unavailable" ||
      error.code === "upstream_unavailable"
    );
  if (error instanceof TypeError) return true;
  return false;
}

export async function flushOfflineQueue(): Promise<{
  flushed: number;
  remaining: number;
  droppedConflicts: number;
  droppedLabels: string[];
}> {
  if (flushInFlight) return flushInFlight;

  flushInFlight = (async () => {
    const queue = readOfflineQueue();
    if (!queue.length) return { flushed: 0, remaining: 0, droppedConflicts: 0, droppedLabels: [] };
    const remaining: QueuedOperation[] = [];
    const droppedLabels: string[] = [];
    let flushed = 0;
    let droppedConflicts = 0;

    for (let i = 0; i < queue.length; i++) {
      const op = queue[i]!;
      try {
        await api(op.endpoint, {
          method: op.method,
          headers: { "Idempotency-Key": op.idempotencyKey },
          body: JSON.stringify(op.body),
        });
        flushed++;
      } catch (error) {
        if (isOfflineTransportError(error)) {
          remaining.push(
            { ...op, attempts: (op.attempts ?? 0) + 1 },
            ...queue.slice(i + 1),
          );
          break;
        }
        // Auth expired (401) should keep the entry queued until session recovers.
        if (error instanceof ApiError && error.status === 401) {
          remaining.push(...queue.slice(i));
          break;
        }
        // Validation or version conflicts drop safely rather than blocking subsequent operations.
        droppedConflicts++;
        if (op.label) droppedLabels.push(op.label);
      }
    }

    writeOfflineQueue(remaining);
    if (flushed > 0) broadcastSyncSignal("offline_queue_flushed");
    return { flushed, remaining: remaining.length, droppedConflicts, droppedLabels };
  })().finally(() => {
    flushInFlight = null;
  });

  return flushInFlight;
}
