import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Globe,
  Lock,
  LogOut,
  Mail,
  Moon,
  Pause,
  Play,
  Sun,
  User,
  UserPlus,
} from "lucide-react";
import { requestPasswordReset } from "./authBridge.js";
import type { Language } from "./i18n.js";
import type { NoticeType } from "./types.js";
import { PWAInstallButton } from "./PWAInstallButton.js";

type LoginAuthState = "signedout" | "setup" | "unassigned";
type CardSubMode = "login" | "forgot";

interface LoginViewProps {
  auth: LoginAuthState;
  dark: boolean;
  setDark: (next: boolean | ((prev: boolean) => boolean)) => void;
  lang: Language;
  setLang?: (next: Language) => void;
  text: (key: string) => string;
  busy: boolean;
  authError: string | null;
  setAuthError: (msg: string | null) => void;
  ownerName: string;
  setOwnerName: (value: string) => void;
  loginEmail: string;
  setLoginEmail: (value: string) => void;
  localPassword: string;
  setLocalPassword: (value: string) => void;
  signupSent: boolean;
  entering?: boolean;
  onEnterComplete?: () => void;
  onSignIn: (event: FormEvent) => Promise<void>;
  onSignUp: (event: FormEvent) => Promise<void>;
  onLogout: () => Promise<void>;
  onIdentityLoaded: () => Promise<void>;
  notify: (message: string, type?: NoticeType) => void;
}

