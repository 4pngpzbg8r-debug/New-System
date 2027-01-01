import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, LogOut, UserPlus } from "lucide-react";
import { requestPasswordReset } from "./authBridge.js";
import type { Language } from "./i18n.js";
import type { NoticeType } from "./types.js";
import { PWAInstallButton } from "./PWAInstallButton.js";
import {
  LOGIN_SCENES,
  PlayPauseLoginScenes,
  type LoginSceneId,
  type PlayPauseLoginSceneHandle,
} from "./components/PlayPauseLoginScenes.js";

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
  onSignIn: (event: FormEvent) => Promise<void>;
  onSignUp: (event: FormEvent) => Promise<void>;
  onLogout: () => Promise<void>;
  onIdentityLoaded: () => Promise<void>;
  notify: (message: string, type?: NoticeType) => void;
}

const LOGIN_SCOPED_CSS = `
.pp-login-root {
  --pp-login-bg: #ffe9c9;
  --pp-login-ink: #211c33;
  --pp-login-card: #fffdf8f2;
  --pp-login-line: #211c3330;
  --pp-login-muted: #211c339c;
  position: relative;
  min-height: 100dvh;
  height: 100dvh;
  width: 100%;
  overflow: hidden;
  font: 300 14px/1.7 'Alexandria', 'Cairo', system-ui, sans-serif;
  color: var(--pp-login-ink);
  background: var(--pp-login-bg);
  transition: background 0.5s ease, color 0.35s ease;
}
.pp-login-root[data-theme="dark"] {
  color-scheme: dark;
  --pp-login-bg: #100e0d;
  --pp-login-ink: #f5efe6;
  --pp-login-card: #1c1918e8;
  --pp-login-line: #f5efe630;
  --pp-login-muted: #f5efe6a8;
}
.pp-login-root[data-theme="light"] {
  color-scheme: light;
}
.pp-login-canvas {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  touch-action: none;
  z-index: 0;
}
.pp-login-corner-tools {
  position: fixed;
  top: max(14px, env(safe-area-inset-top, 14px));
  inset-inline-end: 16px;
  z-index: 20;
  display: flex;
  gap: 8px;
  align-items: center;
  transition: opacity 0.4s;
}
.pp-login-lang-pill {
  font: 600 12px/1 'Alexandria', 'Cairo', system-ui, sans-serif;
  color: var(--pp-login-ink);
  background: var(--pp-login-card);
  border: 1px solid var(--pp-login-line);
  border-radius: 99px;
  min-height: 38px;
  padding: 0 14px;
  cursor: pointer;
  backdrop-filter: blur(12px);
}
.pp-login-form {
  position: fixed;
  inset-inline-start: 5vw;
  top: 46%;
  translate: 0 -50%;
  width: min(350px, calc(100% - 28px));
  padding: 28px 24px;
  border-radius: 30px;
  background: var(--pp-login-card);
  border: 1px solid var(--pp-login-line);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  display: grid;
  gap: 11px;
  text-align: center;
  box-shadow: 0 30px 70px -30px #000a;
  z-index: 10;
  transition: opacity 0.6s, scale 0.6s, filter 0.6s;
}
.pp-login-name {
  direction: ltr;
  font-size: 30px;
  font-weight: 800;
  color: #2f66e0;
  letter-spacing: 0.02em;
  line-height: 1.15;
}
.pp-login-name i {
  font-style: normal;
  color: #ee8228;
}
.pp-login-subtitle {
  margin: 0;
  font-weight: 300;
  font-size: 14px;
  color: var(--pp-login-ink);
}
.pp-login-field-wrap {
  position: relative;
  display: flex;
  align-items: center;
}
.pp-login-input {
  width: 100%;
  font: inherit;
  color: inherit;
  border: 1px solid var(--pp-login-line);
  background: transparent;
  border-radius: 99px;
  min-height: 48px;
  padding: 0 18px;
  text-align: center;
  transition: box-shadow 0.3s, border-color 0.3s;
}
.pp-login-input.has-eye {
  padding-inline: 42px;
}
.pp-login-input::placeholder {
  color: var(--pp-login-muted);
}
.pp-login-input:focus {
  outline: 0;
  border-color: #2f66e0;
  box-shadow: 0 0 0 4px #2f66e033;
}
.pp-login-eye {
  position: absolute;
  inset-inline-end: 10px;
  top: 50%;
  translate: 0 -50%;
  border: 0;
  background: transparent;
  color: var(--pp-login-muted);
  cursor: pointer;
  min-height: 34px;
  min-width: 34px;
  display: grid;
  place-items: center;
  border-radius: 99px;
}
.pp-login-eye:hover {
  color: var(--pp-login-ink);
}
.pp-login-btn {
  font: inherit;
  color: inherit;
  border: 1px solid var(--pp-login-line);
  background: transparent;
  border-radius: 99px;
  min-height: 48px;
  padding: 0 18px;
  cursor: pointer;
  transition: translate 0.15s, opacity 0.2s;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.pp-login-btn:active {
  translate: 0 2px;
}
.pp-login-btn:focus-visible,
.pp-login-nav button:focus-visible,
.pp-login-link:focus-visible {
  outline: 3px solid #ee8228;
}
.pp-login-btn.go {
  background: linear-gradient(#447be8, #2a5bd4);
  border: 0;
  color: #fff;
  font-weight: 600;
  box-shadow: 0 10px 24px -10px #2f66e0;
}
.pp-login-btn.go:hover:not(:disabled) {
  translate: 0 -2px;
}
.pp-login-btn.go:disabled {
  opacity: 0.72;
  cursor: wait;
}
.pp-login-row {
  display: flex;
  gap: 6px;
}
.pp-login-row button {
  flex: 1;
  font-size: 12px;
  min-height: 44px;
  padding: 0 6px;
  white-space: nowrap;
}
.pp-login-row button[aria-pressed="true"] {
  border-color: #2f66e0;
  color: #2f66e0;
  font-weight: 600;
}
.pp-login-link {
  border: 0;
  background: transparent;
  color: var(--pp-login-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
  justify-self: center;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border-radius: 99px;
}
.pp-login-link:hover {
  color: var(--pp-login-ink);
}
.pp-login-msg {
  font-size: 12px;
  min-height: 1.7em;
  margin: 0;
  line-height: 1.5;
}
.pp-login-msg.is-error {
  color: #dc2626;
  font-weight: 600;
}
.pp-login-root[data-theme="dark"] .pp-login-msg.is-error {
  color: #fca5a5;
}
.pp-login-msg.is-success {
  color: #15803d;
  font-weight: 600;
}
.pp-login-root[data-theme="dark"] .pp-login-msg.is-success {
  color: #86efac;
}
.pp-login-nav {
  position: fixed;
  bottom: calc(10px + env(safe-area-inset-bottom, 0px));
  left: 50%;
  translate: -50% 0;
  display: flex;
  gap: 3px;
  padding: 5px;
  border-radius: 99px;
  background: var(--pp-login-card);
  border: 1px solid var(--pp-login-line);
  white-space: nowrap;
  z-index: 12;
  backdrop-filter: blur(14px);
  transition: opacity 0.4s;
}
.pp-login-nav button {
  font: inherit;
  color: inherit;
  border: 0;
  background: transparent;
  border-radius: 99px;
  font-size: 12px;
  font-weight: 600;
  padding: 0 12px;
  min-height: 44px;
  cursor: pointer;
}
.pp-login-nav [aria-pressed="true"] {
  background: var(--pp-login-ink);
  color: var(--pp-login-bg);
}
.pp-login-root.is-away .pp-login-form,
.pp-login-root.is-away .pp-login-corner-tools,
.pp-login-root.is-away .pp-login-nav {
  opacity: 0;
  scale: 0.9;
  filter: blur(12px);
  pointer-events: none;
}
@media (max-width: 800px) {
  .pp-login-form {
    top: auto;
    translate: none;
    bottom: calc(68px + env(safe-area-inset-bottom, 0px));
    inset-inline-start: 14px;
    padding: 16px 16px;
    gap: 8px;
    border-radius: 24px;
  }
  .pp-login-name {
    font-size: 23px;
  }
  .pp-login-input,
  .pp-login-btn.go {
    min-height: 44px;
  }
  .pp-login-msg:empty {
    display: none;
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
  onSignIn,
  onSignUp,
  onLogout,
  notify,
}: LoginViewProps) {
  const isAr = lang === "ar";
  const [subMode, setSubMode] = useState<CardSubMode>("login");
  const [scene, setScene] = useState<LoginSceneId>(0);
  const [paused, setPaused] = useState(false);
  const [sound, setSound] = useState(true);
  const [secret, setSecret] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [away, setAway] = useState(false);
  const [localMsg, setLocalMsg] = useState<{ kind: "error" | "info" | "success"; text: string } | null>(
    null,
  );
  const [resetEmail, setResetEmail] = useState("");
  const [resetBusy, setResetBusy] = useState(false);

  const formRef = useRef<HTMLFormElement | null>(null);
  const sceneRef = useRef<PlayPauseLoginSceneHandle | null>(null);

  useEffect(() => {
    if (auth !== "signedout") setSubMode("login");
  }, [auth]);

  const shakeAndSad = () => {
    sceneRef.current?.triggerSad();
    try {
      formRef.current?.animate?.(
        [{ transform: "translateX(-10px)" }, { transform: "translateX(10px)" }, { transform: "none" }],
        350,
      );
    } catch {
      // ignore if Web Animations API unavailable
    }
  };

  useEffect(() => {
    if (authError) {
      shakeAndSad();
    }
  }, [authError]);

  useEffect(() => {
    const onWarp = () => {
      setAway(true);
      sceneRef.current?.triggerWarp();
    };
    window.addEventListener("pp:login-warp", onWarp);
    return () => window.removeEventListener("pp:login-warp", onWarp);
  }, []);

  const pickScene = (next: LoginSceneId) => {
    setScene(next);
    sceneRef.current?.pickScene(next);
  };

  const handleFormInput = (e: FormEvent<HTMLFormElement>) => {
    const target = e.target as HTMLInputElement | null;
    sceneRef.current?.reactToInput(target, target?.value?.length ?? 0);
  };

  const handleLoginSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setLocalMsg(null);
    setAuthError(null);
    if (!loginEmail.trim() || !localPassword) {
      setLocalMsg({
        kind: "error",
        text: isAr
          ? "اكتب اسم المستخدم وكلمة المرور الأول."
          : "Enter your username or email and password first.",
      });
      shakeAndSad();
      return;
    }
    await onSignIn(event);
  };

  const handleSetupSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setLocalMsg(null);
    setAuthError(null);
    if (!ownerName.trim() || !loginEmail.trim() || localPassword.length < 8) {
      setLocalMsg({
        kind: "error",
        text: isAr
          ? "أدخل الاسم واسم المستخدم وكلمة مرور من 8 أحرف على الأقل."
          : "Enter full name, username, and a password of at least 8 characters.",
      });
      shakeAndSad();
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
      shakeAndSad();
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
        err instanceof Error ? err.message : isAr ? "تعذر إرسال رابط إعادة التعيين." : "Failed to send reset link.";
      setLocalMsg({ kind: "error", text: message });
      shakeAndSad();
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
      className={`pp-login-root${away ? " is-away" : ""}`}
      data-theme={dark ? "dark" : "light"}
      dir={isAr ? "rtl" : "ltr"}
    >
      <style>{LOGIN_SCOPED_CSS}</style>

      <PlayPauseLoginScenes
        ref={sceneRef}
        dark={dark}
        scene={scene}
        paused={paused}
        sound={sound}
        secret={secret}
        formRef={formRef}
        onSelectScene={pickScene}
        onTogglePause={() => setPaused((p) => !p)}
        onToggleTheme={() => setDark((d) => !d)}
      />

      {/* Minimal top-corner controls (Language + PWA Install) */}
      <div className="pp-login-corner-tools">
        {setLang && (
          <button
            type="button"
            className="pp-login-lang-pill"
            onClick={() => setLang(isAr ? "en" : "ar")}
          >
            {isAr ? "EN" : "العربية"}
          </button>
        )}
        <PWAInstallButton lang={lang} variant="login" />
      </div>

      {/* Frosted glass login / setup / recovery form */}
      <form
        ref={formRef}
        className="pp-login-form"
        noValidate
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
        <div className="pp-login-name">
          <i>PLAY</i>PAUSE
        </div>

        {auth === "setup" ? (
          <>
            <p className="pp-login-subtitle">{text("setupManager")}</p>
            <input
              className="pp-login-input"
              autoComplete="name"
              placeholder={isAr ? "الاسم الكامل" : "Full Name"}
              aria-label={isAr ? "الاسم الكامل" : "Full Name"}
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              maxLength={80}
              required
            />
            <input
              dir="ltr"
              className="pp-login-input"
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
            <div className="pp-login-field-wrap">
              <input
                dir="ltr"
                className="pp-login-input has-eye"
                autoComplete="new-password"
                type={showPassword ? "text" : "password"}
                placeholder={isAr ? "كلمة المرور" : "Password"}
                aria-label={isAr ? "كلمة المرور" : "Password"}
                value={localPassword}
                onChange={(e) => setLocalPassword(e.target.value)}
                onFocus={() => setSecret(true)}
                onBlur={() => setSecret(false)}
                minLength={8}
                maxLength={128}
                required
              />
              <button
                type="button"
                className="pp-login-eye"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <button type="submit" disabled={busy} className="pp-login-btn go">
              <UserPlus size={16} />
              <span>{busy ? (isAr ? "جاري الإنشاء..." : "Creating...") : text("createOwnerAccount")}</span>
            </button>
          </>
        ) : auth === "unassigned" ? (
          <>
            <p className="pp-login-subtitle">
              {isAr ? "الحساب غير مُفعّل بعد" : "Account Not Assigned"}
            </p>
            <p className="pp-login-msg is-error" role="status">
              {text("noAccount")}
            </p>
            <button
              type="button"
              disabled={busy}
              className="pp-login-btn go"
              onClick={() => void onLogout()}
            >
              <LogOut size={16} />
              <span>{text("logout")}</span>
            </button>
          </>
        ) : subMode === "forgot" ? (
          <>
            <p className="pp-login-subtitle">
              {isAr ? "إعادة تعيين كلمة المرور" : "Reset Password"}
            </p>
            <input
              dir="ltr"
              className="pp-login-input"
              type="text"
              autoComplete="email"
              autoCapitalize="none"
              placeholder={isAr ? "البريد الإلكتروني أو اسم المستخدم" : "Email or username"}
              aria-label={isAr ? "البريد الإلكتروني أو اسم المستخدم" : "Email or username"}
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              maxLength={191}
              required
            />
            <button type="submit" disabled={resetBusy} className="pp-login-btn go">
              <span>
                {resetBusy
                  ? isAr
                    ? "جاري الإرسال..."
                    : "Sending..."
                  : isAr
                    ? "إرسال رابط التعيين"
                    : "Send Reset Link"}
              </span>
              <ArrowRight size={15} />
            </button>
            <button
              type="button"
              className="pp-login-link"
              onClick={() => {
                setLocalMsg(null);
                setAuthError(null);
                setSubMode("login");
              }}
            >
              <ArrowLeft size={14} />
              <span>{isAr ? "رجوع لتسجيل الدخول" : "Back to Sign in"}</span>
            </button>
          </>
        ) : (
          <>
            <p className="pp-login-subtitle">
              {isAr ? "أهلاً بيك، يلا ندخل" : "Welcome back, let's sign in"}
            </p>
            <input
              dir="ltr"
              className="pp-login-input"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={isAr ? "البريد أو اسم المستخدم" : "Email or username"}
              aria-label={isAr ? "البريد أو اسم المستخدم" : "Email or username"}
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              maxLength={191}
              required
            />
            <div className="pp-login-field-wrap">
              <input
                dir="ltr"
                className="pp-login-input has-eye"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder={isAr ? "كلمة المرور" : "Password"}
                aria-label={isAr ? "كلمة المرور" : "Password"}
                value={localPassword}
                onChange={(e) => setLocalPassword(e.target.value)}
                onFocus={() => setSecret(true)}
                onBlur={() => setSecret(false)}
                maxLength={128}
                required
              />
              <button
                type="button"
                className="pp-login-eye"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <button type="submit" disabled={busy} className="pp-login-btn go">
              <span>
                {busy
                  ? isAr
                    ? "جاري الدخول..."
                    : "Signing in..."
                  : isAr
                    ? "تسجيل الدخول"
                    : "Sign in"}
              </span>
            </button>
            <button
              type="button"
              className="pp-login-link"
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

        {/* Theme / Motion Pause / Sound controls matching HTML design */}
        <div className="pp-login-row">
          <button
            type="button"
            className="pp-login-btn"
            onClick={() => setDark((d) => !d)}
            aria-label={dark ? (isAr ? "الوضع الفاتح" : "Light mode") : isAr ? "الوضع الداكن" : "Dark mode"}
          >
            ☀ / ☾
          </button>
          <button
            type="button"
            className="pp-login-btn"
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? (isAr ? "▶ تشغيل" : "▶ Play") : isAr ? "❙❙ إيقاف" : "❙❙ Pause"}
          </button>
          <button
            type="button"
            className="pp-login-btn"
            aria-pressed={sound}
            onClick={() => setSound((s) => !s)}
          >
            {sound ? (isAr ? "♪ الصوت" : "♪ Sound") : isAr ? "♪ صامت" : "♪ Muted"}
          </button>
        </div>

        <p
          className={`pp-login-msg${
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
      </form>

      {/* Bottom Interactive Scene Switcher Pill Nav */}
      <nav
        className="pp-login-nav"
        aria-label={isAr ? "مشاهد شاشة الدخول التفاعلية" : "Interactive login scenes"}
      >
        {LOGIN_SCENES.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={scene === item.id}
            onClick={() => pickScene(item.id)}
          >
            {isAr ? item.ar : item.en}
          </button>
        ))}
      </nav>
    </main>
  );
}
