import { useEffect, useState, type FormEvent } from "react";
import { LovableMark } from "@lovable.dev/cloud-auth-js/react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Mail,
  Moon,
  Smartphone,
  Sun,
  User,
  UserPlus,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { brandAssets } from "./assets.js";
import { requestPasswordReset } from "./authBridge.js";
import type { Language } from "./i18n.js";
import type { NoticeType } from "./types.js";
import { Alert } from "./components.js";
import { PWAInstallButton } from "./PWAInstallButton.js";

type LoginAuthState = "signedout" | "setup" | "unassigned";
type CardSubMode = "login" | "forgot" | "mobile";

interface LoginViewProps {
  auth: LoginAuthState;
  dark: boolean;
  setDark: (next: boolean | ((prev: boolean) => boolean)) => void;
  lang: Language;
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
  onSignInWithGoogle: () => Promise<void>;
  onSignInWithLovable: () => Promise<void>;
  onLogout: () => Promise<void>;
  onIdentityLoaded: () => Promise<void>;
  notify: (message: string, type?: NoticeType) => void;
}

export function LoginView({
  auth,
  dark,
  setDark,
  lang,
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
  onSignInWithGoogle,
  onSignInWithLovable,
  onLogout,
  onIdentityLoaded,
  notify,
}: LoginViewProps) {
  const [subMode, setSubMode] = useState<CardSubMode>("login");
  const [showPassword, setShowPassword] = useState(false);

  const [resetEmail, setResetEmail] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<{
    kind: "success" | "info" | "error";
    message: string;
  } | null>(null);

  const [mobilePhone, setMobilePhone] = useState("");
  const [mobileOtp, setMobileOtp] = useState("");
  const [mobileStep, setMobileStep] = useState<"phone" | "otp">("phone");
  const [mobileBusy, setMobileBusy] = useState(false);
  const [mobileNotice, setMobileNotice] = useState<{
    kind: "success" | "info" | "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    if (auth !== "signedout") setSubMode("login");
  }, [auth]);

  const openForgotMode = () => {
    setAuthError(null);
    setResetNotice(null);
    if (loginEmail.includes("@")) setResetEmail(loginEmail.trim());
    setSubMode("forgot");
  };

  const openMobileMode = () => {
    setAuthError(null);
    setMobileNotice(null);
    setMobileStep("phone");
    setMobileOtp("");
    setSubMode("mobile");
  };

  const backToLogin = () => {
    setAuthError(null);
    setResetNotice(null);
    setMobileNotice(null);
    setSubMode("login");
  };

  const handleForgotSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = resetEmail.trim().toLowerCase();
    if (!trimmed.includes("@")) {
      setResetNotice({
        kind: "info",
        message:
          "Staff accounts using a username only should ask a manager to reset their password in Team & Access.",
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
        message: `Password reset instructions sent to ${trimmed}.`,
      });
      notify("Password reset link sent.", "success");
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Could not send password reset email.";
      setResetNotice({ kind: "error", message });
    } finally {
      setResetBusy(false);
    }
  };

  const handleSendMobileOtp = async (event: FormEvent) => {
    event.preventDefault();
    const phone = mobilePhone.trim().replace(/[^\d+]/g, "");
    if (phone.length < 8) {
      setMobileNotice({
        kind: "error",
        message: "Enter a valid mobile number with country code (e.g. +201012345678).",
      });
      return;
    }
    setMobileBusy(true);
    setMobileNotice(null);
    try {
      const { error } = await supabase.auth.signInWithOtp({ phone });
      if (error) throw error;
      setMobileStep("otp");
      setMobileNotice({ kind: "success", message: `Verification code sent to ${phone}.` });
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : "Mobile verification is not configured on this workspace yet.";
      setMobileNotice({ kind: "error", message });
    } finally {
      setMobileBusy(false);
    }
  };

  const handleVerifyMobileOtp = async (event: FormEvent) => {
    event.preventDefault();
    const phone = mobilePhone.trim().replace(/[^\d+]/g, "");
    const token = mobileOtp.trim();
    if (!token) {
      setMobileNotice({ kind: "error", message: "Enter the 6-digit verification code." });
      return;
    }
    setMobileBusy(true);
    setMobileNotice(null);
    try {
      const { error } = await supabase.auth.verifyOtp({ phone, token, type: "sms" });
      if (error) throw error;
      notify("Signed in securely.", "success");
      await onIdentityLoaded();
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Invalid or expired verification code.";
      setMobileNotice({ kind: "error", message });
    } finally {
      setMobileBusy(false);
    }
  };

  const CardLogoHeader = (
    <div className="login-card-brand" aria-label="PLAYPAUSE">
      <div className="login-card-wordmark">
        <span className="word-play">PLAY</span>
        <span className="word-pause">PAUSE</span>
      </div>
      <img className="login-card-emblem" src={brandAssets.logoSymbol} alt="" />
    </div>
  );

  return (
    <main className={`auth-page ${dark ? "auth-dark" : "auth-light"}`} dir="ltr">
      <div className="auth-studio-backdrop" aria-hidden="true">
        <div className="auth-studio-wall" />
        <div className="auth-studio-floor" />
      </div>

      <header className="auth-top-brand">
        <div className="auth-brand-title">
          <span className="brand-play">PLAY</span>
          <span className="brand-pause">PAUSE</span>
          <span className="brand-os">Operating System</span>
        </div>
      </header>

      <div className="auth-stage">
        <div className="auth-hero-stage" aria-hidden="true">
          <img
            src={brandAssets.loginSceneLight}
            alt=""
            className={`auth-hero-img is-light${!dark ? " active" : ""}`}
            decoding="async"
          />
          <img
            src={brandAssets.loginSceneDark}
            alt=""
            className={`auth-hero-img is-dark${dark ? " active" : ""}`}
            decoding="async"
          />
        </div>

        <section className="auth-card-column" aria-label="Sign in">
          <div className="auth-card">
            {CardLogoHeader}

            {auth === "setup" ? (
              <>
                <h1 className="auth-heading">{text("setupManager")}</h1>
                <p className="auth-copy">{text("ownerSetupCopy")}</p>
                <form className="auth-form" onSubmit={(event) => void onSignUp(event)}>
                  <div className="auth-pill-field">
                    <span className="auth-pill-badge" aria-hidden="true">
                      <User size={15} strokeWidth={2.3} />
                    </span>
                    <input
                      className="auth-pill-input"
                      autoComplete="name"
                      placeholder="Full Name"
                      aria-label="Full Name"
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      required
                      maxLength={80}
                    />
                  </div>
                  <div className="auth-pill-field">
                    <span className="auth-pill-badge" aria-hidden="true">
                      <User size={15} strokeWidth={2.3} />
                    </span>
                    <input
                      className="auth-pill-input"
                      autoComplete="username"
                      autoCapitalize="none"
                      placeholder="Username"
                      aria-label="Username"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      required
                      minLength={3}
                      maxLength={32}
                      pattern="[A-Za-z0-9._\-]+"
                    />
                  </div>
                  <div className="auth-pill-field">
                    <span className="auth-pill-badge" aria-hidden="true">
                      <Lock size={15} strokeWidth={2.3} />
                    </span>
                    <input
                      className="auth-pill-input"
                      autoComplete="new-password"
                      type={showPassword ? "text" : "password"}
                      placeholder="Password"
                      aria-label="Password"
                      value={localPassword}
                      onChange={(e) => setLocalPassword(e.target.value)}
                      required
                      minLength={8}
                      maxLength={128}
                    />
                    <button
                      type="button"
                      className="auth-eye-btn"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  <button type="submit" className="auth-login-btn" disabled={busy}>
                    <UserPlus size={17} />
                    <span>{busy ? "Creating..." : text("createOwnerAccount")}</span>
                  </button>
                  {signupSent && <Alert kind="info">{text("checkEmail")}</Alert>}
                </form>
              </>
            ) : auth === "unassigned" ? (
              <>
                <h1 className="auth-heading">Account Not Assigned</h1>
                <p className="auth-copy">{text("noAccount")}</p>
                <div className="auth-form">
                  <Alert kind="warning">{text("noAccount")}</Alert>
                  <button
                    type="button"
                    className="auth-login-btn"
                    disabled={busy}
                    onClick={() => void onLogout()}
                  >
                    <LogOut size={17} />
                    <span>{text("logout")}</span>
                  </button>
                </div>
              </>
            ) : subMode === "forgot" ? (
              <>
                <h1 className="auth-heading">Reset Password</h1>
                <p className="auth-copy">Enter your account email or ask a manager</p>
                <form className="auth-form" onSubmit={(event) => void handleForgotSubmit(event)}>
                  <div className="auth-pill-field">
                    <span className="auth-pill-badge" aria-hidden="true">
                      <Mail size={15} strokeWidth={2.3} />
                    </span>
                    <input
                      className="auth-pill-input"
                      type="text"
                      autoComplete="email"
                      autoCapitalize="none"
                      placeholder="Email or Username"
                      aria-label="Email or Username"
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      required
                      maxLength={191}
                    />
                  </div>
                  <button type="submit" className="auth-login-btn" disabled={resetBusy}>
                    <span>{resetBusy ? "Sending..." : "Send Reset Link"}</span>
                    <ArrowRight size={17} strokeWidth={2.4} />
                  </button>
                  {resetNotice && <Alert kind={resetNotice.kind}>{resetNotice.message}</Alert>}
                  <button type="button" className="auth-back-link" onClick={backToLogin}>
                    <ArrowLeft size={14} />
                    <span>Back to Login</span>
                  </button>
                </form>
              </>
            ) : subMode === "mobile" ? (
              <>
                <h1 className="auth-heading">Mobile Sign In</h1>
                <p className="auth-copy">
                  {mobileStep === "phone"
                    ? "Enter your mobile number to receive a code"
                    : "Enter the SMS verification code"}
                </p>
                {mobileStep === "phone" ? (
                  <form className="auth-form" onSubmit={(event) => void handleSendMobileOtp(event)}>
                    <div className="auth-pill-field">
                      <span className="auth-pill-badge" aria-hidden="true">
                        <Smartphone size={15} strokeWidth={2.3} />
                      </span>
                      <input
                        className="auth-pill-input"
                        type="tel"
                        autoComplete="tel"
                        placeholder="+20 10 1234 5678"
                        aria-label="Mobile number"
                        value={mobilePhone}
                        onChange={(e) => setMobilePhone(e.target.value)}
                        required
                        maxLength={24}
                      />
                    </div>
                    <button type="submit" className="auth-login-btn" disabled={mobileBusy}>
                      <span>{mobileBusy ? "Sending..." : "Send Code"}</span>
                      <ArrowRight size={17} strokeWidth={2.4} />
                    </button>
                    {mobileNotice && <Alert kind={mobileNotice.kind}>{mobileNotice.message}</Alert>}
                    <button type="button" className="auth-back-link" onClick={backToLogin}>
                      <ArrowLeft size={14} />
                      <span>Back to Login</span>
                    </button>
                  </form>
                ) : (
                  <form
                    className="auth-form"
                    onSubmit={(event) => void handleVerifyMobileOtp(event)}
                  >
                    <div className="auth-pill-field">
                      <span className="auth-pill-badge" aria-hidden="true">
                        <Lock size={15} strokeWidth={2.3} />
                      </span>
                      <input
                        className="auth-pill-input"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        placeholder="6-digit SMS code"
                        aria-label="Verification code"
                        value={mobileOtp}
                        onChange={(e) => setMobileOtp(e.target.value)}
                        required
                        maxLength={12}
                      />
                    </div>
                    <button type="submit" className="auth-login-btn" disabled={mobileBusy}>
                      <span>{mobileBusy ? "Verifying..." : "Verify & Login"}</span>
                      <ArrowRight size={17} strokeWidth={2.4} />
                    </button>
                    {mobileNotice && <Alert kind={mobileNotice.kind}>{mobileNotice.message}</Alert>}
                    <button type="button" className="auth-back-link" onClick={backToLogin}>
                      <ArrowLeft size={14} />
                      <span>Back to Login</span>
                    </button>
                  </form>
                )}
              </>
            ) : (
              <>
                <h1 className="auth-heading">Welcome Back</h1>
                <p className="auth-copy">Please enter your details to sign in</p>

                <form className="auth-form" onSubmit={(event) => void onSignIn(event)}>
                  <div className="auth-pill-field">
                    <span className="auth-pill-badge" aria-hidden="true">
                      <User size={15} strokeWidth={2.3} />
                    </span>
                    <input
                      className="auth-pill-input"
                      type="text"
                      autoComplete="username"
                      autoCapitalize="none"
                      placeholder="Email or Username"
                      aria-label="Email or Username"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      required
                      maxLength={191}
                    />
                  </div>

                  <div className="auth-pill-field">
                    <span className="auth-pill-badge" aria-hidden="true">
                      <Lock size={15} strokeWidth={2.3} />
                    </span>
                    <input
                      className="auth-pill-input"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="Password"
                      aria-label="Password"
                      value={localPassword}
                      onChange={(e) => setLocalPassword(e.target.value)}
                      required
                      maxLength={128}
                    />
                    <button
                      type="button"
                      className="auth-eye-btn"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>

                  <div className="auth-forgot-row">
                    <button type="button" className="auth-forgot-link" onClick={openForgotMode}>
                      Forgot Password?
                    </button>
                  </div>

                  <button type="submit" className="auth-login-btn" disabled={busy}>
                    <span>{busy ? "Signing in..." : "Login"}</span>
                    <ArrowRight size={17} strokeWidth={2.4} />
                  </button>
                </form>

                <div className="auth-social-block">
                  <div className="auth-divider">
                    <span>or continue with</span>
                  </div>

                  <div className="auth-social-row">
                    {import.meta.env.VITE_GOOGLE_OAUTH_ENABLED !== "false" && (
                      <button
                        type="button"
                        className="auth-social-item"
                        disabled={busy}
                        onClick={() => void onSignInWithGoogle()}
                      >
                        <span className="auth-social-circle">
                          <svg
                            aria-hidden="true"
                            width="21"
                            height="21"
                            viewBox="0 0 24 24"
                            xmlns="http://www.w3.org/2000/svg"
                          >
                            <path
                              fill="#4285F4"
                              d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                            />
                            <path
                              fill="#34A853"
                              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                            />
                            <path
                              fill="#FBBC05"
                              d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                            />
                            <path
                              fill="#EA4335"
                              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                            />
                          </svg>
                        </span>
                        <span className="auth-social-label">Google</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="auth-social-item"
                      disabled={busy}
                      onClick={() => void onSignInWithLovable()}
                    >
                      <span className="auth-social-circle">
                        <LovableMark className="auth-lovable-mark" />
                      </span>
                      <span className="auth-social-label">Lovable</span>
                    </button>

                    <button
                      type="button"
                      className="auth-social-item"
                      disabled={busy}
                      onClick={openMobileMode}
                    >
                      <span className="auth-social-circle auth-mobile-circle">
                        <Smartphone size={20} strokeWidth={2.1} />
                      </span>
                      <span className="auth-social-label">Mobile No.</span>
                    </button>
                  </div>

                  {authError && <Alert kind="error">{authError}</Alert>}
                </div>
              </>
            )}
          </div>

          <div className="auth-card-reflection" aria-hidden="true">
            <div className="auth-reflection-btn" />
            <div className="auth-reflection-divider">or continue with</div>
            <div className="auth-reflection-circles">
              <span />
              <span />
              <span />
            </div>
          </div>
        </section>
      </div>

      <div className="auth-theme-dock">
        <div className="auth-dock-row">
          <PWAInstallButton lang={lang} variant="login" />
          <button
            type="button"
            role="switch"
            aria-checked={dark}
            aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
            className={`auth-theme-toggle${dark ? " is-dark" : " is-light"}`}
            onClick={() => setDark((prev) => !prev)}
          >
            <span className="auth-toggle-thumb" aria-hidden="true" />
            <span className="auth-toggle-slot is-sun" aria-hidden="true">
              <Sun size={17} strokeWidth={2.2} />
            </span>
            <span className="auth-toggle-slot is-moon" aria-hidden="true">
              <Moon size={16} strokeWidth={2.2} />
            </span>
          </button>
        </div>
        <div className="auth-theme-toggle-reflection" aria-hidden="true">
          <Sun size={15} />
          <Moon size={14} />
        </div>
      </div>
    </main>
  );
}
