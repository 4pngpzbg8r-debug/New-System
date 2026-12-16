/**
 * Kids Area Overtime Audio Alarm Manager
 * - Generates a gentle, pleasant dual-tone acoustic chime using Web Audio API (zero external audio files).
 * - Respects browser autoplay rules by unlocking AudioContext on the first user gesture.
 * - Persists mute/enable preference in localStorage safely (SSR-safe).
 * - Guarantees STRICT once-per-ticket expiration triggering across re-renders, page refreshes,
 *   and realtime sync updates via both an in-memory Set and sessionStorage persistence.
 */

const MUTE_STORAGE_KEY = "PLAYPAUSE_KIDS_ALARM_MUTED";
const FIRED_STORAGE_KEY = "PLAYPAUSE_KIDS_ALARM_FIRED_IDS";

let sharedAudioCtx: AudioContext | null = null;
let unlocked = false;
const memoryFiredIds = new Set<string>();

function readFiredFromStorage(): Set<string> {
  const merged = new Set<string>(memoryFiredIds);
  try {
    if (typeof window === "undefined") return merged;
    const raw = window.sessionStorage.getItem(FIRED_STORAGE_KEY);
    if (!raw) return merged;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const id of parsed) {
        if (typeof id === "string") merged.add(id);
      }
    }
  } catch {
    /* storage unavailable */
  }
  return merged;
}

function persistFiredIds(ids: Set<string>): void {
  try {
    if (typeof window === "undefined") return;
    // Keep the most recent 250 ticket IDs to avoid unbounded growth
    const list = [...ids].slice(-250);
    window.sessionStorage.setItem(FIRED_STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}

export function isKidsAlarmMuted(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function setKidsAlarmMuted(muted: boolean): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(MUTE_STORAGE_KEY, String(muted));
  } catch {
    /* storage unavailable */
  }
}

export function unlockKidsAlarmAudio(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return false;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtor();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume().catch(() => {});
    }
    unlocked = true;
    return true;
  } catch {
    return false;
  }
}

/**
 * Plays a gentle two-note warm bell chime (E5 -> A5) suitable for a cashier desk.
 * Never jarring or looping.
 */
export function playGentleOvertimeChime(): boolean {
  if (isKidsAlarmMuted()) return false;
  try {
    if (typeof window === "undefined") return false;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return false;
    const ctx = sharedAudioCtx || new AudioCtor();
    sharedAudioCtx = ctx;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const notes = [
      { freq: 659.25, start: 0, dur: 0.24, peak: 0.085 }, // E5
      { freq: 880.0, start: 0.21, dur: 0.36, peak: 0.075 }, // A5
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(note.peak, now + note.start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.dur + 0.02);
    }
    unlocked = true;
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks if a ticket has already triggered the overtime alarm in this session.
 */
export function hasFiredOvertimeAlarm(ticketId: string): boolean {
  if (!ticketId) return true;
  const fired = readFiredFromStorage();
  return fired.has(ticketId);
}

/**
 * Marks a ticket ID as already alarmed without playing sound (e.g., if a ticket was already
 * expired when the page first loaded, or if extended back to active and reset).
 */
export function markOvertimeAlarmFired(ticketId: string): void {
  if (!ticketId) return;
  const fired = readFiredFromStorage();
  fired.add(ticketId);
  memoryFiredIds.add(ticketId);
  persistFiredIds(fired);
}

/**
 * Clears a ticket ID from the fired set (called when a ticket is extended and has remaining time again,
 * so if it later expires a second time it can chime once for that new expiration).
 */
export function clearOvertimeAlarmForTicket(ticketId: string): void {
  if (!ticketId) return;
  const fired = readFiredFromStorage();
  if (fired.delete(ticketId)) {
    memoryFiredIds.delete(ticketId);
    persistFiredIds(fired);
  }
}

/**
 * Fires the gentle overtime chime AT MOST ONCE per ticket expiration event.
 * Returns `true` if the alarm event was newly triggered (even if muted, it marks as triggered
 * so unmuting later does not trigger stale historical alarms).
 */
export function triggerOvertimeAlarmOnce(
  ticketId: string,
  options?: { soundFn?: () => boolean },
): { triggered: boolean; playedSound: boolean } {
  if (!ticketId) return { triggered: false, playedSound: false };
  const fired = readFiredFromStorage();
  if (fired.has(ticketId)) {
    return { triggered: false, playedSound: false };
  }
  fired.add(ticketId);
  memoryFiredIds.add(ticketId);
  persistFiredIds(fired);

  if (isKidsAlarmMuted()) {
    return { triggered: true, playedSound: false };
  }
  const play = options?.soundFn ?? playGentleOvertimeChime;
  const playedSound = play();
  return { triggered: true, playedSound };
}

/**
 * Test helper to reset in-memory deduplication state.
 */
export function __resetKidsAlarmForTests(): void {
  memoryFiredIds.clear();
  unlocked = false;
  try {
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(FIRED_STORAGE_KEY);
      window.localStorage.removeItem(MUTE_STORAGE_KEY);
    }
  } catch {
    /* ignore */
  }
}

export function isKidsAlarmUnlocked(): boolean {
  return unlocked;
}
