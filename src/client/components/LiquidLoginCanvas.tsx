import { useEffect, useRef } from "react";

const VERTEX_SHADER = `
attribute vec2 a;
void main() {
  gl_Position = vec4(a, 0., 1.);
}
`;

// Exact liquid glass PlayPause SDF fragment shader from Login_dynamic_ece20487.html
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 res, center, mouse;
uniform float scale, t, k, pulse, dark;

float smin(float a, float b, float r) {
  float h = clamp(.5 + .5 * (b - a) / r, 0., 1.);
  return mix(b, a, h) - r * h * (1. - h);
}

mat2 rot(float a) {
  return mat2(cos(a), -sin(a), sin(a), cos(a));
}

float bar(vec2 p) {
  p.y -= clamp(p.y, -.48, .48);
  return length(p) - .15;
}

float tri(vec2 p, vec2 a, vec2 b, vec2 c) {
  vec2 e0 = b - a, e1 = c - b, e2 = a - c;
  vec2 v0 = p - a, v1 = p - b, v2 = p - c;
  vec2 q0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0., 1.);
  vec2 q1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0., 1.);
  vec2 q2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0., 1.);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(
    min(vec2(dot(q0, q0), s * (v0.x * e0.y - v0.y * e0.x)),
        vec2(dot(q1, q1), s * (v1.x * e1.y - v1.y * e1.x))),
    vec2(dot(q2, q2), s * (v2.x * e2.y - v2.y * e2.x))
  );
  return -sqrt(d.x) * sign(d.y);
}

vec2 field(vec2 p) {
  vec2 pb = rot(k * sin(t * .5) * 1.3) * (p - vec2(-.55, 0.) - k * vec2(.1 * sin(t * .7), .2 * cos(t * .6)));
  vec2 po = rot(k * t * .35) * (p - vec2(.22, 0.) - k * vec2(-.1 * cos(t * .5), .15 * sin(t * .8)));
  float s = 1. - .3 * k;
  float B = bar(pb / s) * s;
  float O = (tri(po / s, vec2(-.34, -.48), vec2(.44, 0.), vec2(-.34, .48)) - .15) * s;
  for (int i = 0; i < 6; i++) {
    float f = float(i);
    vec2 q = vec2(cos(t * (.31 + f * .07) + f * 2.1), sin(t * (.43 + f * .05) + f * 1.3)) * vec2(.85, .7) * k;
    float d = length(p - q) - (.05 + .022 * f) * k + (1. - k) * .3;
    if (mod(f, 2.) < .5) B = smin(B, d, .2 * k + .001);
    else O = smin(O, d, .2 * k + .001);
  }
  O = smin(O, length(p - mouse) - .09, .22);
  return vec2(B, O);
}

float shape(vec2 p) {
  vec2 f = field(p);
  float d = smin(f.x, f.y, .16 * k + .02);
  return d + pulse * .02 * sin(d * 38. - t * 11.);
}

