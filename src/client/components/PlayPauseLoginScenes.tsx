import { useEffect, useImperativeHandle, useRef, forwardRef, type RefObject } from "react";

export type LoginSceneId = 0 | 1 | 2 | 3;

export const LOGIN_SCENES: ReadonlyArray<{ id: LoginSceneId; ar: string; en: string }> = [
  { id: 0, ar: "جيلي", en: "Jelly" },
  { id: 1, ar: "سبيس", en: "Space" },
  { id: 2, ar: "أوتار", en: "Strings" },
  { id: 3, ar: "حلقات", en: "Rings" },
];

const TAU = Math.PI * 2;
const COL = ["#ee8228", "#2f66e0", "#f5c542", "#df636b", "#249975"] as const;
const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26] as const;

export function clampSceneValue(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}

export interface PlayPauseLoginSceneHandle {
  pickScene: (index: LoginSceneId) => void;
  reactToInput: (inputEl?: HTMLElement | null, valueLength?: number) => void;
  triggerSad: () => void;
  triggerWarp: () => void;
  resetWarp: () => void;
}

interface PlayPauseLoginScenesProps {
  dark: boolean;
  scene: LoginSceneId;
  paused: boolean;
  sound: boolean;
  secret: boolean;
  formRef: RefObject<HTMLFormElement | null>;
  onSelectScene: (next: LoginSceneId) => void;
  onTogglePause: () => void;
  onToggleTheme: () => void;
}

export const PlayPauseLoginScenes = forwardRef<
  PlayPauseLoginSceneHandle,
  PlayPauseLoginScenesProps
