/**
 * Subtle Café POS Audio Feedback (Web Audio API)
 * - Zero external audio assets; synthesizes calm, low-volume tactile sounds.
 * - Safe in SSR/test environments and respects browser autoplay policies.
 * - Persists mute preference safely in localStorage.
 */

const MUTE_STORAGE_KEY = "PLAYPAUSE_CAFE_SOUNDS_MUTED";

let sharedAudioCtx: AudioContext | null = null;

export function isCafeSoundsMuted(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function setCafeSoundsMuted(muted: boolean): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(MUTE_STORAGE_KEY, String(muted));
  } catch {
    /* ignore storage restrictions */
  }
}

function getAudioContext(): AudioContext | null {
  try {
    if (typeof window === "undefined") return null;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtor();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function unlockCafeSounds(): boolean {
  return Boolean(getAudioContext());
}

/**
 * Ultra-subtle soft tactile tap when selecting a table in the Café POS.
 */
export function playTableSelectSound(): boolean {
  if (isCafeSoundsMuted()) return false;
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.045);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.04, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
    return true;
  } catch {
    return false;
  }
}

/**
 * Gentle two-note ascending confirmation chime when an order is submitted or settled.
 */
export function playOrderSubmitSound(): boolean {
  if (isCafeSoundsMuted()) return false;
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    const now = ctx.currentTime;
    const notes = [
      { freq: 523.25, start: 0, dur: 0.12, peak: 0.045 }, // C5
      { freq: 783.99, start: 0.075, dur: 0.2, peak: 0.05 }, // G5
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(note.peak, now + note.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.dur + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}