const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 res,center;uniform float scale,t,k,pulse,dark,zoom,shut,sad,roll;uniform vec2 look,hop;
float angB(){return k*sin(t*.5)*.5;} float angO(){return k*sin(t*.4)*.45;}
vec2 cenB(){return vec2(-.55,hop.x)+k*vec2(.08*sin(t*.7),.16*cos(t*.6));}
vec2 cenO(){return vec2(.22,hop.y)+k*vec2(-.06*cos(t*.5),.13*sin(t*.8));}
float smin(float a,float b,float r){float h=clamp(.5+.5*(b-a)/r,0.,1.);return mix(b,a,h)-r*h*(1.-h);}
mat2 rot(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
float bar(vec2 p){p.y-=clamp(p.y,-.48,.48);return length(p)-.15;}
float tri(vec2 p,vec2 a,vec2 b,vec2 c){
 vec2 e0=b-a,e1=c-b,e2=a-c,v0=p-a,v1=p-b,v2=p-c;
 vec2 q0=v0-e0*clamp(dot(v0,e0)/dot(e0,e0),0.,1.),q1=v1-e1*clamp(dot(v1,e1)/dot(e1,e1),0.,1.),q2=v2-e2*clamp(dot(v2,e2)/dot(e2,e2),0.,1.);
 float s=sign(e0.x*e2.y-e0.y*e2.x);
 vec2 d=min(min(vec2(dot(q0,q0),s*(v0.x*e0.y-v0.y*e0.x)),vec2(dot(q1,q1),s*(v1.x*e1.y-v1.y*e1.x))),vec2(dot(q2,q2),s*(v2.x*e2.y-v2.y*e2.x)));
 return -sqrt(d.x)*sign(d.y);}
vec2 field(vec2 p){
 vec2 pb=rot(angB())*(p-cenB());
 vec2 po=rot(angO())*(p-cenO());
 float s=1.-.3*k;
 float B=bar(pb/s)*s, O=(tri(po/s,vec2(-.34,-.48),vec2(.44,0.),vec2(-.34,.48))-.15)*s;
 for(int i=0;i<6;i++){float f=float(i);
  vec2 q=vec2(cos(t*(.31+f*.07)+f*2.1),sin(t*(.43+f*.05)+f*1.3))*vec2(.85,.7)*k;
  float d=length(p-q)-(.05+.022*f)*k+(1.-k)*.3;
  if(mod(f,2.)<.5)B=smin(B,d,.2*k+.001);else O=smin(O,d,.2*k+.001);}
 return vec2(B,O);}
float shape(vec2 p){vec2 f=field(p);float d=smin(f.x,f.y,.16*k+.02);return d+pulse*.02*sin(d*38.-t*11.);}
float fill(float d,float px){return 1.-smoothstep(-px,px,d);}
vec3 eye(vec3 c,vec2 q,vec2 e,float r,vec2 tgt,float px){
 vec2 v=q-e,dir=tgt-e;dir*=min(1.,length(dir)*2.5)/max(length(dir),.001);
 vec3 ink=vec3(.08,.07,.15);
 if(shut>.5){float arc=max(abs(length(v-vec2(0.,r*.5))-r)-r*.13,v.y);return mix(c,ink,fill(arc,px));}
 c=mix(c,ink,fill(length(v)-r*1.18,px));c=mix(c,vec3(1.),fill(length(v)-r,px));
 vec2 pv=v-dir*r*.42;c=mix(c,ink,fill(length(pv)-r*.54,px));
 return mix(c,vec3(1.),fill(length(pv-vec2(-r*.18,r*.2))-r*.16,px));}
vec3 mouth(vec3 c,vec2 q,float r,float px){
 float smile=max(length(q)-r,q.y),frown=max(abs(length(q+vec2(0.,r))-r)-r*.18,-q.y-r*.6);
 return mix(c,vec3(.08,.07,.15),fill(mix(smile,frown,sad),px));}
void main(){
 vec2 uv=gl_FragCoord.xy/res;
 vec2 rel=(gl_FragCoord.xy-center)/scale;
 float Z=1.+zoom*zoom*zoom*52.;vec2 dive=cenO()+vec2(.02,-.18);
 vec2 p=dive+rot(roll)*(rel-dive*(1.-smoothstep(0.,.55,zoom)))/Z;
 vec2 f=field(p);float d=shape(p),px=1.5/(scale*Z),e=.004;
 vec2 g=normalize(vec2(shape(p+vec2(e,0.))-d,shape(p+vec2(0.,e))-d)+1e-6);
 vec3 bg=mix(vec3(.945,.93,.905),vec3(.026,.026,.03),dark);
 vec2 glowPos=uv-vec2(.6,.7);
 bg+=(1.-clamp(length(glowPos),0.,1.))*mix(.05,.014,dark);
 vec3 col=mix(vec3(.09,.38,.94),vec3(.98,.50,.08),smoothstep(-.12,.12,f.x-f.y));
 bg*=1.-mix(.16,.58,dark)*(1.-smoothstep(-.05,.3,shape(p+vec2(-.07,.11))));
 bg=mix(bg,col,mix(.14,.24,dark)*exp(-max(d,0.)*6.5));
 float h=clamp(-d/.13,0.,1.);
 vec3 n=normalize(vec3(g*(1.-h),sqrt(max(1.-(1.-h)*(1.-h),.02))));
 vec3 L=normalize(vec3(-.5,.7,.6)),H=normalize(L+vec3(0.,0.,1.));
 vec3 c=col*(.62+.46*max(dot(n,L),0.));
 c+=pow(max(dot(n,H),0.),72.)*.95;
 c+=pow(1.-n.z,2.8)*mix(.45,.62,dark);
 c+=.24*(1.-smoothstep(0.,.06,abs(n.y-.55+.12*sin(n.x*4.+t*.6))))*h;
 vec2 qb=rot(angB())*(p-cenB()),qo=rot(angO())*(p-cenO())/(1.-.3*k);
 vec2 tb=rot(angB())*(look-cenB()),to=rot(angO())*(look-cenO())/(1.-.3*k);
 qb/=(1.-.3*k);tb/=(1.-.3*k);
 c=eye(c,qb,vec2(-.066,.22),.056,tb,px);c=eye(c,qb,vec2(.066,.22),.056,tb,px);c=mouth(c,qb-vec2(0.,.06),.062,px);
 c=eye(c,qo,vec2(-.17,.1),.105,to,px);c=eye(c,qo,vec2(.12,.1),.105,to,px);c=mouth(c,qo-vec2(-.03,-.1),.11,px);
 vec3 outCol=mix(c,bg,smoothstep(-px,px,d));
 float warp=smoothstep(.25,1.,zoom);
 float centerDist=length((gl_FragCoord.xy-res*.5)/min(res.x,res.y));
 float bloom=warp*warp*exp(-centerDist*2.2)*.95;
 outCol=mix(outCol,vec3(1.,.54,.14),clamp(bloom*.78,0.,1.));
 outCol+=vec3(.35,.22,.08)*warp*warp*warp*.7;
 gl_FragColor=vec4(outCol,1.);}
`;

const VERTEX_SHADER = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;

const EYES_LOGIN_CSS = `
.pp-eyes-root {
  --pp-eyes-ink: #141720;
  --pp-eyes-bg: #ece8e1;
  --pp-eyes-muted: rgba(20, 23, 32, 0.62);
  --pp-eyes-line: rgba(20, 23, 32, 0.14);
  --pp-glass-bg: linear-gradient(
    145deg,
    rgba(255, 255, 255, 0.72) 0%,
    rgba(250, 248, 245, 0.46) 52%,
    rgba(238, 242, 252, 0.54) 100%
  );
  --pp-glass-rim-top: rgba(255, 255, 255, 0.96);
  --pp-glass-rim-bottom: rgba(20, 40, 88, 0.16);
  --pp-glass-rim-side: rgba(255, 255, 255, 0.65);
  --pp-glass-thickness: rgba(164, 174, 194, 0.48);
  --pp-glass-shadow:
    0 34px 70px -20px rgba(24, 34, 62, 0.28),
    0 14px 28px -12px rgba(20, 26, 42, 0.16),
    0 7px 0 -1px var(--pp-glass-thickness),
    0 8px 18px rgba(15, 23, 42, 0.18),
    inset 0 1.5px 0 var(--pp-glass-rim-top),
    inset 0 -1.5px 0 rgba(120, 140, 180, 0.24),
    inset 1.5px 0 0 var(--pp-glass-rim-side),
    inset -1.5px 0 0 rgba(255, 255, 255, 0.32);
  --pp-well-bg: linear-gradient(
    180deg,
    rgba(222, 227, 238, 0.58) 0%,
    rgba(255, 255, 255, 0.68) 100%
  );
  --pp-well-shadow:
    inset 0 3px 8px rgba(22, 30, 52, 0.14),
    inset 0 1px 2px rgba(22, 30, 52, 0.12),
    inset 0 -1px 0 rgba(255, 255, 255, 0.88),
    0 1.5px 0 rgba(255, 255, 255, 0.85),
    0 4px 10px -4px rgba(18, 28, 52, 0.12);
  --pp-well-focus-shadow:
    inset 0 2px 6px rgba(20, 86, 232, 0.12),
    inset 0 -1px 0 rgba(255, 255, 255, 0.96),
    0 0 0 2.5px rgba(37, 99, 235, 0.42),
    0 0 24px -4px rgba(37, 99, 235, 0.36),
    0 10px 22px -10px rgba(245, 130, 32, 0.3);
  --pp-well-border: rgba(20, 30, 56, 0.16);
  --pp-well-icon: rgba(20, 28, 48, 0.52);
  --pp-chip-bg: linear-gradient(180deg, rgba(255, 255, 255, 0.72), rgba(235, 239, 248, 0.46));
  --pp-chip-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.92),
    0 2.5px 0 rgba(164, 174, 194, 0.52),
    0 6px 14px -6px rgba(18, 24, 42, 0.22);
  --pp-caustic-a: rgba(255, 255, 255, 0.55);
  --pp-caustic-b: rgba(59, 130, 246, 0.16);
  --pp-caustic-c: rgba(249, 115, 22, 0.13);
  --pp-go-bg: linear-gradient(135deg, #1b2236 0%, #101627 52%, #1d356b 100%);
  --pp-go-ink: #ffffff;
  --pp-go-lip: #080d1a;
  --pp-go-glow: rgba(37, 99, 235, 0.35);
  position: relative;
  width: 100%;
  height: 100dvh;
  min-height: 100dvh;
  overflow: hidden;
  font: 400 15px/1.65 'Alexandria', 'Cairo', system-ui, sans-serif;
  color: var(--pp-eyes-ink);
  background: var(--pp-eyes-bg);
  color-scheme: light;
  transition:
    background-color 0.58s cubic-bezier(0.22, 1, 0.36, 1),
    color 0.48s cubic-bezier(0.22, 1, 0.36, 1);
}

.pp-eyes-root.dark {
  --pp-eyes-ink: #f6f4ef;
  --pp-eyes-bg: #08080a;
  --pp-eyes-muted: rgba(242, 240, 235, 0.56);
  --pp-eyes-line: rgba(255, 255, 255, 0.12);
  --pp-glass-bg: linear-gradient(
    145deg,
    rgba(19, 20, 23, 0.84) 0%,
    rgba(10, 10, 12, 0.88) 56%,
    rgba(14, 15, 18, 0.86) 100%
  );
  --pp-glass-rim-top: rgba(255, 255, 255, 0.28);
  --pp-glass-rim-bottom: rgba(0, 0, 0, 0.72);
  --pp-glass-rim-side: rgba(255, 255, 255, 0.14);
  --pp-glass-thickness: rgba(3, 3, 4, 0.96);
  --pp-glass-shadow:
    0 40px 88px -16px rgba(0, 0, 0, 0.92),
    0 18px 34px -14px rgba(0, 0, 0, 0.72),
    0 8px 0 -1px rgba(4, 4, 5, 0.96),
    0 9px 24px rgba(0, 0, 0, 0.88),
    inset 0 1.5px 0 rgba(255, 255, 255, 0.26),
    inset 0 -1.5px 0 rgba(255, 255, 255, 0.05),
    inset 1.5px 0 0 rgba(147, 197, 253, 0.14),
    inset -1.5px 0 0 rgba(251, 146, 60, 0.14);
  --pp-well-bg: linear-gradient(
    180deg,
    #050507 0%,
    #0d0e11 100%
  );
  --pp-well-shadow:
    inset 0 4px 10px rgba(0, 0, 0, 0.82),
    inset 0 1px 2px rgba(0, 0, 0, 0.78),
    inset 0 -1px 0 rgba(255, 255, 255, 0.1),
    0 1px 0 rgba(255, 255, 255, 0.06);
  --pp-well-focus-shadow:
    inset 0 3px 9px rgba(0, 0, 0, 0.72),
    inset 0 -1px 0 rgba(147, 197, 253, 0.34),
    0 0 0 2px rgba(96, 165, 250, 0.54),
    0 0 26px -4px rgba(59, 130, 246, 0.42),
    0 8px 22px -10px rgba(249, 115, 22, 0.32);
  --pp-well-border: rgba(255, 255, 255, 0.13);
  --pp-well-icon: rgba(232, 232, 234, 0.62);
  --pp-chip-bg: linear-gradient(180deg, rgba(255, 255, 255, 0.09), rgba(255, 255, 255, 0.03));
  --pp-chip-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    0 3px 0 rgba(2, 2, 3, 0.88),
    0 8px 16px -6px rgba(0, 0, 0, 0.75);
  --pp-caustic-a: rgba(255, 255, 255, 0.11);
  --pp-caustic-b: rgba(59, 130, 246, 0.16);
  --pp-caustic-c: rgba(251, 146, 60, 0.13);
  --pp-go-bg: linear-gradient(135deg, #2563eb 0%, #1d4ed8 46%, #ea580c 118%);
  --pp-go-ink: #ffffff;
  --pp-go-lip: #0c1f57;
  --pp-go-glow: rgba(37, 99, 235, 0.46);
  color-scheme: dark;
}

/* Smooth radial theme-switch ripple */
.pp-eyes-theme-wave {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2;
  opacity: 0;
  background: radial-gradient(
    circle at var(--tw-x, 50%) var(--tw-y, 82%),
    rgba(255, 255, 255, 0.24) 0%,
    rgba(255, 255, 255, 0.08) 28%,
    transparent 62%
  );
}
.pp-eyes-theme-wave.is-to-dark {
  background: radial-gradient(
    circle at var(--tw-x, 50%) var(--tw-y, 82%),
    rgba(12, 12, 16, 0.55) 0%,
    rgba(8, 8, 10, 0.24) 32%,
    transparent 68%
  );
}
.pp-eyes-theme-wave.is-active {
  animation: ppThemeWave 0.72s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
@keyframes ppThemeWave {
  0% {
    opacity: 0.95;
    clip-path: circle(0% at var(--tw-x, 50%) var(--tw-y, 82%));
  }
  70% {
    opacity: 0.45;
  }
  100% {
    opacity: 0;
    clip-path: circle(150% at var(--tw-x, 50%) var(--tw-y, 82%));
  }
}

.pp-eyes-root.away {
  position: fixed;
  inset: 0;
  z-index: 2500;
  transition: opacity 0.42s cubic-bezier(0.22, 1, 0.36, 1);
}
.pp-eyes-root.is-exiting {
  opacity: 0;
  pointer-events: none;
}

.pp-eyes-canvas {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  touch-action: none;
  z-index: 0;
  display: block;
}

.pp-eyes-ambient-rim {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 1;
  background:
    radial-gradient(620px 440px at 14% 50%, rgba(37, 99, 235, 0.14), transparent 72%),
    radial-gradient(520px 420px at 84% 78%, rgba(249, 115, 22, 0.12), transparent 72%);
  opacity: 0.45;
  transition: opacity 0.5s ease;
}
.pp-eyes-root.dark .pp-eyes-ambient-rim {
  opacity: 0;
}

.pp-eyes-fallback {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 0;
  padding-inline-start: 400px;
}

.pp-eyes-pwa {
  position: fixed;
  top: max(14px, env(safe-area-inset-top, 14px));
  inset-inline-end: max(14px, env(safe-area-inset-right, 14px));
  z-index: 12;
  transition: opacity 0.45s ease, transform 0.45s ease;
}

/* 3D Perspective Stage hosting the floating liquid-glass credential slab */
.pp-eyes-stage {
  position: fixed;
  inset-inline-start: clamp(14px, 5vw, 76px);
  top: 50%;
  translate: 0 -50%;
  width: min(392px, calc(100% - 28px));
  perspective: 1250px;
  perspective-origin: 50% 45%;
  z-index: 10;
  transition:
    opacity 0.62s cubic-bezier(0.22, 1, 0.36, 1),
    filter 0.62s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.72s cubic-bezier(0.32, 0, 0.2, 1),
    visibility 0.62s;
}

.pp-eyes-form {
  --rx: 0deg;
  --ry: 0deg;
  --mx: 28%;
  --my: 18%;
  position: relative;
  width: 100%;
  padding: 32px 28px 26px;
  border-radius: 30px;
  background: var(--pp-glass-bg);
  backdrop-filter: blur(34px) saturate(1.75) brightness(1.04);
  -webkit-backdrop-filter: blur(34px) saturate(1.75) brightness(1.04);
  border: 1px solid rgba(255, 255, 255, 0.26);
  box-shadow: var(--pp-glass-shadow);
  display: grid;
  gap: 13px;
  transform-style: preserve-3d;
  transform: rotateX(var(--rx)) rotateY(var(--ry));
  transition:
    transform 0.18s ease-out,
    box-shadow 0.55s cubic-bezier(0.22, 1, 0.36, 1),
    background 0.55s cubic-bezier(0.22, 1, 0.36, 1),
    border-color 0.55s cubic-bezier(0.22, 1, 0.36, 1);
  isolation: isolate;
}
.pp-eyes-root:not(.dark) .pp-eyes-form {
  border-color: rgba(255, 255, 255, 0.85);
}

/* Liquid caustic specular glare reacting to cursor */
.pp-eyes-form::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  z-index: 0;
  background:
    radial-gradient(280px circle at var(--mx) var(--my), var(--pp-caustic-a), transparent 62%),
    radial-gradient(220px circle at 85% 92%, var(--pp-caustic-c), transparent 68%),
    radial-gradient(240px circle at 12% 8%, var(--pp-caustic-b), transparent 66%),
    linear-gradient(125deg, rgba(255, 255, 255, 0.22) 0%, transparent 32%, transparent 68%, rgba(255, 255, 255, 0.1) 100%);
  opacity: 0.9;
}

/* Refractive iridescent prism edge highlight */
.pp-eyes-form::after {
  content: "";
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  padding: 1.5px;
  pointer-events: none;
  z-index: 0;
  background: linear-gradient(
    130deg,
    rgba(255, 255, 255, 0.72) 0%,
    rgba(96, 165, 250, 0.45) 26%,
    rgba(255, 255, 255, 0.08) 52%,
    rgba(251, 146, 60, 0.5) 78%,
    rgba(255, 255, 255, 0.55) 100%
  );
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  opacity: 0.72;
  animation: ppGlassPrism 9s linear infinite;
}
.pp-eyes-root.is-held .pp-eyes-form::after {
  animation-play-state: paused;
}

.pp-eyes-form > * {
  position: relative;
  z-index: 1;
}

.pp-eyes-brand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  transform: translateZ(26px);
}
.pp-eyes-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  letter-spacing: 0.02em;
  direction: ltr;
  font-size: 14.5px;
  padding: 5px 12px 5px 8px;
  border-radius: 999px;
  background: var(--pp-chip-bg);
  border: 1px solid var(--pp-eyes-line);
  box-shadow: var(--pp-chip-shadow);
}
.pp-eyes-brand-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.pp-eyes-dot-pause {
  width: 5px;
  height: 13px;
  border-radius: 99px;
  background: linear-gradient(180deg, #60a5fa, #1d4ed8);
  box-shadow: 0 0 8px rgba(59, 130, 246, 0.6);
}
.pp-eyes-dot-play {
  width: 0;
  height: 0;
  border-top: 6px solid transparent;
  border-bottom: 6px solid transparent;
  border-left: 10px solid #fb923c;
  filter: drop-shadow(0 0 6px rgba(249, 115, 22, 0.65));
}

.pp-eyes-title {
  font-weight: 300;
  font-size: 31px;
  line-height: 1.24;
  margin: 4px 0 0;
  letter-spacing: -0.02em;
  text-wrap: balance;
  transform: translateZ(22px);
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.2);
}
.pp-eyes-root.dark .pp-eyes-title {
  text-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
}