>(function PlayPauseLoginScenes(
  { dark, scene, paused, sound, secret, formRef, onSelectScene, onTogglePause, onToggleTheme },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stateRef = useRef({
    dark,
    scene,
    paused,
    sound,
    secret,
  });
  stateRef.current = { dark, scene, paused, sound, secret };

  const callbacksRef = useRef({
    onSelectScene,
    onTogglePause,
    onToggleTheme,
  });
  callbacksRef.current = { onSelectScene, onTogglePause, onToggleTheme };

  const engineRef = useRef<{
    W: number;
    H: number;
    A: { x: number; y: number; w: number; h: number };
    t: number;
    last: number;
    energy: number;
    warp: number;
    sad: number;
    spin: number;
    spinV: number;
    drag: number | null;
    keyCount: number;
    m: { x: number; y: number };
    caret: { x: number; y: number } | null;
    audio: AudioContext | null;
    J: Array<{ c: number; h: number; r: number[]; i: number; y: number; v: number; q: number; lean: number }>;
    S: Array<{ i: number; v: number; y: number }>;
    DUST: Array<{ x: number; y: number; z: number }>;
    TUN: Array<{ a: number; r: number; z: number; k: number; c: number }>;
  }>({
    W: 1280,
    H: 720,
    A: { x: 0, y: 30, w: 800, h: 600 },
    t: 0,
    last: 0,
    energy: 0,
    warp: -1,
    sad: 0,
    spin: 0,
    spinV: 0,
    drag: null,
    keyCount: 0,
    m: { x: -999, y: -999 },
    caret: null,
    audio: null,
    J: (
      [
        [0, 0.72, [0.5, 0.5, 0.08, 0.08]],
        [1, 1, [0.5, 0.5, 0.5, 0.5]],
        [2, 0.58, [0.5, 0.5, 0.32, 0.32]],
        [3, 0.86, [0.16, 0.16, 0.5, 0.5]],
      ] as Array<[number, number, number[]]>
    ).map(([c, h, r], i) => ({ c, h, r, i, y: 0, v: 0, q: 0, lean: 0 })),
    S: Array.from({ length: 12 }, (_, i) => ({ i, v: 0, y: 0.5 })),
    DUST: Array.from({ length: 110 }, (_, i) => ({
      x: (i * 0.6180339) % 1,
      y: (i * 0.3819) % 1,
      z: 0.2 + (i % 7) / 8,
    })),
    TUN: Array.from({ length: 230 }, (_, i) => ({
      a: i * 2.39996,
      r: 0.25 + ((i * 0.618) % 1),
      z: i / 230,
      k: i % 2,
      c: i % 5,
    })),
  });

  const playNote = (i: number, v = 0.06) => {
    const st = stateRef.current;
    const eng = engineRef.current;
    if (!st.sound || !eng.audio) return;
    try {
      const o = eng.audio.createOscillator();
      const g = eng.audio.createGain();
      const n = eng.audio.currentTime;
      o.frequency.value = 262 * Math.pow(2, PENTATONIC[i % 12]! / 12);
      g.gain.setValueAtTime(v, n);
      g.gain.exponentialRampToValueAtTime(0.001, n + 1.1);
      o.connect(g).connect(eng.audio.destination);
      o.start(n);
      o.stop(n + 1.2);
    } catch {
      // Ignore WebAudio playback restrictions
    }
  };

  const pluckString = (i: number, f = 30) => {
    const s = engineRef.current.S[i % 12];
    if (!s) return;
    s.v = f;
    playNote(s.i);
  };

  useImperativeHandle(ref, () => ({
    pickScene(i: LoginSceneId) {
      const eng = engineRef.current;
      eng.energy = 1;
      if (i === 0) {
        eng.J.forEach((j) => {
          j.v = -9 - j.i * 2;
        });
      }
      if (i === 2) {
        eng.S.forEach((s) => {
          window.setTimeout(() => pluckString(s.i, 18), s.i * 55);
        });
      }
    },
    reactToInput(inputEl?: HTMLElement | null, valueLength = 0) {
      const eng = engineRef.current;
      const st = stateRef.current;
      eng.keyCount += 1;
      eng.energy = 0.8;
      if (inputEl) {
        const rect = inputEl.getBoundingClientRect();
        eng.caret = {
          x: rect.left + rect.width / 2 - Math.min(rect.width / 2, valueLength * 5),
          y: rect.top + rect.height / 2,
        };
      }
      const targetJ = eng.J[eng.keyCount % 4];
      if (targetJ) targetJ.v = -7;
      if (st.scene === 2) {
        pluckString((eng.keyCount * 5) % 12, 22);
      } else {
        playNote(eng.keyCount * 3, 0.025);
      }
      eng.spinV += 0.035;
    },
    triggerSad() {
      const eng = engineRef.current;
      eng.sad = 1600;
      eng.energy = 1;
    },
    triggerWarp() {
      const eng = engineRef.current;
      eng.warp = 0;
      [0, 2, 4, 5, 7].forEach((n, idx) => {
        window.setTimeout(() => playNote(n, 0.07), idx * (idx < 4 ? 320 : 700));
      });
    },
    resetWarp() {
      const eng = engineRef.current;
      eng.warp = -1;
      eng.m = { x: -999, y: -999 };
    },
  }));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const still =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const eng = engineRef.current;
    let rafId = 0;

    const ink = () => (stateRef.current.dark ? "#f5efe6" : "#211c33");
    const bg = () => (stateRef.current.dark ? "#100e0d" : "#ffe9c9");

    const dot = (px: number, py: number, r: number, col: string | CanvasGradient) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(0, r), 0, TAU);
      ctx.fill();
    };

    const drawSign = (
      kind: number,
      px: number,
      py: number,
      s: number,
      col: string,
      rot = 0,
    ) => {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      if (kind) {
        ctx.lineWidth = s * 0.3;
        ctx.moveTo(-s * 0.35, -s * 0.55);
        ctx.lineTo(s * 0.55, 0);
        ctx.lineTo(-s * 0.35, s * 0.55);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.lineWidth = s * 0.34;
        for (const d of [-0.35, 0.35]) {
          ctx.moveTo(d * s, -s * 0.55);
          ctx.lineTo(d * s, s * 0.55);
        }
      }
      ctx.stroke();
      ctx.restore();
    };

    const drawJelly = () => {
      const { A, J, caret, m, t, energy, sad } = eng;
      const { paused: isPaused, secret: isSecret } = stateRef.current;
      const w = Math.min(A.w / 4.5, 150);
      const max = Math.min(A.h * 0.8, w * 2.3);
      const base = A.y + A.h * 0.5 + max * 0.5;
      const x0 = A.x + A.w / 2 - w * 2.15;

      for (const j of J) {
        const cx = x0 + j.i * w * 1.1 + w / 2;
        if (!isPaused) {
          j.v += 0.9;
          j.y += j.v;
          if (j.y > 0) {
            if (j.v > 4) j.q = Math.min(0.22, j.v * 0.012);
            j.y = 0;
            j.v = 0;
          }
          j.q *= 0.88;
        }
        const look =
          caret || (m.x > -999 ? m : { x: cx + Math.sin(t / 900 + j.i) * 200, y: base - max });
        j.lean += (clampSceneValue((look.x - cx) / 2500, -0.09, 0.09) - j.lean) * 0.1;

        const h = max * j.h * (1 + Math.sin(t / 500 + j.i * 1.7) * 0.015);
        const jw = w * (1 + j.q);
        const jh = h * (1 - j.q);

        ctx.globalAlpha = 0.16;
        ctx.fillStyle = "#000";
        ctx.beginPath();
        ctx.ellipse(cx, base + 8, jw * 0.5 * (1 + j.y / 600), 9, 0, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 1;

        ctx.save();
        ctx.translate(cx, base + j.y);
        ctx.transform(1, 0, -j.lean, 1, 0, 0);
        ctx.fillStyle = COL[j.c]!;
        ctx.strokeStyle = "#211c33";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.roundRect(-jw / 2, -jh, jw, jh, j.r.map((v) => v * jw));
        ctx.fill();
        ctx.stroke();

        const ey = -jh * 0.74;
        const r = w * 0.14;
        const a = Math.atan2(look.y - (base + ey), look.x - cx);
        const shut = isSecret || (t + j.i * 900) % 4200 < 130;

        for (const s of [-1, 1]) {
          const ex = s * w * 0.19;
          if (shut) {
            ctx.beginPath();
            ctx.arc(ex, ey - r * 0.4, r * 0.8, 0.2, Math.PI - 0.2);
            ctx.stroke();
          } else {
            dot(ex, ey, r, "#fff");
            ctx.stroke();
            dot(ex + Math.cos(a) * r * 0.42, ey + Math.sin(a) * r * 0.42, r * 0.48, "#211c33");
          }
        }

        ctx.fillStyle = "#211c33";
        ctx.beginPath();
        if (sad > 0) {
          ctx.arc(0, ey + r * 2.9, r, Math.PI, TAU);
        } else {
          ctx.arc(0, ey + r * 1.7, r * (1 + energy * 0.3), 0, Math.PI);
        }
        ctx.fill();
        ctx.restore();
      }
    };

    const drawStrings = () => {
      const { S, W, H, t } = eng;
      const { paused: isPaused } = stateRef.current;
      ctx.lineCap = "round";
      const top = 34;
      const bot = H - 84;
      for (const s of S) {
        const px = ((s.i + 0.5) * W) / 12;
        if (!isPaused) s.v *= 0.965;
        const bend = Math.sin(t * 0.045 + s.i) * s.v * 2;
        const col = COL[s.i % 5]!;
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.18;
        ctx.lineWidth = 12 + Math.abs(s.v) * 0.5;
        for (let k = 0; k < 2; k++) {
          ctx.beginPath();
          ctx.moveTo(px, top);
          ctx.quadraticCurveTo(px + bend, s.y * H, px, bot);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.lineWidth = 3;
        }
        dot(px, top, 6 + Math.abs(s.v) * 0.1, col);
        dot(px, bot, 6 + Math.abs(s.v) * 0.1, col);
      }
    };

    const drawSpace = () => {
      const { A, W, H, DUST, m, t, energy } = eng;
      const { dark: isDark, paused: isPaused } = stateRef.current;
      const cx = A.x + A.w / 2;
      const cy = A.y + A.h / 2;
      const U = Math.min(A.w, A.h) / 6.4;
      const mx = m.x > -999 ? m.x / W - 0.5 : Math.sin(t / 5000) * 0.2;
      const my = m.y > -999 ? m.y / H - 0.5 : 0;

      for (const d of DUST) {
        dot(
          (d.x * W + mx * -60 * d.z + W) % W,
          (d.y * H - ((t * 0.012 * d.z) % H) + H) % H,
          d.z * 2.2,
          isDark ? "#f5efe655" : "#b0784055",
        );
      }

      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, U * 2);
      g.addColorStop(0, "#ee8228aa");
      g.addColorStop(1, "#ee822800");
      dot(cx, cy, U * 2, g);

      for (let i = 0; i < 6; i++) {
        const r = U * (0.95 + i * 0.46);
        const tx = Math.sin(i * 2.3) * 0.45 + my * 0.9;
        const ty = Math.cos(i * 1.7) * 0.35 + mx * 0.9;
        const dir = i % 2 ? -1 : 1;
        const col = [COL[0], COL[1], ink()][i % 3]!;
        const P = (a: number): [number, number, number] => {
          const X = Math.cos(a) * r;
          const Y = Math.sin(a) * r;
          const Z = Y * Math.sin(tx) + X * Math.sin(ty);
          const k = 1 + Z / (U * 14);
          return [cx + X * Math.cos(ty * 0.6) * k, cy + Y * Math.cos(tx) * k, k];
        };
        const from = t * 0.0002 * dir * (1.6 - i * 0.15);
        const len = 1.6 + i * 0.5 + energy;

        for (const [a0, l, w, al] of [
          [0, TAU, 1, 0.28],
          [from, len, 9, 0.16],
          [from, len, 2.5, 1],
        ] as Array<[number, number, number, number]>) {
          ctx.globalAlpha = al;
          ctx.strokeStyle = col;
          ctx.lineWidth = w;
          ctx.beginPath();
          for (let s = 0; s <= 64; s++) {
            const p = P(a0 + (l * s) / 64);
            if (s) ctx.lineTo(p[0], p[1]);
            else ctx.moveTo(p[0], p[1]);
          }
          ctx.stroke();
        }
        ctx.globalAlpha = 1;

        const count = 5 + i * 2;
        for (let j = 0; j < count; j++) {
          const a = (j / count) * TAU - from * 0.6;
          const p = P(a);
          const q = P(a + 0.03 * dir);
          drawSign(
            (i + j) % 2,
            p[0],
            p[1],
            U * 0.14 * p[2],
            col,
            Math.atan2(q[1] - p[1], q[0] - p[0]),
          );
        }
        const h = P(from + len);
        dot(h[0], h[1], U * 0.09 * h[2], col);
        dot(h[0], h[1], U * 0.045, "#fff");
      }

      drawSign(
        isPaused ? 0 : 1,
        cx,
        cy,
        U * 0.75 * (1 + energy * 0.15 + Math.sin(t / 600) * 0.03),
        isDark ? "#f5efe6" : "#ee8228",
      );
    };

    const drawTimer = () => {
      const { A, m, t, energy, spin } = eng;
      const cx = A.x + A.w / 2;
      const cy = A.y + A.h / 2;
      const u = Math.min(A.w, A.h) / 17;
      const d = new Date();
      const near = Math.hypot(m.x - cx, m.y - cy) / Math.max(1, u);
      ctx.lineCap = "round";

      for (let i = 1; i <= 8; i++) {
        const hot = Math.abs(near - i) < 0.5;
        const r = i * u + energy * i * 2;
        const a = t * 0.00012 * (i % 2 ? 1 : -1) * (9 - i) + spin * (i % 2 ? 1 : -1);
        const len = 1 + ((t * 0.00008 * i + i * 0.13) % 1) * 4.4;
        const col = [COL[1], COL[0], ink()][i % 3]!;
        ctx.lineWidth = u * (hot ? 0.7 : 0.46);
        ctx.globalAlpha = 0.09;
        ctx.strokeStyle = ink();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.stroke();

        ctx.globalAlpha = 1;
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.arc(cx, cy, r, a, a + len);
        ctx.stroke();
        dot(
          cx + Math.cos(a + len) * r,
          cy + Math.sin(a + len) * r,
          u * (hot ? 0.5 : 0.34),
          "#fff",
        );
      }

      ctx.fillStyle = ink();
      ctx.font = `300 ${Math.max(10, u * 0.55)}px Alexandria, Cairo, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.direction = "ltr";
      ctx.fillText(d.toTimeString().slice(0, 5), cx, cy);
    };

    const drawTravel = (dt: number) => {
      const { TUN, W, H } = eng;
      const { dark: isDark } = stateRef.current;
      eng.warp += dt / 1000;
      const warp = eng.warp;
      const e = Math.min(1, warp / 2.8);
      const speed = warp < 2.8 ? 0.08 + e * e * 1.5 : Math.max(0.03, 1.6 - (warp - 2.8) * 2);
      const cx = W / 2;
      const cy = H * 0.46;
      const R = Math.max(W, H) * 0.22;

      ctx.globalAlpha = Math.min(1, warp * 2) * 0.45;
      ctx.fillStyle = bg();
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;

      for (const p of TUN) {
        if (!still) {
          p.z -= (speed * dt) / 1000;
          if (p.z <= 0.03) p.z += 1;
        }
        const f = 1 / p.z;
        const a = p.a + warp * 0.25;
        const d = R * p.r * f * 0.55;
        const px = cx + Math.cos(a) * d;
        const py = cy + Math.sin(a) * d;
        const d2 = d * (1 - speed * 0.09);
        const al =
          clampSceneValue((1 - p.z) * 1.6, 0, 1) *
          (warp > 3.2 ? Math.max(0.25, 1 - (warp - 3.2)) : 1);

        ctx.globalAlpha = al * 0.5;
        ctx.strokeStyle = COL[p.c]!;
        ctx.lineWidth = Math.min(4, f * 0.5);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * d2, cy + Math.sin(a) * d2);
        ctx.lineTo(px, py);
        ctx.stroke();

        ctx.globalAlpha = al;
        drawSign(p.k, px, py, Math.min(34, 3 * f), COL[p.c]!, a);
      }
      ctx.globalAlpha = 1;

      if (warp > 0.65) {
        const u = clampSceneValue((warp - 0.65) / 0.5, 0, 1);
        const s =
          Math.min(W, H) *
          0.14 *
          (1 + 2.7 * Math.pow(u - 1, 3) + 1.7 * Math.pow(u - 1, 2));
        dot(cx, cy, s * 1.5, "#2f66e0");
        ctx.lineWidth = 3;
        ctx.strokeStyle = "#2f66e0";
        ctx.globalAlpha = 1 - ((warp * 0.8) % 1);
        ctx.beginPath();
        ctx.arc(cx, cy, s * (1.5 + ((warp * 0.8) % 1)), 0, TAU);
        ctx.stroke();
        ctx.globalAlpha = 1;
        drawSign(1, cx + s * 0.08, cy, s, "#fff");
      }

      const flash = 1 - Math.abs(warp - 0.65) / 0.22;
      if (flash > 0 && !still) {
        ctx.globalAlpha = flash;
        ctx.fillStyle = isDark ? "#fff3e0" : "#fff";
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
      }
    };

    const resize = () => {
      const d = Math.min(window.devicePixelRatio || 1, 2);
      const W = window.innerWidth;
      const H = window.innerHeight;
      eng.W = W;
      eng.H = H;
      canvas.width = Math.max(1, Math.floor(W * d));
      canvas.height = Math.max(1, Math.floor(H * d));
      ctx.setTransform(d, 0, 0, d, 0, 0);

      const rect = formRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        eng.A =
          W > 800
            ? {
                x: rect.left > W / 2 ? 0 : rect.right,
                y: 30,
                w: Math.max(240, rect.left > W / 2 ? rect.left : W - rect.right),
                h: Math.max(240, H - 120),
              }
            : { x: 0, y: 8, w: W, h: Math.max(150, rect.top - 16) };
      } else {
        eng.A =
          W > 800
            ? { x: 380, y: 30, w: Math.max(240, W - 380), h: Math.max(240, H - 120) }
            : { x: 0, y: 8, w: W, h: Math.max(150, H - 360) };
      }
    };

    const frame = (ms: number) => {
      const dt = eng.last ? Math.min(50, ms - eng.last) : 16;
      eng.last = ms;
      if (!stateRef.current.paused && !still) {
        eng.t += dt * (1 + eng.energy * 3);
      }
      eng.energy *= 0.94;
      eng.sad = Math.max(0, eng.sad - dt);
      if (eng.drag === null) {
        eng.spin += eng.spinV;
        eng.spinV *= 0.95;
      }

      ctx.fillStyle = bg();
      if (eng.warp < 0) {
        ctx.fillRect(0, 0, eng.W, eng.H);
        const curScene = stateRef.current.scene;
        if (curScene === 0) drawJelly();
        else if (curScene === 1) drawSpace();
        else if (curScene === 2) drawStrings();
        else drawTimer();
      } else {
        drawTravel(dt);
      }
      rafId = window.requestAnimationFrame(frame);
    };

    const wakeAudio = () => {
      if (eng.audio) {
        if (eng.audio.state === "suspended") {
          eng.audio.resume().catch(() => {});
        }
        return;
      }
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      try {
        eng.audio = new Ctx();
        eng.audio.resume().catch(() => {});
      } catch {
        // ignore audio context block
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const px = eng.m.x;
      eng.m = { x: e.clientX, y: e.clientY };
      eng.caret = null;
      if (eng.drag !== null) {
        eng.spinV = (e.clientX - eng.drag) * 0.006;
        eng.spin += eng.spinV;
        eng.drag = e.clientX;
      }
      if (stateRef.current.scene === 2 && eng.warp < 0 && px > -999 && e.target === canvas) {
        for (const s of eng.S) {
          const sx = ((s.i + 0.5) * eng.W) / 12;
          if ((px - sx) * (eng.m.x - sx) < 0) {
            s.y = eng.m.y / Math.max(1, eng.H);
            pluckString(s.i, clampSceneValue(eng.m.x - px + 14, -36, 36));
          }
        }
      }
    };

    const onCanvasPointerDown = (e: PointerEvent) => {
      wakeAudio();
      eng.m = { x: e.clientX, y: e.clientY };
      eng.energy = 1;
      const curScene = stateRef.current.scene;
      if (curScene === 0) {
        const idx = clampSceneValue(
          (((eng.m.x - eng.A.x) / Math.max(1, eng.A.w)) * 4) | 0,
          0,
          3,
        );
        const target = eng.J[idx];
        if (target) {
          target.v = -17;
          playNote(target.i * 2);
        }
      } else if (curScene === 1) {
        if (
          Math.hypot(eng.m.x - eng.A.x - eng.A.w / 2, eng.m.y - eng.A.y - eng.A.h / 2) < 70
        ) {
          callbacksRef.current.onTogglePause();
        }
      } else if (curScene === 2) {
        const idx = clampSceneValue(((eng.m.x / Math.max(1, eng.W)) * 12) | 0, 0, 11);
        const s = eng.S[idx];
        if (s) {
          s.y = eng.m.y / Math.max(1, eng.H);
          pluckString(idx);
        }
      } else if (curScene === 3) {
        eng.drag = eng.m.x;
        playNote(5);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      eng.drag = null;
      if (e.pointerType !== "mouse") {
        eng.m = { x: -999, y: -999 };
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      wakeAudio();
      const target = e.target as HTMLElement | null;
      if (
        !target ||
        target.tagName === "INPUT" ||
        target.tagName === "BUTTON" ||
        target.tagName === "TEXTAREA" ||
        eng.warp >= 0
      ) {
        return;
      }
      if (/^[1-4]$/.test(e.key)) {
        const nextScene = (Number(e.key) - 1) as LoginSceneId;
        callbacksRef.current.onSelectScene(nextScene);
      } else if (e.code === "Space") {
        e.preventDefault();
        callbacksRef.current.onTogglePause();
      } else if (e.key.toLowerCase() === "t") {
        callbacksRef.current.onToggleTheme();
      }
    };

    window.addEventListener("pointerdown", wakeAudio, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    canvas.addEventListener("pointerdown", onCanvasPointerDown);
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("resize", resize);

    resize();
    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointerdown", wakeAudio);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", onCanvasPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("resize", resize);
      if (eng.audio) {
        eng.audio.close().catch(() => {});
        eng.audio = null;
      }
    };
  }, [formRef]);

  return (
    <canvas
      ref={canvasRef}
      className="pp-login-canvas"
      aria-label="خلفية PLAYPAUSE التفاعلية"
    />
  );
});
