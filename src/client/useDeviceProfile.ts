import { useEffect, useState } from "react";

export type DeviceKind = "mobile" | "tablet" | "desktop";
export type DeviceOs = "windows" | "macos" | "ios" | "android" | "linux" | "other";
export type DeviceDisplayMode = "standalone" | "browser";
export type DeviceOrientation = "portrait" | "landscape";

export interface DeviceProfile {
  device: DeviceKind;
  os: DeviceOs;
  displayMode: DeviceDisplayMode;
  orientation: DeviceOrientation;
  isTouch: boolean;
  isWindowsPwa: boolean;
  isMobilePwa: boolean;
}

const DEFAULT_PROFILE: DeviceProfile = {
  device: "desktop",
  os: "other",
  displayMode: "browser",
  orientation: "landscape",
  isTouch: false,
  isWindowsPwa: false,
  isMobilePwa: false,
};

function detectOs(ua: string): DeviceOs {
  if (/iphone|ipad|ipod/.test(ua) || (ua.includes("macintosh") && typeof document !== "undefined" && "ontouchend" in document)) {
    return "ios";
  }
  if (/android/.test(ua)) return "android";
  if (/windows nt|win32|win64/.test(ua)) return "windows";
  if (/mac os x|macintosh/.test(ua)) return "macos";
  if (/linux|cros/.test(ua)) return "linux";
  return "other";
}

function computeDeviceProfile(): DeviceProfile {
  if (typeof window === "undefined") return DEFAULT_PROFILE;

  const width = window.innerWidth || document.documentElement?.clientWidth || 1280;
  const height = window.innerHeight || document.documentElement?.clientHeight || 800;
  const ua = (window.navigator?.userAgent || "").toLowerCase();
  const os = detectOs(ua);
  const isTouch = Boolean(
    window.matchMedia?.("(pointer: coarse)").matches ||
      (window.navigator?.maxTouchPoints ?? 0) > 0,
  );
  const standaloneMedia = window.matchMedia?.("(display-mode: standalone)").matches;
  const wcoMedia = window.matchMedia?.("(display-mode: window-controls-overlay)").matches;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  const displayMode: DeviceDisplayMode =
    standaloneMedia || wcoMedia || iosStandalone || document.referrer.startsWith("android-app://")
      ? "standalone"
      : "browser";
  const orientation: DeviceOrientation = height >= width ? "portrait" : "landscape";

  let device: DeviceKind = "desktop";
  if (width < 768) {
    device = "mobile";
  } else if (width < 1180 || (isTouch && (os === "ios" || os === "android") && width <= 1366)) {
    device = /iphone|ipod|android.*mobile/.test(ua) && width < 820 ? "mobile" : "tablet";
  } else if (/ipad/.test(ua)) {
    device = "tablet";
  }

  return {
    device,
    os,
    displayMode,
    orientation,
    isTouch,
    isWindowsPwa: os === "windows" && displayMode === "standalone",
    isMobilePwa: device === "mobile" && displayMode === "standalone",
  };
}

/**
 * Automatically detects the active device (PC / Windows, Tablet, Mobile) and
 * PWA display mode, applying `data-device`, `data-os`, `data-display-mode`,
 * `data-orientation`, and `data-touch` attributes on `<html>` so CSS layouts
 * adapt seamlessly in real time.
 */
export function useDeviceProfile(): DeviceProfile {
  const [profile, setProfile] = useState<DeviceProfile>(DEFAULT_PROFILE);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const apply = () => {
      const next = computeDeviceProfile();
      const root = document.documentElement;
      root.dataset.device = next.device;
      root.dataset.os = next.os;
      root.dataset.displayMode = next.displayMode;
      root.dataset.orientation = next.orientation;
      root.dataset.touch = next.isTouch ? "true" : "false";
      setProfile((prev) =>
        prev.device === next.device &&
        prev.os === next.os &&
        prev.displayMode === next.displayMode &&
        prev.orientation === next.orientation &&
        prev.isTouch === next.isTouch
          ? prev
          : next,
      );
    };

    apply();
    window.addEventListener("resize", apply, { passive: true });
    window.addEventListener("orientationchange", apply, { passive: true });
    const standaloneMedia = window.matchMedia?.("(display-mode: standalone)");
    standaloneMedia?.addEventListener?.("change", apply);
    const wcoMedia = window.matchMedia?.("(display-mode: window-controls-overlay)");
    wcoMedia?.addEventListener?.("change", apply);

    return () => {
      window.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", apply);
      standaloneMedia?.removeEventListener?.("change", apply);
      wcoMedia?.removeEventListener?.("change", apply);
    };
  }, []);

  return profile;
}