.pp-eyes-subtitle {
  margin: -6px 0 4px;
  font-size: 13px;
  color: var(--pp-eyes-muted);
  transform: translateZ(16px);
}

/* Sculpted 3D Glass Credential Input Group */
.pp-eyes-inputs-deck {
  display: grid;
  gap: 12px;
  transform: translateZ(18px);
  transform-style: preserve-3d;
}

.pp-eyes-field-3d {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 17px;
  background: var(--pp-well-bg);
  border: 1px solid var(--pp-well-border);
  box-shadow: var(--pp-well-shadow);
  backdrop-filter: blur(18px) saturate(1.4);
  -webkit-backdrop-filter: blur(18px) saturate(1.4);
  transition:
    transform 0.24s cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 0.24s ease,
    border-color 0.24s ease,
    background 0.24s ease;
  overflow: hidden;
}
.pp-eyes-field-3d::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.08) 0%,
    transparent 34%,
    transparent 76%,
    rgba(255, 255, 255, 0.14) 100%
  );
  opacity: 0.7;
}
.pp-eyes-root:not(.dark) .pp-eyes-field-3d::before {
  background: linear-gradient(
    180deg,
    rgba(15, 23, 42, 0.04) 0%,
    transparent 38%,
    rgba(255, 255, 255, 0.52) 100%
  );
}
.pp-eyes-field-3d:hover {
  border-color: rgba(96, 165, 250, 0.42);
}
.pp-eyes-field-3d:focus-within {
  transform: translateZ(8px) translateY(-1px);
  border-color: rgba(96, 165, 250, 0.78);
  box-shadow: var(--pp-well-focus-shadow);
}

.pp-eyes-field-icon {
  position: absolute;
  inset-inline-start: 14px;
  top: 50%;
  translate: 0 -50%;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  color: var(--pp-well-icon);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2), 0 2px 6px rgba(0, 0, 0, 0.16);
  pointer-events: none;
  z-index: 2;
  transition: color 0.22s ease, background 0.22s ease, border-color 0.22s ease, box-shadow 0.22s ease;
}
.pp-eyes-root:not(.dark) .pp-eyes-field-icon {
  background: rgba(255, 255, 255, 0.68);
  border-color: rgba(20, 30, 56, 0.12);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.95), 0 2px 5px rgba(20, 30, 56, 0.08);
}
.pp-eyes-field-3d:focus-within .pp-eyes-field-icon {
  color: #60a5fa;
  border-color: rgba(96, 165, 250, 0.5);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 0 14px rgba(59, 130, 246, 0.42);
}
.pp-eyes-root:not(.dark) .pp-eyes-field-3d:focus-within .pp-eyes-field-icon {
  color: #1d4ed8;
  background: rgba(219, 234, 254, 0.78);
}

