import { api, ApiError, idempotencyKey } from "./api.js";

const STORAGE_KEY = "PLAYPAUSE_OFFLINE_QUEUE_V1";

export type SafeQueuedKind = "ticket_notes" | "team_message" | "cafe_tables";

export interface QueuedOperation {
  id: string;
  kind: SafeQueuedKind;
  endpoint: string;
  method: "POST" | "PATCH" | "PUT";
  body: unknown;
  idempotencyKey: string;
  createdAt: string;
  label: string;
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
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 50)));
  } catch {
    // Storage quota or restricted mode; ignore safely.
  }
}

export function enqueueSafeOperation(
  op: Omit<QueuedOperation, "id" | "idempotencyKey" | "createdAt">,
): QueuedOperation {
  const entry: QueuedOperation = {
    ...op,
    id: idempotencyKey(),
    idempotencyKey: idempotencyKey(),
    createdAt: new Date().toISOString(),
  };
  const current = readOfflineQueue();
  current.push(entry);
  writeOfflineQueue(current);
  return entry;
}

export function isOfflineTransportError(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (error instanceof ApiError)
    return (
      error.status >= 500 ||
      error.status === 0 ||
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
}> {
  const queue = readOfflineQueue();
  if (!queue.length) return { flushed: 0, remaining: 0, droppedConflicts: 0 };
  const remaining: QueuedOperation[] = [];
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
        remaining.push(...queue.slice(i));
        break;
      }
      // Validation or version conflicts drop safely rather than blocking subsequent operations.
      droppedConflicts++;
    }
  }

  writeOfflineQueue(remaining);
  return { flushed, remaining: remaining.length, droppedConflicts };
}