void main() {
  vec2 p = (gl_FragCoord.xy - center) / scale;
  vec2 f = field(p);
  float d = shape(p), px = 1.5 / scale, e = .004;
  vec2 g = normalize(vec2(shape(p + vec2(e, 0.)) - d, shape(p + vec2(0., e)) - d) + 1e-6);
  vec3 bg = mix(vec3(.945, .93, .905), vec3(.063, .063, .07), dark);
  bg += (1. - length(gl_FragCoord.xy / res - vec2(.6, .7))) * mix(.05, .035, dark);
  vec3 col = mix(vec3(.10, .37, .92), vec3(.96, .49, .07), smoothstep(-.12, .12, f.x - f.y));
  bg *= 1. - mix(.16, .5, dark) * (1. - smoothstep(-.05, .3, shape(p + vec2(-.07, .11))));
  bg = mix(bg, col, .14 * exp(-max(d, 0.) * 7.));
  float h = clamp(-d / .13, 0., 1.);
  vec3 n = normalize(vec3(g * (1. - h), sqrt(max(1. - (1. - h) * (1. - h), .02))));
  vec3 L = normalize(vec3(-.5, .7, .6)), H = normalize(L + vec3(0., 0., 1.));
  vec3 c = col * (.62 + .45 * max(dot(n, L), 0.));
  c += pow(max(dot(n, H), 0.), 70.) * .9;
  c += pow(1. - n.z, 3.) * .45;
  c += .22 * (1. - smoothstep(0., .06, abs(n.y - .55 + .12 * sin(n.x * 4. + t * .6)))) * h;
  gl_FragColor = vec4(mix(c, bg, smoothstep(-px, px, d)), 1.);
}
`;

export interface LiquidLoginCanvasProps {
  dark: boolean;
  held: boolean;
  passwordFocused: boolean;
  pulseRef: React.MutableRefObject<number>;
  cardRef: React.RefObject<HTMLElement | null>;
  ariaLabel: string;
}

export function LiquidLoginCanvas({
  dark,
  held,
  passwordFocused,
  pulseRef,
  cardRef,
  ariaLabel,
}: LiquidLoginCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const darkRef = useRef(dark);
  const heldRef = useRef(held);
  const pwRef = useRef(passwordFocused);

  useEffect(() => {
    darkRef.current = dark;
  }, [dark]);
  useEffect(() => {
    heldRef.current = held;
  }, [held]);
  useEffect(() => {
    pwRef.current = passwordFocused;
  }, [passwordFocused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { antialias: true, powerPreference: "high-performance" });
    if (!gl) return;

    const still =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const program = gl.createProgram();
    if (!program) return;

    const shaders: WebGLShader[] = [];
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERTEX_SHADER],
      [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
    ] as const) {
      const sh = gl.createShader(type);
      if (!sh) return;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn("[LiquidLoginCanvas] Shader compile failed:", gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        gl.deleteProgram(program);
        return;
      }
      gl.attachShader(program, sh);
      shaders.push(sh);
    }

    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn("[LiquidLoginCanvas] Program link failed:", gl.getProgramInfoLog(program));
      shaders.forEach((s) => gl.deleteShader(s));
      gl.deleteProgram(program);
      return;
    }

    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const uniforms = {
      res: gl.getUniformLocation(program, "res"),
      center: gl.getUniformLocation(program, "center"),
      mouse: gl.getUniformLocation(program, "mouse"),
      scale: gl.getUniformLocation(program, "scale"),
      t: gl.getUniformLocation(program, "t"),
      k: gl.getUniformLocation(program, "k"),
      pulse: gl.getUniformLocation(program, "pulse"),
      dark: gl.getUniformLocation(program, "dark"),
    };

    let W = window.innerWidth;
    let H = window.innerHeight;
    let D = Math.min(window.devicePixelRatio || 1, 1.5);
    let center: [number, number] = [W * D * 0.5, H * D * 0.5];
    let scale = 300;
    let k = 0;
    let darkVal = darkRef.current ? 1 : 0;
    let clock = 0;
    let last = performance.now();
    const mouse: [number, number] = [9, 9];
    const mouseTarget: [number, number] = [9, 9];
    let rafId = 0;

    const size = () => {
      D = Math.min(window.devicePixelRatio || 1, 1.5);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.max(1, Math.round(W * D));
      canvas.height = Math.max(1, Math.round(H * D));

      const cardEl = cardRef.current;
      let cx = W * 0.5;
      let cy = H * 0.5;
      let w = W;
      let h = H;
      if (cardEl) {
        const r = cardEl.getBoundingClientRect();
        if (W > 860 && r.width > 0) {
          const left = r.left + r.width * 0.5 < W / 2;
          w = left ? W - r.right : r.left;
          cx = left ? r.right + w / 2 : w / 2;
          cy = H / 2;
          h = H;
        } else if (r.top > 120) {
          w = W;
          h = r.top;
          cx = W / 2;
          cy = h / 2;
        }
      }
      center = [cx * D, (H - cy) * D];
      scale = Math.max(90, Math.min(w / 2.1, h / 1.9) * D);
    };

    const onPointerMove = (e: PointerEvent) => {
      mouseTarget[0] = (e.clientX * D - center[0]) / scale;
      mouseTarget[1] = ((H - e.clientY) * D - center[1]) / scale;
      if (e.type === "pointerdown") pulseRef.current = 1.1;
    };
    const onPointerLeave = () => {
      mouseTarget[0] = 9;
      mouseTarget[1] = 9;
    };

    window.addEventListener("resize", size);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerdown", onPointerMove);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("pointercancel", onPointerLeave);
    size();

    const frame = (ms: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ms - last) / 1000));
      last = ms;
      clock += dt;

      // 6s crisp PLAYPAUSE logo, then 8s liquid motion; password focus or pause button holds still
      const fluid = !heldRef.current && !still && !pwRef.current && clock % 14 > 6;
      k += ((fluid ? 1 : 0) - k) * Math.min(1, dt * 1.8);
      pulseRef.current *= Math.exp(-dt * 3);
      darkVal += ((darkRef.current ? 1 : 0) - darkVal) * Math.min(1, dt * 5);
      mouse[0] += (mouseTarget[0] - mouse[0]) * 0.12;
      mouse[1] += (mouseTarget[1] - mouse[1]) * 0.12;

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniforms.res, canvas.width, canvas.height);
      gl.uniform2f(uniforms.center, center[0], center[1]);
      gl.uniform2f(uniforms.mouse, mouse[0], mouse[1]);
      gl.uniform1f(uniforms.scale, scale);
      gl.uniform1f(uniforms.t, still ? 0 : ms / 1000);
      gl.uniform1f(uniforms.k, k);
      gl.uniform1f(uniforms.pulse, pulseRef.current);
      gl.uniform1f(uniforms.dark, darkVal);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", size);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("pointercancel", onPointerLeave);
      if (buffer) gl.deleteBuffer(buffer);
      shaders.forEach((s) => gl.deleteShader(s));
      gl.deleteProgram(program);
    };
  }, [cardRef, pulseRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={ariaLabel}
      style={{
        position: "fixed",
        inset: 0,
        width: "100%",
        height: "100%",
        touchAction: "none",
        zIndex: 0,
      }}
    />
  );
}