.pp-eyes-root .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input {
  position: relative;
  z-index: 1;
  width: 100%;
  font: inherit;
  font-size: 14.5px;
  font-weight: 500;
  color: #141720 !important;
  caret-color: #141720;
  background: transparent !important;
  background-color: transparent !important;
  border: 0;
  border-radius: 17px;
  padding: 15px 16px 15px 52px;
  min-height: 54px;
  letter-spacing: 0.01em;
  color-scheme: light;
  transition: color 0.45s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.45s cubic-bezier(0.22, 1, 0.36, 1) !important;
}
.pp-eyes-root.dark .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input {
  color: #f6f4ef !important;
  caret-color: #f6f4ef !important;
  background: #0a0b0d !important;
  background-color: #0a0b0d !important;
  color-scheme: dark !important;
}
.pp-eyes-root[dir="rtl"] .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input {
  padding: 15px 52px 15px 16px;
}
.pp-eyes-root .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input.has-eye {
  padding-right: 50px;
}
.pp-eyes-root[dir="rtl"] .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input.has-eye {
  padding-right: 52px;
  padding-left: 50px;
}
.pp-eyes-root .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input::placeholder {
  color: var(--pp-eyes-muted) !important;
  font-weight: 400;
  opacity: 1;
}
.pp-eyes-root.dark .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input::placeholder {
  color: rgba(242, 240, 235, 0.52) !important;
}
.pp-eyes-root .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:focus,
.pp-eyes-root .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:focus-visible {
  outline: none !important;
  outline-offset: 0 !important;
}
/* Bulletproof autofill override so Chrome/Edge/Safari never paint a white box in dark mode */
.pp-eyes-root.dark .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:-webkit-autofill,
.pp-eyes-root.dark .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:-webkit-autofill:hover,
.pp-eyes-root.dark .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:-webkit-autofill:focus,
.pp-eyes-root.dark .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:-webkit-autofill:active {
  -webkit-box-shadow: 0 0 0 1000px #0a0b0d inset !important;
  box-shadow: 0 0 0 1000px #0a0b0d inset !important;
  -webkit-text-fill-color: #f6f4ef !important;
  background-color: #0a0b0d !important;
  caret-color: #f6f4ef !important;
  color-scheme: dark !important;
}
.pp-eyes-root:not(.dark) .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:-webkit-autofill,
.pp-eyes-root:not(.dark) .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:-webkit-autofill:hover,
.pp-eyes-root:not(.dark) .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:-webkit-autofill:focus,
.pp-eyes-root:not(.dark) .pp-eyes-form .pp-eyes-field-3d input.pp-eyes-input:-webkit-autofill:active {
  -webkit-box-shadow: 0 0 0 1000px #f4f7fc inset !important;
  box-shadow: 0 0 0 1000px #f4f7fc inset !important;
  -webkit-text-fill-color: #141720 !important;
  background-color: #f4f7fc !important;
  caret-color: #141720 !important;
}

.pp-eyes-eye {
  position: absolute;
  inset-inline-end: 8px;
  top: 50%;
  translate: 0 -50%;
  z-index: 2;
  border: 1px solid var(--pp-eyes-line);
  background: var(--pp-chip-bg);
  color: var(--pp-well-icon);
  min-width: 36px;
  min-height: 36px;
  display: grid;
  place-items: center;
  cursor: pointer;
  border-radius: 11px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 2px 6px rgba(0, 0, 0, 0.14);
  transition: color 0.2s ease, transform 0.18s ease, border-color 0.2s ease;
}
.pp-eyes-eye:hover {
  color: var(--pp-eyes-ink);
  border-color: rgba(96, 165, 250, 0.46);
  transform: scale(1.04);
}
.pp-eyes-eye:active {
  transform: scale(0.95);
}

/* Extruded 3D Beveled Liquid-Glass Submit Button */
.pp-eyes-go {
  position: relative;
  overflow: hidden;
  margin-top: 6px;
  min-height: 56px;
  border-radius: 17px;
  background: var(--pp-go-bg);
  color: var(--pp-go-ink);
  font: inherit;
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.01em;
  border: 1px solid rgba(255, 255, 255, 0.28);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  transform: translateZ(24px);
  box-shadow:
    inset 0 1.5px 0 rgba(255, 255, 255, 0.42),
    inset 0 -2px 0 rgba(0, 0, 0, 0.25),
    0 5px 0 var(--pp-go-lip),
    0 14px 30px -8px var(--pp-go-glow),
    0 8px 18px rgba(0, 0, 0, 0.34);
  transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.16s ease, filter 0.2s ease;
}
.pp-eyes-go::before {
  content: "";
  position: absolute;
  inset: 1px 1px 48% 1px;
  border-radius: 15px 15px 10px 10px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.32), rgba(255, 255, 255, 0.02));
  pointer-events: none;
}
.pp-eyes-go::after {
  content: "";
  position: absolute;
  top: -20%;
  bottom: -20%;
  left: -40%;
  width: 45%;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.38), transparent);
  transform: skewX(-22deg) translateX(-100%);
  pointer-events: none;
  transition: transform 0.65s cubic-bezier(0.22, 1, 0.36, 1);
}
.pp-eyes-go:hover:not(:disabled) {
  transform: translateZ(28px) translateY(-2px);
  filter: brightness(1.06);
  box-shadow:
    inset 0 1.5px 0 rgba(255, 255, 255, 0.5),
    inset 0 -2px 0 rgba(0, 0, 0, 0.22),
    0 7px 0 var(--pp-go-lip),
    0 20px 36px -8px var(--pp-go-glow),
    0 12px 24px rgba(0, 0, 0, 0.38);
}
.pp-eyes-go:hover:not(:disabled)::after {
  transform: skewX(-22deg) translateX(460%);
}
.pp-eyes-go:active:not(:disabled) {
  transform: translateZ(18px) translateY(3px);
  box-shadow:
    inset 0 2px 4px rgba(0, 0, 0, 0.3),
    0 2px 0 var(--pp-go-lip),
    0 6px 14px -4px var(--pp-go-glow);
}
.pp-eyes-go:disabled {
  opacity: 0.72;
  cursor: wait;
}
.pp-eyes-go:focus-visible,
.pp-eyes-btn:focus-visible,
.pp-eyes-eye:focus-visible {
  outline: 2px solid #60a5fa;
  outline-offset: 2px;
}

.pp-eyes-btn {
  font: inherit;
  color: inherit;
  cursor: pointer;
  border: 0;
  background: none;
  min-height: 40px;
  padding: 0 10px;
  white-space: nowrap;
}
.pp-eyes-link {
  justify-self: start;
  font-size: 12.5px;
  color: var(--pp-eyes-muted);
  min-height: 30px;
  padding: 0 2px;
  margin-top: -4px;
  transform: translateZ(12px);
}
.pp-eyes-link:hover {
  color: var(--pp-eyes-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.pp-eyes-msg {
  font-size: 13px;
  min-height: 1.2em;
  margin: -2px 0 0;
  line-height: 1.5;
  transform: translateZ(14px);
}
.pp-eyes-msg.is-error {
  color: #dc2626;
  font-weight: 600;
}
.pp-eyes-root.dark .pp-eyes-msg.is-error {
  color: #fca5a5;
}
.pp-eyes-msg.is-success {
  color: #15803d;
  font-weight: 600;
}
.pp-eyes-root.dark .pp-eyes-msg.is-success {
  color: #86efac;
}

/* Tactile 3D Glass Bottom Controls Row */
.pp-eyes-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--pp-eyes-line);
  transform: translateZ(16px);
}
.pp-eyes-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 38px;
  padding: 0 12px;
  border-radius: 12px;
  border: 1px solid var(--pp-eyes-line);
  background: var(--pp-chip-bg);
  color: var(--pp-eyes-ink);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: var(--pp-chip-shadow);
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.2s ease;
}
.pp-eyes-chip:hover {
  border-color: rgba(96, 165, 250, 0.48);
  transform: translateY(-1px);
}
.pp-eyes-chip:active {
  transform: translateY(1.5px);
}
.pp-eyes-chip.is-icon {
  min-width: 40px;
  padding: 0 10px;
}

/* ============================================================================
   ENHANCED CINEMATIC LOGIN INTRO TRANSITION
   ============================================================================ */
.pp-eyes-root.away .pp-eyes-stage {
  opacity: 0;
  filter: blur(18px);
  transform: scale(0.84) rotateX(12deg) translateZ(-140px);
  pointer-events: none;
  visibility: hidden;
}
.pp-eyes-root.away .pp-eyes-pwa {
  opacity: 0;
  transform: translateY(-12px) scale(0.92);
  pointer-events: none;
}

