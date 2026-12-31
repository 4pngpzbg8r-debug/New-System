import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isCafeSoundsMuted,
  playOrderSubmitSound,
  playTableSelectSound,
  setCafeSoundsMuted,
} from "../client/cafeSounds.js";

function installMockAudioContext() {
  const start = vi.fn();
  const stop = vi.fn();
  const connect = vi.fn();
  const setValueAtTime = vi.fn();
  const exponentialRampToValueAtTime = vi.fn();
  const createOscillator = vi.fn(() => ({
    type: "sine",
    frequency: { setValueAtTime, exponentialRampToValueAtTime },
    connect,
    start,
    stop,
  }));
  const createGain = vi.fn(() => ({
    gain: { setValueAtTime, exponentialRampToValueAtTime },
    connect,
  }));

  class MockAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    resume = vi.fn(async () => {});
    createOscillator = createOscillator;
    createGain = createGain;
  }

  Object.defineProperty(window, "AudioContext", {
    configurable: true,
    value: MockAudioContext,
  });

  return { createOscillator, createGain, start, stop };
}

describe("Café POS subtle sound effects", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("synthesizes subtle sounds for table selection and order submission", () => {
    const mock = installMockAudioContext();

    expect(playTableSelectSound()).toBe(true);
    expect(mock.createOscillator).toHaveBeenCalledTimes(1);
    expect(mock.start).toHaveBeenCalledTimes(1);

    expect(playOrderSubmitSound()).toBe(true);
    // Ascending two-note chime adds 2 oscillators
    expect(mock.createOscillator).toHaveBeenCalledTimes(3);
    expect(mock.start).toHaveBeenCalledTimes(3);
  });

  it("respects mute preference cleanly", () => {
    const mock = installMockAudioContext();
    setCafeSoundsMuted(true);
    expect(isCafeSoundsMuted()).toBe(true);
    expect(playTableSelectSound()).toBe(false);
    expect(playOrderSubmitSound()).toBe(false);
    expect(mock.createOscillator).not.toHaveBeenCalled();

    setCafeSoundsMuted(false);
    expect(isCafeSoundsMuted()).toBe(false);
  });
});
