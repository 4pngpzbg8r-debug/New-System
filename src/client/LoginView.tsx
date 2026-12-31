import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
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
import { Alert } from "./components.js";
import { PWAInstallButton } from "./PWAInstallButton.js";
import { LiquidLoginCanvas } from "./components/LiquidLoginCanvas.js";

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
  onSignInWithGoogle?: () => Promise<void>;
  onSignUp: (event: FormEvent) => Promise<void>;
  onLogout: () => Promise<void>;
  onIdentityLoaded: () => Promise<void>;
  notify: (message: string, type?: NoticeType) => void;
}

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
  onSignInWithGoogle,
  onSignUp,
  onLogout,
  notify,
}: LoginViewProps) {
  const [subMode, setSubMode] = useState<CardSubMode>("login");
  const [showPassword, setShowPassword] = useState(false);
  const [motionHeld, setMotionHeld] = useState(false);
  const [passwordFocused, setPasswordFocused] = useState(false);
  const pulseRef = useRef(0);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const [resetEmail, setResetEmail] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<{
    kind: "success" | "info" | "error";
    message: string;
  } | null>(null);

  const isAr = lang === "ar";

  useEffect(() => {
    if (auth !== "signedout") setSubMode("login");
  }, [auth]);

  const bumpPulse = (value = 0.45) => {
    pulseRef.current = Math.min(2.6, Math.max(pulseRef.current + value, value));
  };

  const openForgotMode = () => {
    setAuthError(null);
    setResetNotice(null);
    if (loginEmail.includes("@")) setResetEmail(loginEmail.trim());
    setSubMode("forgot");
    bumpPulse(0.7);
  };

  const backToLogin = () => {
    setAuthError(null);
    setResetNotice(null);
    setSubMode("login");
  };

  const handleForgotSubmit = async (event: FormEvent) => {
    event.preventDefault();
    bumpPulse(1.4);
    const trimmed = resetEmail.trim().toLowerCase();
    if (!trimmed.includes("@")) {
      setResetNotice({
        kind: "info",
        message: isAr
          ? "الحسابات التي تستخدم اسم مستخدم فقط يرجى التواصل مع الإدارة لإعادة تعيين كلمة المرور."
          : "Staff accounts using a username only should ask a manager to reset their password in Team & Access.",
      });
      return;
    }
    setResetBusy(true);
    setResetNotice(null);
    try {
      const { error } = await requestPasswordReset(trimmed);
      if (error) throw error;
      setResetNotice({
        kind: "success",
        message: isAr
          ? `تم إرسال تعليمات إعادة التعيين إلى ${trimmed}.`
          : `Password reset instructions sent to ${trimmed}.`,
      });
      notify(isAr ? "تم إرسال رابط إعادة التعيين." : "Password reset link sent.", "success");
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Could not send password reset email.";
      setResetNotice({ kind: "error", message });
    } finally {
      setResetBusy(false);
    }
  };

  // Frosted liquid-glass tokens matching Login_dynamic_ece20487.html
  const ink = dark ? "#f4f1ec" : "#15161a";
  const bg = dark ? "#101012" : "#eeeae4";
  const glass = dark ? "rgba(28, 28, 31, 0.56)" : "rgba(255, 255, 255, 0.58)";
  const line = dark ? "rgba(255, 255, 255, 0.17)" : "rgba(21, 22, 26, 0.17)";
  const muted = dark ? "rgba(244, 241, 236, 0.68)" : "rgba(21, 22, 26, 0.68)";
  const inputBg = dark ? "rgba(255, 255, 255, 0.04)" : "rgba(21, 22, 26, 0.03)";

  return (
    <main
      dir={isAr ? "rtl" : "ltr"}
      style={{
        position: "relative",
        minHeight: "100dvh",
        width: "100%",
        overflow: "hidden",
        background: bg,
        color: ink,
        transition: "background 0.35s ease, color 0.35s ease",
      }}
    >
      {/* Fullscreen interactive WebGL liquid glass PlayPause shader */}
      <LiquidLoginCanvas
        dark={dark}
        held={motionHeld}
        passwordFocused={passwordFocused}
        pulseRef={pulseRef}
        cardRef={cardRef}
        ariaLabel={isAr ? "شعار PLAYPAUSE كزجاج سائل متحرك" : "PLAYPAUSE liquid glass logo"}
      />

      {/* Minimal top-corner controls (PWA Install) */}
      <div
        style={{
          position: "fixed",
          top: 16,
          insetInlineEnd: 18,
          zIndex: 20,
          display: "flex",
          gap: 8,
          alignItems: "center",
        }}
      >
        <PWAInstallButton lang={lang} variant="login" />
      </div>

      {/* Frosted glass login card anchored cleanly opposite the 3D liquid emblem */}
      <div
        ref={cardRef}
        onInput={() => bumpPulse(0.32)}
        className="fixed inset-x-3.5 bottom-3.5 z-10 mx-auto w-auto max-w-[390px] rounded-[28px] p-5 sm:p-7 md:bottom-auto md:inset-x-auto md:top-1/2 md:start-[clamp(24px,5vw,84px)] md:mx-0 md:w-[min(390px,calc(100vw-48px))] md:-translate-y-1/2"
        style={{
          background: glass,
          backdropFilter: "blur(28px) saturate(1.4)",
          WebkitBackdropFilter: "blur(28px) saturate(1.4)",
          border: `1px solid ${line}`,
          boxShadow: dark
            ? "0 24px 70px rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.12)"
            : "0 24px 70px rgba(15,23,42,0.16), inset 0 1px 0 rgba(255,255,255,0.7)",
          display: "grid",
          gap: 14,
          color: ink,
        }}
      >
        <div
          dir="ltr"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontWeight: 700,
            fontSize: 15,
            letterSpacing: "0.04em",
          }}
        >
          <span>PLAYPAUSE</span>
          <span style={{ fontSize: 11, fontWeight: 500, color: muted }}>Operating System</span>
        </div>

        {auth === "setup" ? (
          <>
            <h1 style={{ margin: 0, fontSize: 28, fontWeight: 300, lineHeight: 1.25 }}>
              {text("setupManager")}
            </h1>
            <p style={{ margin: 0, fontSize: 13, color: muted }}>{text("ownerSetupCopy")}</p>
            <form
              style={{ display: "grid", gap: 12 }}
              onSubmit={(event) => {
                bumpPulse(2.4);
                void onSignUp(event);
              }}
            >
              <label style={{ display: "flex", alignItems: "center", gap: 10, borderBottom: `1px solid ${line}`, padding: "6px 0", background: inputBg, borderRadius: "10px 10px 0 0", paddingInline: 10 }}>
                <User size={16} style={{ opacity: 0.7, flexShrink: 0 }} />
                <input
                  style={{ width: "100%", border: 0, outline: "none", background: "transparent", color: ink, fontSize: 14, padding: "6px 0" }}
                  autoComplete="name"
                  placeholder={isAr ? "الاسم الكامل" : "Full Name"}
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  required
                  maxLength={80}
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 10, borderBottom: `1px solid ${line}`, padding: "6px 0", background: inputBg, borderRadius: "10px 10px 0 0", paddingInline: 10 }}>
                <User size={16} style={{ opacity: 0.7, flexShrink: 0 }} />
                <input
                  dir="ltr"
                  style={{ width: "100%", border: 0, outline: "none", background: "transparent", color: ink, fontSize: 14, padding: "6px 0" }}
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={isAr ? "اسم المستخدم" : "Username"}
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  required
                  minLength={3}
                  maxLength={32}
                  pattern="[A-Za-z0-9._\-]+"
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 10, borderBottom: `1px solid ${line}`, padding: "6px 0", background: inputBg, borderRadius: "10px 10px 0 0", paddingInline: 10 }}>
                <Lock size={16} style={{ opacity: 0.7, flexShrink: 0 }} />
                <input
                  dir="ltr"
                  style={{ width: "100%", border: 0, outline: "none", background: "transparent", color: ink, fontSize: 14, padding: "6px 0" }}
                  autoComplete="new-password"
                  type={showPassword ? "text" : "password"}
                  placeholder={isAr ? "كلمة المرور" : "Password"}
                  value={localPassword}
                  onChange={(e) => setLocalPassword(e.target.value)}
                  onFocus={() => setPasswordFocused(true)}
                  onBlur={() => setPasswordFocused(false)}
                  required
                  minLength={8}
                  maxLength={128}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  style={{ border: 0, background: "transparent", color: ink, cursor: "pointer", padding: 4 }}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </label>
              <button
                type="submit"
                disabled={busy}
                style={{
                  marginTop: 6,
                  minHeight: 50,
                  borderRadius: 16,
                  border: 0,
                  background: ink,
                  color: bg,
                  fontWeight: 700,
                  fontSize: 14,
                  cursor: busy ? "wait" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                }}
              >
                <UserPlus size={16} />
                <span>{busy ? (isAr ? "جاري الإنشاء..." : "Creating...") : text("createOwnerAccount")}</span>
              </button>
              {signupSent && <Alert kind="info">{text("checkEmail")}</Alert>}
              {authError && (
                <Alert kind="error" dir="auto">
                  {authError}
                </Alert>
              )}
            </form>
          </>
        ) : auth === "unassigned" ? (
          <>
            <h1 style={{ margin: 0, fontSize: 26, fontWeight: 300 }}>
              {isAr ? "الحساب غير مُفعل بعد" : "Account Not Assigned"}
            </h1>
            <Alert kind="warning">{text("noAccount")}</Alert>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onLogout()}
              style={{
                minHeight: 48,
                borderRadius: 16,
                border: 0,
                background: ink,
                color: bg,
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
              }}
            >
              <LogOut size={16} />
              <span>{text("logout")}</span>
            </button>
          </>
        ) : subMode === "forgot" ? (
          <>
            <h1 style={{ margin: 0, fontSize: 28, fontWeight: 300 }}>
              {isAr ? "إعادة تعيين كلمة المرور" : "Reset Password"}
            </h1>
            <p style={{ margin: 0, fontSize: 13, color: muted }}>
              {isAr ? "أدخل بريدك الإلكتروني أو راجع الإدارة" : "Enter your account email or ask a manager"}
            </p>
            <form style={{ display: "grid", gap: 12 }} onSubmit={(event) => void handleForgotSubmit(event)}>
              <label style={{ display: "flex", alignItems: "center", gap: 10, borderBottom: `1px solid ${line}`, padding: "8px 10px", background: inputBg, borderRadius: "10px 10px 0 0" }}>
                <Mail size={16} style={{ opacity: 0.7 }} />
                <input
                  style={{ width: "100%", border: 0, outline: "none", background: "transparent", color: ink, fontSize: 14 }}
                  type="text"
                  autoComplete="email"
                  autoCapitalize="none"
                  placeholder={isAr ? "البريد الإلكتروني أو اسم المستخدم" : "Email or Username"}
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  required
                  maxLength={191}
                />
              </label>
              <button
                type="submit"
                disabled={resetBusy}
                style={{ minHeight: 48, borderRadius: 16, border: 0, background: ink, color: bg, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8 }}
              >
                <span>{resetBusy ? (isAr ? "جاري الإرسال..." : "Sending...") : (isAr ? "إرسال رابط التعيين" : "Send Reset Link")}</span>
                <ArrowRight size={16} />
              </button>
              {resetNotice && <Alert kind={resetNotice.kind}>{resetNotice.message}</Alert>}
              <button
                type="button"
                onClick={backToLogin}
                style={{ border: 0, background: "transparent", color: ink, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, fontSize: 13 }}
              >
                <ArrowLeft size={14} />
                <span>{isAr ? "العودة لتسجيل الدخول" : "Back to Login"}</span>
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 style={{ margin: 0, fontSize: 32, fontWeight: 200, lineHeight: 1.2 }}>
              {isAr ? "أهلاً بعودتك" : "Welcome back"}
            </h1>

            <form
              style={{ display: "grid", gap: 12 }}
              onSubmit={(event) => {
                bumpPulse(2.5);
                void onSignIn(event);
              }}
            >
              <label style={{ display: "flex", alignItems: "center", gap: 10, borderBottom: `1px solid ${line}`, padding: "6px 10px", background: inputBg, borderRadius: "10px 10px 0 0" }}>
                <User size={16} style={{ opacity: 0.7, flexShrink: 0 }} />
                <input
                  dir="ltr"
                  style={{ width: "100%", border: 0, outline: "none", background: "transparent", color: ink, fontSize: 14, padding: "8px 0" }}
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={isAr ? "البريد أو اسم المستخدم" : "Email or username"}
                  aria-label={isAr ? "البريد أو اسم المستخدم" : "Email or username"}
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  required
                  maxLength={191}
                />
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 10, borderBottom: `1px solid ${line}`, padding: "6px 10px", background: inputBg, borderRadius: "10px 10px 0 0" }}>
                <Lock size={16} style={{ opacity: 0.7, flexShrink: 0 }} />
                <input
                  dir="ltr"
                  style={{ width: "100%", border: 0, outline: "none", background: "transparent", color: ink, fontSize: 14, padding: "8px 0" }}
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder={isAr ? "كلمة المرور" : "Password"}
                  aria-label={isAr ? "كلمة المرور" : "Password"}
                  value={localPassword}
                  onChange={(e) => setLocalPassword(e.target.value)}
                  onFocus={() => setPasswordFocused(true)}
                  onBlur={() => setPasswordFocused(false)}
                  required
                  maxLength={128}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  style={{ border: 0, background: "transparent", color: ink, cursor: "pointer", padding: 4 }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </label>

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={openForgotMode}
                  style={{ border: 0, background: "transparent", color: muted, fontSize: 12, cursor: "pointer", padding: "2px 0" }}
                >
                  {isAr ? "نسيت كلمة المرور؟" : "Forgot password?"}
                </button>
              </div>

              <button
                type="submit"
                disabled={busy}
                style={{
                  minHeight: 52,
                  borderRadius: 16,
                  border: 0,
                  background: ink,
                  color: bg,
                  fontWeight: 700,
                  fontSize: 15,
                  cursor: busy ? "wait" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  transition: "transform 0.2s ease",
                }}
              >
                <span>{busy ? (isAr ? "جاري الدخول..." : "Signing in...") : (isAr ? "تسجيل الدخول" : "Sign in")}</span>
                <ArrowRight size={16} />
              </button>
            </form>

            {onSignInWithGoogle && (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    fontSize: 11,
                    color: muted,
                    margin: "2px 0",
                  }}
                >
                  <span style={{ flex: 1, height: 1, background: line }} />
                  <span>{isAr ? "أو" : "or"}</span>
                  <span style={{ flex: 1, height: 1, background: line }} />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    bumpPulse(1.4);
                    void onSignInWithGoogle();
                  }}
                  style={{
                    minHeight: 48,
                    borderRadius: 16,
                    border: `1px solid ${line}`,
                    background: inputBg,
                    color: ink,
                    fontWeight: 600,
                    fontSize: 14,
                    cursor: busy ? "wait" : "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 10,
                    transition: "background 0.2s ease, transform 0.2s ease",
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.24 0-5.99-2.19-6.97-5.14H1.03v3.14C3.04 21.17 7.19 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.03 14.03a7.17 7.17 0 0 1 0-4.06V6.83H1.03a12.01 12.01 0 0 0 0 10.34l4-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.83c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.19 0 3.04 2.83 1.03 6.83l4 3.14C6.01 7.02 8.76 4.83 12 4.83Z"
                    />
                  </svg>
                  <span>{isAr ? "المتابعة باستخدام Google" : "Continue with Google"}</span>
                </button>
              </>
            )}

            {authError && (
              <Alert kind="error" dir="auto">
                {authError}
              </Alert>
            )}
          </>
        )}

        {/* Bottom utility row matching Login_dynamic_ece20487.html: pause/play, theme, language */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: `1px solid ${line}`,
            paddingTop: 10,
            fontSize: 13,
          }}
        >
          <button
            type="button"
            onClick={() => setMotionHeld((prev) => !prev)}
            aria-label={motionHeld ? (isAr ? "تشغيل الحركة" : "Play motion") : (isAr ? "إيقاف الحركة" : "Pause motion")}
            title={motionHeld ? "Play motion" : "Pause motion"}
            style={{
              minHeight: 38,
              minWidth: 38,
              borderRadius: 12,
              border: 0,
              background: "transparent",
              color: ink,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {motionHeld ? <Play size={16} /> : <Pause size={16} />}
          </button>

          <button
            type="button"
            onClick={() => {
              bumpPulse(0.6);
              setDark((prev) => !prev);
            }}
            style={{
              minHeight: 38,
              borderRadius: 12,
              border: 0,
              background: "transparent",
              color: ink,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            {dark ? <Sun size={15} /> : <Moon size={15} />}
            <span>{dark ? (isAr ? "فاتح" : "Light") : (isAr ? "داكن" : "Dark")}</span>
          </button>

          {setLang && (
            <button
              type="button"
              onClick={() => {
                bumpPulse(0.5);
                setLang(isAr ? "en" : "ar");
              }}
              style={{
                minHeight: 38,
                borderRadius: 12,
                border: 0,
                background: "transparent",
                color: ink,
                cursor: "pointer",
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              {isAr ? "English" : "العربية"}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