/* Cinema letterbox bars with hairline luminous orange-to-blue edge */
.pp-eyes-bar {
  position: fixed;
  inset: 0 0 auto;
  height: 11.5vh;
  background: linear-gradient(180deg, #020308 0%, #070911 100%);
  translate: 0 -100%;
  transition: translate 0.72s cubic-bezier(0.7, 0, 0.2, 1);
  pointer-events: none;
  z-index: 25;
}
.pp-eyes-bar::after {
  content: "";
  position: absolute;
  inset: auto 0 0;
  height: 1.5px;
  background: linear-gradient(90deg, transparent 5%, #2563eb 34%, #ffffff 50%, #f97316 66%, transparent 95%);
  opacity: 0.78;
}
.pp-eyes-bar.is-bottom {
  inset: auto 0 0;
  translate: 0 100%;
  background: linear-gradient(0deg, #020308 0%, #070911 100%);
}
.pp-eyes-bar.is-bottom::after {
  inset: 0 0 auto;
}
.pp-eyes-root.away .pp-eyes-bar {
  translate: 0 0;
}

/* Anamorphic horizontal light flare sweep */
.pp-eyes-flare {
  position: fixed;
  top: 50%;
  left: 50%;
  width: 140vw;
  height: 12px;
  translate: -50% -50%;
  z-index: 24;
  pointer-events: none;
  opacity: 0;
  background: radial-gradient(
    ellipse 50% 100% at 50% 50%,
    rgba(255, 255, 255, 0.95) 0%,
    rgba(251, 146, 60, 0.85) 24%,
    rgba(59, 130, 246, 0.65) 56%,
    transparent 76%
  );
  filter: blur(8px);
  transform: scaleX(0.1);
}
.pp-eyes-root.away .pp-eyes-flare {
  animation: ppAnamorphicFlare 1.25s 0.42s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

/* Radial portal shockwave ring expanding from scene center */
.pp-eyes-shockwave {
  position: fixed;
  top: 50%;
  left: 50%;
  width: 180px;
  height: 180px;
  translate: -50% -50%;
  border-radius: 50%;
  border: 2px solid rgba(251, 146, 60, 0.72);
  box-shadow: 0 0 40px rgba(249, 115, 22, 0.55), inset 0 0 28px rgba(59, 130, 246, 0.4);
  z-index: 23;
  pointer-events: none;
  opacity: 0;
  transform: scale(0.2);
}
.pp-eyes-root.away .pp-eyes-shockwave {
  animation: ppPortalWave 1.1s 0.65s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

/* Luminous multi-layer radial iris welcome reveal */
.pp-eyes-hello {
  position: fixed;
  inset: 0;
  z-index: 30;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 14px;
  text-align: center;
  padding: 28px;
  color: #fff;
  background:
    radial-gradient(circle at 50% 42%, #ff9d3b 0%, #f07613 38%, #c94c09 78%, #8f2d06 100%);
  opacity: 0;
  visibility: hidden;
  clip-path: circle(0 at 50% 50%);
  transition:
    opacity 0.45s ease,
    clip-path 0.78s cubic-bezier(0.7, 0, 0.2, 1),
    visibility 0.78s;
}
.pp-eyes-hello::before {
  content: "";
  position: absolute;
  inset: -15%;
  pointer-events: none;
  background:
    radial-gradient(circle at 30% 28%, rgba(255, 255, 255, 0.24), transparent 44%),
    radial-gradient(circle at 75% 75%, rgba(37, 99, 235, 0.28), transparent 48%);
}
.pp-eyes-hello.on {
  opacity: 1;
  visibility: visible;
  clip-path: circle(155% at 50% 50%);
}
.pp-eyes-hello.fade {
  opacity: 1;
  transform: none;
}

.pp-eyes-hello-mark {
  position: relative;
  width: 68px;
  height: 68px;
  border-radius: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border: 1.5px solid rgba(255, 255, 255, 0.5);
  box-shadow:
    inset 0 1.5px 0 rgba(255, 255, 255, 0.65),
    0 16px 36px rgba(90, 26, 0, 0.35);
  transform: scale(0.7) translateY(16px);
  opacity: 0;
}
.pp-eyes-hello.on .pp-eyes-hello-mark {
  animation: ppHelloRise 0.58s 0.16s cubic-bezier(0.2, 0.9, 0.25, 1) forwards;
}
.pp-eyes-hello-mark .m-pause {
  width: 8px;
  height: 28px;
  border-radius: 99px;
  background: #ffffff;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.2);
}
.pp-eyes-hello-mark .m-play {
  width: 0;
  height: 0;
  border-top: 13px solid transparent;
  border-bottom: 13px solid transparent;
  border-left: 22px solid #ffffff;
  filter: drop-shadow(0 2px 10px rgba(0, 0, 0, 0.2));
}

.pp-eyes-hello h2 {
  position: relative;
  font-weight: 300;
  font-size: clamp(28px, 5vw, 48px);
  line-height: 1.25;
  margin: 0;
  letter-spacing: -0.02em;
  text-wrap: balance;
  text-shadow: 0 6px 26px rgba(102, 32, 0, 0.35);
  transform: translateY(18px);
  opacity: 0;
}
.pp-eyes-hello.on h2 {
  animation: ppHelloRise 0.62s 0.24s cubic-bezier(0.2, 0.9, 0.25, 1) forwards;
}
.pp-eyes-hello-sub {
  position: relative;
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: rgba(255, 255, 255, 0.9);
  transform: translateY(14px);
  opacity: 0;
}
.pp-eyes-hello.on .pp-eyes-hello-sub {
  animation: ppHelloRise 0.56s 0.34s cubic-bezier(0.2, 0.9, 0.25, 1) forwards;
}

@keyframes ppGlassPrism {
  0% { filter: hue-rotate(0deg); }
  50% { filter: hue-rotate(16deg); }
  100% { filter: hue-rotate(0deg); }
}
@keyframes ppAnamorphicFlare {
  0% { opacity: 0; transform: scaleX(0.1) scaleY(0.7); }
  38% { opacity: 0.95; transform: scaleX(1.15) scaleY(2.2); }
  100% { opacity: 0; transform: scaleX(1.6) scaleY(0.5); }
}
@keyframes ppPortalWave {
  0% { opacity: 0; transform: scale(0.2); }
  25% { opacity: 0.9; }
  100% { opacity: 0; transform: scale(8.5); }
}
@keyframes ppHelloRise {
  to {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

@media (max-width: 820px) {
  .pp-eyes-stage {
    top: auto;
    bottom: calc(12px + env(safe-area-inset-bottom, 0px));
    translate: none;
    width: calc(100% - 24px);
    inset-inline-start: 12px;
  }
  .pp-eyes-form {
    padding: 20px 18px 16px;
    gap: 10px;
    border-radius: 24px;
    transform: none !important;
  }
  .pp-eyes-title,
  .pp-eyes-brand-row {
    display: none;
  }
  .pp-eyes-fallback {
    padding-inline-start: 0;
    padding-bottom: 260px;
  }
  .pp-eyes-input {
    min-height: 48px;
    padding-top: 12px;
    padding-bottom: 12px;
  }
  .pp-eyes-go {
    min-height: 50px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pp-eyes-stage,
  .pp-eyes-form,
  .pp-eyes-bar,
  .pp-eyes-hello {
    transition-duration: 0.2s;
  }
  .pp-eyes-form {
    transform: none !important;
  }
  .pp-eyes-form::after,
  .pp-eyes-theme-wave,
  .pp-eyes-root.away .pp-eyes-flare,
  .pp-eyes-root.away .pp-eyes-shockwave {
    animation: none !important;
    opacity: 0;
  }
}
`;

export function LoginView({
  auth,
  dark,
  setDark,
  lang,
  setLang,
  text,
  busy,
  authError,
  setAuthError,
  ownerName,
  setOwnerName,
  loginEmail,
  setLoginEmail,
  localPassword,
  setLocalPassword,
  signupSent,
  entering = false,
  onEnterComplete,
  onSignIn,
  onSignUp,
  onLogout,
  notify,
}: LoginViewProps) {
  const isAr = lang === "ar";
  const [subMode, setSubMode] = useState<CardSubMode>("login");
  const [held, setHeld] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [helloOn, setHelloOn] = useState(false);
  const [helloFading, setHelloFading] = useState(false);
  const [webglReady, setWebglReady] = useState(true);
  const [localMsg, setLocalMsg] = useState<{
    kind: "error" | "info" | "success";
    text: string;
  } | null>(null);
  const [resetEmail, setResetEmail] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [themeWave, setThemeWave] = useState<{ key: number; x: number; y: number; toDark: boolean } | null>(null);
  const themeWaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (themeWaveTimerRef.current) window.clearTimeout(themeWaveTimerRef.current);
    };
  }, []);

  const handleToggleTheme = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement> | { currentTarget: HTMLButtonElement }) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = Math.round(rect.left + rect.width / 2);
      const y = Math.round(rect.top + rect.height / 2);
      const toDark = !dark;
      if (!animRef.current.still) {
        if (themeWaveTimerRef.current) window.clearTimeout(themeWaveTimerRef.current);
        setThemeWave({ key: Date.now(), x, y, toDark });
        themeWaveTimerRef.current = window.setTimeout(() => setThemeWave(null), 760);
      }
      setDark((prev) => !prev);
    },
    [dark, setDark],
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const pwInputRef = useRef<HTMLInputElement | null>(null);
  const onEnterCompleteRef = useRef(onEnterComplete);
  onEnterCompleteRef.current = onEnterComplete;

  // Mutable animation state consumed by WebGL requestAnimationFrame loop without re-renders
  const animRef = useRef({
    k: 0,
    pulse: 0,
    dark: dark ? 1 : 0,
    held: false,
    darkTarget: dark ? 1 : 0,
    en: !isAr,
    clock: 0,
    last: 0,
    lx: 0,
    ly: 0,
    pointer: null as [number, number] | null,
    caret: null as [number, number] | null,
    sad: 0,
    sadT: 0,
    enter: -1,
    pwFocused: false,
    hy: [0, 0] as [number, number],
    hv: [0, 0] as [number, number],
    center: [0, 0] as [number, number],
    scale: 200,
    W: 1280,
    H: 720,
    D: 1,
    helloFired: false,
    fadeFired: false,
    doneFired: false,
    still: false,
  });

  useEffect(() => {
    animRef.current.darkTarget = dark ? 1 : 0;
  }, [dark]);

  useEffect(() => {
    animRef.current.held = held;
  }, [held]);

  useEffect(() => {
    animRef.current.en = !isAr;
  }, [isAr]);

  useEffect(() => {
    if (auth !== "signedout") setSubMode("login");
  }, [auth]);

  const hop = useCallback((a: number, b = a) => {
    animRef.current.hv[0] += a;
    animRef.current.hv[1] += b;
  }, []);

  const triggerSadAndShake = useCallback(() => {
    animRef.current.sadT = 1.8;
    animRef.current.pulse = 1;
    try {
      formRef.current?.animate?.(
        [
          { transform: "translateX(-10px) rotateY(-4deg)" },
          { transform: "translateX(10px) rotateY(4deg)" },
          { transform: "translateX(-5px)" },
          { transform: "none" },
        ],
        340,
      );
    } catch {
      // ignore if Web Animations API is unavailable
    }
  }, []);

  useEffect(() => {
    if (authError) triggerSadAndShake();
  }, [authError, triggerSadAndShake]);

  // Subtle realistic 3D card tilt + liquid specular hotspot tracking
  const handleCardPointerMove = useCallback((e: ReactPointerEvent<HTMLFormElement>) => {
    const el = formRef.current;
    if (!el || animRef.current.still || entering) return;
    if (typeof window !== "undefined" && window.innerWidth <= 820) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    const ry = (px - 0.5) * 9.5;
    const rx = (0.5 - py) * 8.5;
    el.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
    el.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
    el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
  }, [entering]);

  const handleCardPointerLeave = useCallback(() => {
    const el = formRef.current;
    if (!el) return;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--mx", "28%");
    el.style.setProperty("--my", "18%");
  }, []);

  // Trigger enhanced cinematic dive-in sequence once parent signals authenticated login success
  useEffect(() => {
    const s = animRef.current;
    if (!entering) {
      s.enter = -1;
      s.helloFired = false;
      s.fadeFired = false;
      s.doneFired = false;
      setHelloOn(false);
      setHelloFading(false);
      return;
    }
    try {
      (document.activeElement as HTMLElement | null)?.blur?.();
    } catch {
      // ignore
    }
    s.caret = null;
    s.pointer = null;
    s.pwFocused = false;
    s.held = true;
    setHeld(true);
    s.enter = s.still ? 2.0 : 0;
    s.helloFired = false;
    s.fadeFired = false;
    s.doneFired = false;
    handleCardPointerLeave();
    hop(0.055, 0.03);
    const tHop = window.setTimeout(() => hop(0.03, 0.065), 320);

    // Fallback timers ensure transition always completes even if WebGL is unavailable
    const tHello = window.setTimeout(() => {
      if (!s.helloFired) {
        s.helloFired = true;
        setHelloOn(true);
      }
    }, s.still ? 60 : 1680);
    const tFade = window.setTimeout(() => {
      if (!s.fadeFired) {
        s.fadeFired = true;
        setHelloFading(true);
      }
    }, s.still ? 320 : 2420);
    const tDone = window.setTimeout(() => {
      if (!s.doneFired) {
        s.doneFired = true;
        onEnterCompleteRef.current?.();
      }
    }, s.still ? 540 : 2840);

    return () => {
      window.clearTimeout(tHop);
      window.clearTimeout(tHello);
      window.clearTimeout(tFade);
      window.clearTimeout(tDone);
    };
  }, [entering, hop, handleCardPointerLeave]);

  // WebGL setup & loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const s = animRef.current;
    s.still =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const stage = stageRef.current;
      const D = Math.min(window.devicePixelRatio || 1, 1.5);
      const W = window.innerWidth;
      const H = window.innerHeight;
      canvas.width = Math.max(1, Math.round(W * D));
      canvas.height = Math.max(1, Math.round(H * D));
      const r = stage?.getBoundingClientRect();
      let cx = W / 2;
      let cy = H / 2;
      let w = W;
      let h = H;
      if (r && r.width > 0) {
        if (W > 820) {
          const left = r.left < W / 2;
          w = left ? Math.max(180, W - r.right) : Math.max(180, r.left);
          cx = left ? r.right + w / 2 : w / 2;
          cy = H / 2;
          h = H;
        } else {
          w = W;
          h = Math.max(160, r.top);
          cx = W / 2;
          cy = h / 2;
        }
      }
      s.W = W;
      s.H = H;
      s.D = D;
      s.center = [cx * D, (H - cy) * D];
      s.scale = Math.max(40, Math.min(w / 2.1, h / 1.9) * D);
    };

    const toScene = (px: number, py: number): [number, number] => [
      (px * s.D - s.center[0]) / s.scale,
      ((s.H - py) * s.D - s.center[1]) / s.scale,
    ];

    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext("webgl", { alpha: false, antialias: true });
    } catch {
      gl = null;
    }

    if (!gl) {
      setWebglReady(false);
      resize();
      window.addEventListener("resize", resize);
      return () => window.removeEventListener("resize", resize);
    }

    const program = gl.createProgram();
    if (!program) {
      setWebglReady(false);
      return;
    }

    const compileShader = (type: number, source: string) => {
      const sh = gl!.createShader(type);
      if (!sh) return null;
      gl!.shaderSource(sh, source);
      gl!.compileShader(sh);
      if (!gl!.getShaderParameter(sh, gl!.COMPILE_STATUS)) {
        gl!.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compileShader(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) {
      setWebglReady(false);
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      setWebglReady(false);
      return;
    }

    gl.useProgram(program);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const U: Record<string, WebGLUniformLocation | null> = {};
    for (const n of [
      "res",
      "center",
      "scale",
      "t",
      "k",
      "pulse",
      "dark",
      "zoom",
      "shut",
      "sad",
      "roll",
      "look",
      "hop",
    ]) {
      U[n] = gl.getUniformLocation(program, n);
    }

    setWebglReady(true);
    resize();

    const onPointerMove = (e: PointerEvent) => {
      if (s.enter >= 0) return;
      s.pointer = toScene(e.clientX, e.clientY);
      s.caret = null;
    };
    const onCanvasDown = (e: PointerEvent) => {
      if (s.enter >= 0) return;
      s.pointer = toScene(e.clientX, e.clientY);
      s.pulse = 1;
      if (s.pointer[0] < -0.25) hop(0.035, 0);
      else hop(0, 0.035);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    canvas.addEventListener("pointerdown", onCanvasDown);
    window.addEventListener("resize", resize);

    let rafId = 0;
    let alive = true;
    const render = (ms: number) => {
      if (!alive || !gl) return;
      const dt = s.last ? Math.min(0.05, Math.max(0.001, (ms - s.last) / 1000)) : 0.016;
      s.last = ms;
      s.clock += dt;
      const pw = s.pwFocused || document.activeElement === pwInputRef.current;
      const t = s.still ? 0 : ms / 1000;
      const fluid = !s.held && !s.still && !pw && s.enter < 0 && s.clock % 16 > 12;
      s.k += ((fluid ? 1 : 0) - s.k) * Math.min(1, dt * 1.8);
      s.pulse *= Math.exp(-dt * 3);
      s.dark += (s.darkTarget - s.dark) * (1 - Math.exp(-dt * 4.2));
      s.sadT = Math.max(0, s.sadT - dt);
      s.sad += ((s.sadT > 0 ? 1 : 0) - s.sad) * 0.2;
      for (let i = 0; i < 2; i++) {
        s.hv[i] += -s.hy[i] * 0.09;
        s.hv[i] *= 0.9;
        s.hy[i] += s.hv[i];
      }
      const goal: [number, number] =
        s.caret || s.pointer || [Math.sin(t * 0.7) * 1.2, Math.sin(t * 1.1) * 0.5];
      s.lx += (goal[0] - s.lx) * 0.14;
      s.ly += (goal[1] - s.ly) * 0.14;

      let zoom = 0;
      let roll = 0;
      if (s.enter >= 0) {
        s.enter += dt;
        zoom = Math.min(1, Math.max(0, (s.enter - 0.58) / 1.28));
        roll = s.still ? 0 : Math.sin(zoom * Math.PI) * 0.14;
        if (s.enter > 1.68 && !s.helloFired) {
          s.helloFired = true;
          setHelloOn(true);
        }
        if (s.enter > 2.42 && !s.fadeFired) {
          s.fadeFired = true;
          setHelloFading(true);
        }
        if (s.enter > 2.84 && !s.doneFired) {
          s.doneFired = true;
          onEnterCompleteRef.current?.();
        }
      }

      const blink = t % 3.7 < 0.12 && s.enter < 0;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(U["res"]!, canvas.width, canvas.height);
      gl.uniform2f(U["center"]!, s.center[0], s.center[1]);
      gl.uniform1f(U["scale"]!, s.scale);
      gl.uniform1f(U["t"]!, t);
      gl.uniform1f(U["k"]!, s.k);
      gl.uniform1f(U["pulse"]!, s.pulse);
      gl.uniform1f(U["dark"]!, s.dark);
      gl.uniform1f(U["zoom"]!, s.still ? 0 : zoom);
      gl.uniform1f(U["shut"]!, pw || blink ? 1 : 0);
      gl.uniform1f(U["sad"]!, s.sad);
      gl.uniform1f(U["roll"]!, roll);
      gl.uniform2f(U["look"]!, s.lx, s.ly);
      gl.uniform2f(U["hop"]!, s.hy[0], s.hy[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      alive = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", onCanvasDown);
      window.removeEventListener("resize", resize);
      try {
        gl?.deleteBuffer(buf);
        gl?.deleteProgram(program);
        gl?.deleteShader(vs);
        gl?.deleteShader(fs);
      } catch {
        // ignore cleanup errors
      }
    };
  }, [hop]);

  const handleFormInput = (e: FormEvent<HTMLFormElement>) => {
    const target = e.target as HTMLInputElement | null;
    if (!target || animRef.current.enter >= 0) return;
    const s = animRef.current;
    s.pulse = Math.min(1, s.pulse + 0.25);
    hop(0.008, 0.008);
    const r = target.getBoundingClientRect();
    const n = Math.min(r.width / 2, (target.value?.length || 0) * 5);
    const px = r.left + r.width / 2 + (isAr ? -n : n);
    const py = r.top + r.height / 2;
    s.caret = [(px * s.D - s.center[0]) / s.scale, ((s.H - py) * s.D - s.center[1]) / s.scale];
  };

  const handleLoginSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (entering) return;
    setLocalMsg(null);
    setAuthError(null);
    if (!loginEmail.trim() || !localPassword) {
      setLocalMsg({
        kind: "error",
        text: isAr
          ? "اكتب اسم المستخدم وكلمة المرور."
          : "Enter your username and password.",
      });
      triggerSadAndShake();
      return;
    }
    await onSignIn(event);
  };

  const handleSetupSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (entering) return;
    setLocalMsg(null);
    setAuthError(null);
    if (!ownerName.trim() || !loginEmail.trim() || localPassword.length < 8) {
      setLocalMsg({
        kind: "error",
        text: isAr
          ? "أدخل الاسم واسم المستخدم وكلمة مرور من 8 أحرف على الأقل."
          : "Enter full name, username, and a password of at least 8 characters.",
      });
      triggerSadAndShake();
      return;
    }
    await onSignUp(event);
  };

  const handleForgotSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setLocalMsg(null);
    const trimmed = resetEmail.trim().toLowerCase();
    if (!trimmed.includes("@")) {
      setLocalMsg({
        kind: "info",
        text: isAr
          ? "حسابات اسم المستخدم فقط يرجى مراجعة الإدارة لإعادة تعيين كلمة المرور."
          : "Username-only staff accounts should ask a manager to reset their password.",
      });
      triggerSadAndShake();
      return;
    }
    setResetBusy(true);
    try {
      const { error } = await requestPasswordReset(trimmed);
      if (error) throw error;
      const okMsg = isAr
        ? `تم إرسال رابط إعادة التعيين إلى ${trimmed}.`
        : `Password reset instructions sent to ${trimmed}.`;
      setLocalMsg({ kind: "success", text: okMsg });
      notify(okMsg, "success");
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر إرسال رابط إعادة التعيين."
            : "Failed to send reset link.";
      setLocalMsg({ kind: "error", text: message });
      triggerSadAndShake();
    } finally {
      setResetBusy(false);
    }
  };

  const displayedStatus = localMsg
    ? localMsg
    : authError
      ? { kind: "error" as const, text: authError }
      : signupSent
        ? { kind: "info" as const, text: text("checkEmail") }
        : null;

  return (
    <main
      className={`pp-eyes-root${dark ? " dark" : ""}${entering ? " away" : ""}${helloFading ? " is-exiting" : ""}${held ? " is-held" : ""}`}
      dir={isAr ? "rtl" : "ltr"}
    >
      <style>{EYES_LOGIN_CSS}</style>

      <canvas
        ref={canvasRef}
        className="pp-eyes-canvas"
        aria-label={isAr ? "شعار بلايبوز كزجاج سائل متحرك" : "PlayPause liquid glass characters"}
      />
      <div className="pp-eyes-ambient-rim" aria-hidden="true" />

      {!webglReady && (
        <div className="pp-eyes-fallback" aria-hidden="true">
          <svg width="260" height="220" viewBox="0 0 260 220" fill="none">
            <rect x="24" y="26" width="44" height="168" rx="22" fill="#1a5eeb" />
            <circle cx="38" cy="76" r="7" fill="#fff" />
            <circle cx="54" cy="76" r="7" fill="#fff" />
            <circle cx="38" cy="76" r="3.5" fill="#141226" />
            <circle cx="54" cy="76" r="3.5" fill="#141226" />
            <path
              d="M98 44C98 30 113 21 125 28L228 96C239 103 239 119 228 126L125 194C113 201 98 192 98 178V44Z"
              fill="#f57d12"
            />
            <circle cx="136" cy="96" r="11" fill="#fff" />
            <circle cx="172" cy="96" r="11" fill="#fff" />
            <circle cx="136" cy="96" r="5.5" fill="#141226" />
            <circle cx="172" cy="96" r="5.5" fill="#141226" />
          </svg>
        </div>
      )}

      <div className="pp-eyes-pwa">
        <PWAInstallButton lang={lang} variant="login" />
      </div>

      <div ref={stageRef} className="pp-eyes-stage">
        <form
          ref={formRef}
          className="pp-eyes-form"
          noValidate
          onPointerMove={handleCardPointerMove}
          onPointerLeave={handleCardPointerLeave}
          onInput={handleFormInput}
          onSubmit={(event) => {
            if (auth === "setup") {
              void handleSetupSubmit(event);
            } else if (subMode === "forgot") {
              void handleForgotSubmit(event);
            } else if (auth === "unassigned") {
              event.preventDefault();
            } else {
              void handleLoginSubmit(event);
            }
          }}
        >
          <div className="pp-eyes-brand-row">
            <div className="pp-eyes-brand">
              <span className="pp-eyes-brand-dots" aria-hidden="true">
                <i className="pp-eyes-dot-pause" />
                <i className="pp-eyes-dot-play" />
              </span>
              <span>PlayPause</span>
            </div>
          </div>

          {auth === "setup" ? (
            <>
              <h1 className="pp-eyes-title">{isAr ? "إعداد المالك" : "Owner setup"}</h1>
              <p className="pp-eyes-subtitle">{text("setupManager")}</p>
              <div className="pp-eyes-inputs-deck">
                <div className="pp-eyes-field-3d">
                  <span className="pp-eyes-field-icon" aria-hidden="true">
                    <User size={15} />
                  </span>
                  <input
                    className="pp-eyes-input"
                    autoComplete="name"
                    placeholder={isAr ? "الاسم الكامل" : "Full name"}
                    aria-label={isAr ? "الاسم الكامل" : "Full name"}
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    maxLength={80}
                    required
                  />
                </div>
                <div className="pp-eyes-field-3d">
                  <span className="pp-eyes-field-icon" aria-hidden="true">
                    <Mail size={15} />
                  </span>
                  <input
                    dir="ltr"
                    className="pp-eyes-input"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={isAr ? "اسم المستخدم" : "Username"}
                    aria-label={isAr ? "اسم المستخدم" : "Username"}
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    minLength={3}
                    maxLength={32}
                    required
                  />
                </div>
                <div className="pp-eyes-field-3d">
                  <span className="pp-eyes-field-icon" aria-hidden="true">
                    <Lock size={15} />
                  </span>
                  <input
                    ref={pwInputRef}
                    dir="ltr"
                    className="pp-eyes-input has-eye"
                    autoComplete="new-password"
                    type={showPassword ? "text" : "password"}
                    placeholder={isAr ? "كلمة المرور" : "Password"}
                    aria-label={isAr ? "كلمة المرور" : "Password"}
                    value={localPassword}
                    onChange={(e) => setLocalPassword(e.target.value)}
                    onFocus={() => {
                      animRef.current.pwFocused = true;
                    }}
                    onBlur={() => {
                      animRef.current.pwFocused = false;
                    }}
                    minLength={8}
                    maxLength={128}
                    required
                  />
                  <button
                    type="button"
                    className="pp-eyes-eye"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
              <button type="submit" disabled={busy || entering} className="pp-eyes-go">
                <UserPlus size={16} />
                <span>
                  {busy ? (isAr ? "جاري الإنشاء..." : "Creating...") : text("createOwnerAccount")}
                </span>
              </button>
            </>
          ) : auth === "unassigned" ? (
            <>
              <h1 className="pp-eyes-title">{isAr ? "بانتظار التفعيل" : "Pending access"}</h1>
              <p className="pp-eyes-msg is-error" role="status">
                {text("noAccount")}
              </p>
              <button
                type="button"
                disabled={busy}
                className="pp-eyes-go"
                onClick={() => void onLogout()}
              >
                <LogOut size={16} />
                <span>{text("logout")}</span>
              </button>
            </>
          ) : subMode === "forgot" ? (
            <>
              <h1 className="pp-eyes-title">{isAr ? "استعادة الحساب" : "Reset access"}</h1>
              <p className="pp-eyes-subtitle">
                {isAr
                  ? "أدخل بريدك الإلكتروني لإرسال رابط إعادة التعيين"
                  : "Enter your email to receive a reset link"}
              </p>
              <div className="pp-eyes-inputs-deck">
                <div className="pp-eyes-field-3d">
                  <span className="pp-eyes-field-icon" aria-hidden="true">
                    <Mail size={15} />
                  </span>
                  <input
                    dir="ltr"
                    className="pp-eyes-input"
                    type="text"
                    autoComplete="email"
                    autoCapitalize="none"
                    placeholder={isAr ? "البريد أو اسم المستخدم" : "Email or username"}
                    aria-label={isAr ? "البريد أو اسم المستخدم" : "Email or username"}
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    maxLength={191}
                    required
                  />
                </div>
              </div>
              <button type="submit" disabled={resetBusy} className="pp-eyes-go">
                {resetBusy
                  ? isAr
                    ? "جاري الإرسال..."
                    : "Sending..."
                  : isAr
                    ? "إرسال رابط التعيين"
                    : "Send reset link"}
              </button>
              <button
                type="button"
                className="pp-eyes-btn pp-eyes-link"
                onClick={() => {
                  setLocalMsg(null);
                  setAuthError(null);
                  setSubMode("login");
                }}
              >
                {isAr ? "رجوع لتسجيل الدخول" : "Back to sign in"}
              </button>
            </>
          ) : (
            <>
              <h1 className="pp-eyes-title">{isAr ? "أهلاً بعودتك" : "Welcome back"}</h1>
              <p className="pp-eyes-subtitle">
                {isAr ? "أدخل بيانات الدخول للوصول إلى النظام" : "Enter your credentials to continue"}
              </p>
              <div className="pp-eyes-inputs-deck">
                <div className="pp-eyes-field-3d">
                  <span className="pp-eyes-field-icon" aria-hidden="true">
                    <User size={15} />
                  </span>
                  <input
                    dir="ltr"
                    className="pp-eyes-input"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={isAr ? "اسم المستخدم أو البريد" : "Username or email"}
                    aria-label={isAr ? "اسم المستخدم أو البريد" : "Username or email"}
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    onBlur={() => {
                      animRef.current.caret = null;
                    }}
                    maxLength={191}
                    required
                  />
                </div>
                <div className="pp-eyes-field-3d">
                  <span className="pp-eyes-field-icon" aria-hidden="true">
                    <Lock size={15} />
                  </span>
                  <input
                    ref={pwInputRef}
                    dir="ltr"
                    className="pp-eyes-input has-eye"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder={isAr ? "كلمة المرور" : "Password"}
                    aria-label={isAr ? "كلمة المرور" : "Password"}
                    value={localPassword}
                    onChange={(e) => setLocalPassword(e.target.value)}
                    onFocus={() => {
                      animRef.current.pwFocused = true;
                    }}
                    onBlur={() => {
                      animRef.current.pwFocused = false;
                    }}
                    maxLength={128}
                    required
                  />
                  <button
                    type="button"
                    className="pp-eyes-eye"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
              <button type="submit" disabled={busy || entering} className="pp-eyes-go">
                <span>
                  {busy
                    ? isAr
                      ? "جاري الدخول..."
                      : "Signing in..."
                    : isAr
                      ? "تسجيل الدخول"
                      : "Sign in"}
                </span>
                {!busy && (isAr ? <ArrowLeft size={16} /> : <ArrowRight size={16} />)}
              </button>
              <button
                type="button"
                className="pp-eyes-btn pp-eyes-link"
                onClick={() => {
                  setAuthError(null);
                  setLocalMsg(null);
                  if (loginEmail.includes("@")) setResetEmail(loginEmail.trim());
                  setSubMode("forgot");
                }}
              >
                {isAr ? "نسيت كلمة المرور؟" : "Forgot password?"}
              </button>
            </>
          )}

          <p
            className={`pp-eyes-msg${
              displayedStatus?.kind === "error"
                ? " is-error"
                : displayedStatus?.kind === "success"
                  ? " is-success"
                  : ""
            }`}
            role="status"
            dir="auto"
          >
            {displayedStatus?.text || ""}
          </p>

          <div className="pp-eyes-row">
            <button
              type="button"
              className="pp-eyes-chip is-icon"
              aria-label={isAr ? "تشغيل أو إيقاف الحركة" : "Play or pause motion"}
              aria-pressed={held}
              onClick={() => setHeld((prev) => !prev)}
            >
              {held ? <Play size={14} /> : <Pause size={14} />}
            </button>
            <button
              type="button"
              className="pp-eyes-chip"
              onClick={handleToggleTheme}
            >
              {dark ? <Sun size={14} /> : <Moon size={14} />}
              <span>{dark ? (isAr ? "فاتح" : "Light") : isAr ? "داكن" : "Dark"}</span>
            </button>
            {setLang && (
              <button
                type="button"
                className="pp-eyes-chip"
                onClick={() => setLang(isAr ? "en" : "ar")}
              >
                <Globe size={14} />
                <span>{isAr ? "EN" : "العربية"}</span>
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Smooth radial theme-switch transition wave */}
      {themeWave ? (
        <i
          key={themeWave.key}
          className={`pp-eyes-theme-wave is-active${themeWave.toDark ? " is-to-dark" : ""}`}
          style={{ ["--tw-x" as string]: `${themeWave.x}px`, ["--tw-y" as string]: `${themeWave.y}px` }}
          aria-hidden="true"
        />
      ) : null}

      {/* Enhanced cinematic dive-in effects: shockwave ring, anamorphic flare, letterbox bars & iris reveal */}
      <i className="pp-eyes-shockwave" aria-hidden="true" />
      <i className="pp-eyes-flare" aria-hidden="true" />
      <div
        className={`pp-eyes-hello${helloOn ? " on" : ""}${helloFading ? " fade" : ""}`}
        role="status"
        aria-live="polite"
      >
        <div className="pp-eyes-hello-mark" aria-hidden="true">
          <i className="m-pause" />
          <i className="m-play" />
        </div>
        <h2>{isAr ? "أهلاً بيك في PlayPause" : "Welcome to PlayPause"}</h2>
        <p className="pp-eyes-hello-sub">
          {isAr ? "جاري فتح مساحة العمل..." : "Opening your workspace..."}
        </p>
      </div>
      <i className="pp-eyes-bar" aria-hidden="true" />
      <i className="pp-eyes-bar is-bottom" aria-hidden="true" />
    </main>
  );
}
