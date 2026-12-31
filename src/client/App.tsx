import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { configureSupabaseClient, isSupabaseClientConfigured, supabase } from "@/integrations/supabase/client";
import { ensureSupabasePrimaryClient, getOAuthRedirectUrl } from "./backendAdapter.js";
import {
  AlertTriangle,
  Bell,
  Boxes,
  Clock,
  Coffee,
  Eye,
  EyeOff,
  FileBarChart2,
  Grid,
  LayoutDashboard,
  Lock,
  LogOut,
  MessageSquare,
  Moon,
  PenLine,
  Settings,
  ShieldCheck,
  Sun,
  Unlock,
  Users,
  WalletCards,
  Baby,
  BadgePercent,
  RefreshCw,
  ClipboardList,
  X,
} from "lucide-react";
import {
  AUTH_EXPIRED_EVENT,
  clearCachedSupabaseToken,
  completeGoogleOAuthSession,
  isStandaloneSession,
  requestGoogleOAuthUrl,
  setStandaloneMode,
  signInWithUsername,
  setupOwnerAccount,
  signOutEverywhere,
} from "./authBridge.js";
import { api, formatMoney, idempotencyKey } from "./api.js";
import { brandAssets, shortcutAssets } from "./assets.js";
import {
  flushOfflineQueue,
  readOfflineQueue,
  subscribeOfflineQueue,
  subscribeSyncSignals,
} from "./offlineQueue.js";
import { t as translate, type Language } from "./i18n.js";
import { canAccessPage, hasAnyPermission, hasPermission } from "../shared/permissions.js";
import type {
  AppData,
  Notice,
  NoticeType,
  NetworkState,
  OnlineMember,
  Role,
  User,
} from "./types.js";
import { LoginView } from "./LoginView.js";
import { PlayPauseAiWidget } from "./components/PlayPauseAiWidget.js";
import { OfflineIndicator, PWAInstallButton } from "./PWAInstallButton.js";
import { registerPlayPauseServiceWorker } from "./usePWAInstall.js";
import {
  DashboardView,
  AuditView,
  KidsView,
  CafeView,
  MenuView,
  PricingView,
  MembershipsView,
  ShiftsView,
  InventoryView,
  ReportsView,
  TeamView,
  MessagesView,
  SettingsView,
  MessengerWidget,
} from "./views.js";

class WorkspaceErrorBoundary extends Component<
  { lang: Language; children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { lang: Language; children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || "Unexpected view error" };
  }
  override componentDidCatch(_error: Error, _info: ErrorInfo) {
    /* Handled gracefully in fallback UI */
  }
  override render() {
    if (this.state.hasError) {
      const ar = this.props.lang === "ar";
      return (
        <div className="pp-error-boundary-card" role="alert">
          <AlertTriangle size={28} style={{ color: "var(--danger)" }} />
          <h3>
            {ar ? "تعذر عرض هذه الصفحة مؤقتاً" : "This workspace section encountered an error"}
          </h3>
          <p>{this.state.message}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => this.setState({ hasError: false, message: "" })}
          >
            <RefreshCw size={15} />
            {ar ? "إعادة المحاولة" : "Retry Section"}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const emptyData: AppData = {
  tickets: [],
  menu: { categories: [], items: [] },
  orders: [],
  tables: [],
  memberships: { enabled: false, plans: [], memberships: [] },
  customers: [],
  shifts: [],
  inventory: [],
  users: [],
  invites: [],
  messages: [],
  imports: [],
  audit: [],
};

export type Page =
  | "dashboard"
  | "kids"
  | "cafe"
  | "menu"
  | "pricing"
  | "memberships"
  | "shifts"
  | "inventory"
  | "reports"
  | "audit"
  | "team"
  | "messages"
  | "settings";

type AuthState = "loading" | "signedout" | "setup" | "unassigned" | "ready";

function safeStored(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

const pages: Array<{ key: Page; label: string; roles: Role[]; icon: any }> = [
  { key: "dashboard", label: "dashboard", roles: ["management"], icon: LayoutDashboard },
  { key: "kids", label: "kids", roles: ["management", "kids_cashier"], icon: Baby },
  { key: "cafe", label: "cafe", roles: ["management", "cafe_cashier"], icon: Coffee },
  { key: "menu", label: "menu", roles: ["management", "cafe_cashier"], icon: ClipboardList },
  { key: "pricing", label: "pricing", roles: ["management"], icon: BadgePercent },
  { key: "memberships", label: "memberships", roles: ["management", "kids_cashier"], icon: Users },
  {
    key: "shifts",
    label: "shifts",
    roles: ["management", "kids_cashier", "cafe_cashier"],
    icon: WalletCards,
  },
  { key: "inventory", label: "inventory", roles: ["management"], icon: Boxes },
  { key: "audit", label: "auditLog", roles: ["management"], icon: PenLine },
  { key: "team", label: "team", roles: ["management"], icon: ShieldCheck },
  { key: "settings", label: "settings", roles: ["management"], icon: Settings },
];

const roleHome: Record<Role, Page> = {
  management: "dashboard",
  kids_cashier: "kids",
  cafe_cashier: "cafe",
};
const statusText: Record<NetworkState, string> = {
  connecting: "connecting",
  online: "online",
  offline: "offline",
  error: "error",
};

function playAlertTone(frequency = 880) {
  try {
    const Context = window.AudioContext;
    if (!Context) return;
    const context = new Context();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.035, context.currentTime);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.16);
    oscillator.onended = () => {
      void context.close();
    };
  } catch {
    /* Browsers may block audio before interaction */
  }
}

export function App() {
  const [auth, setAuth] = useState<AuthState>("loading");
  const [me, setMe] = useState<User | null>(null);
  const [signupSent] = useState(false);
  const [ownerName, setOwnerName] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [localPassword, setLocalPassword] = useState("");
  const [lang, setLang] = useState<Language>("ar");
  const theme = "claymorphism" as const;
  // Login page defaults to Dark theme; intro animation & workspace system default to Light theme.
  const [loginDark, setLoginDark] = useState(true);
  const [dark, setDark] = useState(false);
  const [prefsReady, setPrefsReady] = useState(false);
  const [page, setPage] = useState<Page>("dashboard");
  const [data, setData] = useState<AppData>(emptyData);
  const [onlineStaff, setOnlineStaff] = useState<OnlineMember[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [network, setNetwork] = useState<NetworkState>("connecting");
  const [lastSynced, setLastSynced] = useState<number | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [, setClock] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setClock((x) => x + 1), 15_000);
    return () => window.clearInterval(t);
  }, []);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [locked, setLocked] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState("");
  const [showUnlockPassword, setShowUnlockPassword] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [liveDateTime, setLiveDateTime] = useState<{ date: string; time: string } | null>(null);
  const [splashPhase, setSplashPhase] = useState<"show" | "out" | "gone">("show");
  const splashTimersRef = useRef<number[]>([]);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const channelRef = useRef<any>(null);
  const presenceRef = useRef<any>(null);
  const realtimeConnectedRef = useRef(false);
  const reloadTimer = useRef<number | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const refreshInFlightRef = useRef<Promise<{ complete: boolean; failed: Array<keyof AppData> }> | null>(null);
  const refreshPendingRef = useRef(false);
  const lastSyncCursorRef = useRef<string | null>(null);
  const forceReconnectRef = useRef<(() => void) | null>(null);
  const seenEvents = useRef(new Set<string>());
  const text = useCallback((key: string) => translate(lang, key), [lang]);

  const playIntroSplash = useCallback(() => {
    for (const timer of splashTimersRef.current) window.clearTimeout(timer);
    splashTimersRef.current = [];
    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const holdMs = prefersReduced ? 160 : 1320;
    const fadeMs = prefersReduced ? 160 : 460;
    setSplashPhase("show");
    const outTimer = window.setTimeout(() => setSplashPhase("out"), holdMs);
    const goneTimer = window.setTimeout(() => setSplashPhase("gone"), holdMs + fadeMs);
    splashTimersRef.current = [outTimer, goneTimer];
  }, []);

  // Play enhanced startup splash once on genuine app open/reload; never blocks auth/API
  useEffect(() => {
    playIntroSplash();
    return () => {
      for (const timer of splashTimersRef.current) window.clearTimeout(timer);
      splashTimersRef.current = [];
    };
  }, [playIntroSplash]);

  // Ensure Supabase primary client is configured from env vars on mount
  useEffect(() => {
    ensureSupabasePrimaryClient();
  }, []);

  // Hydration-safe date/time display updated every 15s on client mount
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const locale = lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
      setLiveDateTime({
        date: now.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" }),
        time: now.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }),
      });
    };
    updateClock();
    const timer = window.setInterval(updateClock, 15_000);
    return () => window.clearInterval(timer);
  }, [lang]);

  useEffect(() => {
    if (!notifOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNotifOpen(false);
    };
    const onPointer = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [notifOpen]);

  const notify = useCallback((message: string, type: NoticeType = "info") => {
    const id = idempotencyKey();
    setNotices((previous) => [...previous.slice(-3), { id, message, type }]);
    window.setTimeout(() => setNotices((previous) => previous.filter((x) => x.id !== id)), 5500);
  }, []);

  const identityInFlightRef = useRef<Promise<void> | null>(null);
  const authRef = useRef(auth);
  authRef.current = auth;

  const loadIdentity = useCallback(async () => {
    if (identityInFlightRef.current) return identityInFlightRef.current;
    const run = (async () => {
      try {
        let result = await api<any>("/api/public/me");
        const configuredNow =
          result?.supabaseConfig?.url && result?.supabaseConfig?.publishableKey
            ? configureSupabaseClient(
                result.supabaseConfig.url,
                result.supabaseConfig.publishableKey,
              )
            : false;
        if (configuredNow && !result?.user) {
          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData?.session?.access_token) {
            result = await api<any>("/api/public/me");
          }
        }
        if (result?.user) {
          if (result.user.authMethod === "local") setStandaloneMode(true);
          const nextUser = result.user as User;
          setMe(nextUser);
          setAuth("ready");
          setAuthError(null);
          setPage((prev) => {
            const allowed = pages.filter((p) => canAccessPage(nextUser, p.key)).map((p) => p.key);
            if (
              !canAccessPage(nextUser, "dashboard") &&
              hasPermission(nextUser, "view_financial_reports")
            ) {
              allowed.push("reports");
            }
            return allowed.includes(prev) ? prev : roleHome[nextUser.role as Role];
          });
        } else if (result?.setupRequired) {
          setMe(null);
          setAuth("setup");
        } else if (result?.accountNotAssigned) {
          setMe(null);
          setAuth("unassigned");
        } else {
          setMe(null);
          setAuth("signedout");
        }
      } catch (err: any) {
        const status = Number(err?.status || 0);
        const isTransient = status === 0 || status >= 500 || status === 429 || err?.name === "TypeError";
        // Preserve already active session across transient network/server blips instead of logging staff out.
        if (isTransient && authRef.current === "ready") {
          setNetwork("connecting");
          return;
        }
        if (err?.code === "database_unavailable" && err?.message) {
          setAuthError(String(err.message));
        }
        setMe(null);
        setAuth("signedout");
      }
    })().finally(() => {
      identityInFlightRef.current = null;
    });
    identityInFlightRef.current = run;
    return run;
  }, []);

  const refresh = useCallback(async (): Promise<{ complete: boolean; failed: Array<keyof AppData> }> => {
    if (!me) return { complete: true, failed: [] as Array<keyof AppData> };
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setNetwork("offline");
      return { complete: false, failed: ["bootstrap"] as Array<keyof AppData> };
    }
    if (refreshInFlightRef.current) {
      refreshPendingRef.current = true;
      return refreshInFlightRef.current;
    }

    const executeRefresh = async (): Promise<{ complete: boolean; failed: Array<keyof AppData> }> => {
      const jobs: Array<[keyof AppData, string]> = [
        ["bootstrap", "/api/public/bootstrap"],
        ["messages", "/api/public/messages"],
      ];
      if (hasAnyPermission(me, ["view_kids", "issue_kids_tickets", "extend_kids_sessions"])) {
        jobs.push(
          ["tickets", "/api/public/kids/tickets?status=all"],
          ["memberships", "/api/public/memberships"],
          ["customers", "/api/public/customers"],
        );
      }
      if (
        hasAnyPermission(me, [
          "view_cafe",
          "operate_cafe_pos",
          "view_cafe_invoices",
          "manage_cafe_tables",
        ])
      ) {
        jobs.push(
          [
            "menu",
            `/api/public/menu${hasAnyPermission(me, ["manage_prices", "manage_offers"]) ? "?includeInactive=true" : ""}`,
          ],
          ["orders", "/api/public/cafe/orders"],
          ["tables", "/api/public/cafe/tables"],
        );
      }
      if (hasPermission(me, "view_shift_reports")) {
        jobs.push(["shifts", "/api/public/shifts"]);
      }
      if (hasAnyPermission(me, ["view_inventory", "manage_inventory"])) {
        jobs.push(
          ["inventory", "/api/public/inventory"],
          ["wasteReport", "/api/public/inventory/waste-report?days=7"],
        );
      }
      if (hasAnyPermission(me, ["view_employees", "manage_employees"])) {
        jobs.push(["users", "/api/public/team/users"]);
      }
      if (hasPermission(me, "view_financial_reports")) {
        jobs.push(["report", "/api/public/reports/daily"]);
      }
      if (hasAnyPermission(me, ["manage_prices", "manage_offers"])) {
        jobs.push(["imports", "/api/public/menu/imports"]);
      }
      if (hasAnyPermission(me, ["view_employees", "view_financial_reports"])) {
        jobs.push(["audit", "/api/public/audit?limit=100"]);
      }

      const results = await Promise.allSettled(jobs.map(([, path]) => api<any>(path)));
      const failed = results.flatMap((result, index) =>
        result.status === "rejected" ? [jobs[index]![0]] : [],
      );
      const next: Partial<AppData> = {};
      results.forEach((result, index) => {
        if (result.status !== "fulfilled") return;
        const key = jobs[index]![0];
        const value = result.value;
        if (key === "bootstrap") next.bootstrap = value;
        else if (key === "tickets") next.tickets = value.tickets || [];
        else if (key === "menu") next.menu = value;
        else if (key === "orders") next.orders = value.orders || [];
        else if (key === "tables") next.tables = value.tables || [];
        else if (key === "memberships") next.memberships = value;
        else if (key === "customers") next.customers = value.customers || [];
        else if (key === "shifts") next.shifts = value.shifts || [];
        else if (key === "inventory") next.inventory = value.items || [];
        else if (key === "wasteReport") next.wasteReport = value;
        else if (key === "users") next.users = value.users || [];
        else if (key === "invites") next.invites = value.invites || [];
        else if (key === "report") next.report = value;
        else if (key === "imports") next.imports = value.imports || [];
        else if (key === "audit") next.audit = value.entries || [];
        else if (key === "messages") next.messages = value.messages || [];
      });
      setData((previous) => ({ ...previous, ...next }));
      const bootstrapSucceeded = !failed.includes("bootstrap");
      const anySucceeded = results.some((x) => x.status === "fulfilled");
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setNetwork("offline");
      } else if (bootstrapSucceeded && anySucceeded) {
        setNetwork("online");
      } else if (!anySucceeded) {
        setNetwork("error");
      }
      if (anySucceeded) setLastSynced(Date.now());
      return { complete: failed.length === 0, failed };
    };

    const promise = (async () => {
      let lastResult = await executeRefresh();
      // If another event arrived while this fetch was running, perform one trailing catch-up fetch.
      let loops = 0;
      while (refreshPendingRef.current && loops < 2) {
        refreshPendingRef.current = false;
        loops += 1;
        lastResult = await executeRefresh();
      }
      return lastResult;
    })().finally(() => {
      refreshInFlightRef.current = null;
      if (refreshPendingRef.current) {
        refreshPendingRef.current = false;
        window.setTimeout(() => void refresh(), 80);
      }
    });

    refreshInFlightRef.current = promise;
    return promise;
  }, [me]);

  // Hydrate browser-only preferences after mount so initial client render matches SSR HTML
  useEffect(() => {
    const storedLang = safeStored("PLAYPAUSE_LANGUAGE") || safeStored("pp_lang_v2");
    if (storedLang === "en") setLang("en");
    // Workspace defaults to Light unless user explicitly toggled it inside the app.
    const storedWorkspaceTheme = safeStored("PLAYPAUSE_WORKSPACE_THEME");
    if (storedWorkspaceTheme === "dark") setDark(true);
    try {
      if (window.sessionStorage.getItem("PLAYPAUSE_LOCKED") === "1") setLocked(true);
    } catch {
      /* storage unavailable */
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) setNetwork("offline");
    registerPlayPauseServiceWorker();
    setPrefsReady(true);
  }, []);

  const toggleWorkspaceDark = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setDark((prev) => {
      const resolved = typeof next === "function" ? next(prev) : next;
      try {
        localStorage.setItem("PLAYPAUSE_WORKSPACE_THEME", resolved ? "dark" : "light");
      } catch {
        /* storage may be unavailable */
      }
      return resolved;
    });
  }, []);

  useEffect(() => {
    if (!launcherOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLauncherOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [launcherOpen]);

  // Document language / RTL / unified theme / light-dark sync
  // Keep <html> light during intro splash & unauthenticated login (LoginView manages its own auth-dark/auth-light).
  useEffect(() => {
    if (!prefsReady) return;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.documentElement.dataset.theme = "claymorphism";
    const applyDarkToDocument = auth === "ready" ? dark : false;
    document.documentElement.classList.toggle("dark", applyDarkToDocument);
    try {
      localStorage.setItem("PLAYPAUSE_LANGUAGE", lang);
      localStorage.setItem("pp_lang_v2", lang);
      localStorage.setItem("PLAYPAUSE_THEME", "claymorphism");
    } catch {
      /* storage may be unavailable */
    }
  }, [prefsReady, lang, dark, auth]);

  // Handle OAuth popup return when Supabase redirects back to window.location.origin inside popup,
  // as well as COOP fallback (?oauth=google_complete) when window.opener was severed.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));

    if (searchParams.get("oauth") === "google_complete") {
      searchParams.delete("oauth");
      const cleanQuery = searchParams.toString();
      window.history.replaceState(
        {},
        document.title,
        `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash}`,
      );
      void completeGoogleOAuthSession()
        .then(async () => {
          playIntroSplash();
          await loadIdentity();
        })
        .catch(() => {
          void loadIdentity();
        });
      return;
    }

    const oauthCode = searchParams.get("code");
    const oauthError =
      searchParams.get("error_description") ||
      searchParams.get("error") ||
      hashParams.get("error_description") ||
      hashParams.get("error");
    const hasAccessToken = hashParams.has("access_token");

    if (window.opener && window.opener !== window && (oauthCode || oauthError || hasAccessToken)) {
      if (oauthError) {
        try {
          window.opener.postMessage(
            { type: "OAUTH_AUTH_ERROR", error: oauthError },
            window.location.origin,
          );
        } catch {
          /* ignore opener messaging failure */
        }
        window.close();
        return;
      }

      const timer = window.setTimeout(async () => {
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData?.session?.access_token) {
            window.opener.postMessage({ type: "OAUTH_AUTH_SUCCESS" }, window.location.origin);
            window.close();
            return;
          }
          if (oauthCode) {
            window.opener.postMessage(
              { type: "OAUTH_PKCE_CODE", code: oauthCode },
              window.location.origin,
            );
            window.close();
          }
        } catch {
          if (oauthCode && window.opener) {
            window.opener.postMessage(
              { type: "OAUTH_PKCE_CODE", code: oauthCode },
              window.location.origin,
            );
            window.close();
          }
        }
      }, 150);

      return () => window.clearTimeout(timer);
    }

    void loadIdentity();
  }, [loadIdentity, playIntroSplash]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleAuthExpired = () => {
      if (authRef.current !== "ready") return;
      clearCachedSupabaseToken();
      lastSyncCursorRef.current = null;
      setMe(null);
      setData(emptyData);
      setOnlineStaff([]);
      setLocked(false);
      setAuth("signedout");
      setNetwork("offline");
      notify(
        lang === "ar"
          ? "انتهت صلاحية الجلسة. يرجى تسجيل الدخول مرة أخرى."
          : "Your session expired. Please sign in again.",
        "warning",
      );
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
  }, [lang, notify]);

  useEffect(() => {
    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "TOKEN_REFRESHED") {
        // Keep the live Realtime WebSocket authenticated with the refreshed JWT so sync never stalls.
        const jwt = session?.access_token;
        if (jwt && typeof (supabase as any).realtime?.setAuth === "function") {
          void Promise.resolve((supabase as any).realtime.setAuth(jwt)).catch(() => {});
        }
        if (!realtimeConnectedRef.current) {
          forceReconnectRef.current?.();
        }
      } else if (event === "SIGNED_IN" || event === "USER_UPDATED") {
        void loadIdentity();
      } else if (event === "SIGNED_OUT") {
        clearCachedSupabaseToken();
        lastSyncCursorRef.current = null;
        setMe(null);
        setData(emptyData);
        setOnlineStaff([]);
        setAuth("signedout");
      }
    });
    return () => authSub.subscription.unsubscribe();
  }, [loadIdentity]);

  // Track queued offline operations reactively and auto-flush whenever online
  useEffect(() => subscribeOfflineQueue(setPendingSyncCount), []);

  // Online/offline detection, cross-tab sync, & continuous auto-replay of safe queued writes
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncQueue = async () => {
      if (!me) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      if (readOfflineQueue().length > 0) {
        const res = await flushOfflineQueue();
        if (res.flushed > 0) {
          notify(
            lang === "ar"
              ? `تمت مزامنة ${res.flushed} تعديل محفوظ محلياً مع الخادم.`
              : `Synced ${res.flushed} offline queued updates to server.`,
            "success",
          );
          void refresh();
        }
      }
    };
    const handleOnline = () => {
      setNetwork("connecting");
      void syncQueue().then(() => {
        void refresh();
        forceReconnectRef.current?.();
      });
    };
    const handleOffline = () => {
      setNetwork("offline");
      notify(text("offline"), "warning");
    };
    const handlePageShow = () => {
      if (typeof navigator !== "undefined" && navigator.onLine && me) {
        void syncQueue();
        void refresh();
        if (!realtimeConnectedRef.current) forceReconnectRef.current?.();
      }
    };
    const unsubscribeTabs = subscribeSyncSignals(() => {
      if (!me) return;
      void refresh();
    });
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("pageshow", handlePageShow);
    if (navigator.onLine && auth === "ready" && me) void syncQueue();
    const retryTimer = window.setInterval(() => {
      if (auth === "ready" && me && navigator.onLine && readOfflineQueue().length > 0) {
        void syncQueue();
      }
    }, 8_000);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("pageshow", handlePageShow);
      window.clearInterval(retryTimer);
      unsubscribeTabs();
    };
  }, [auth, me, lang, notify, refresh, text]);

  const realtimeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const channelSeqRef = useRef(0);
  const latestRef = useRef({ lang, notify, refresh, page, me });
  latestRef.current = { lang, notify, refresh, page, me };

  // Supabase Realtime DB synchronization + auto-reconnect + Live Presence
  const activeUserId = me?.id ?? null;
  useEffect(() => {
    if (auth !== "ready" || !activeUserId) return;
    let disposed = false;
    let attempt = 0;

    function handleBusinessEvent(kind: string, payload?: any) {
      const { lang: curLang, notify: curNotify, refresh: curRefresh } = latestRef.current;
      const eventId = `${kind}:${payload?.new?.id ?? payload?.old?.id ?? ""}:${payload?.eventType || ""}:${payload?.commit_timestamp || ""}`;
      if (seenEvents.current.has(eventId)) return;
      seenEvents.current.add(eventId);
      if (seenEvents.current.size > 300)
        seenEvents.current.delete(seenEvents.current.values().next().value!);

      if (kind === "message") {
        const row = payload?.new;
        if (row && row.sender_id !== activeUserId) {
          const sender = String(row.sender_name || (curLang === "ar" ? "موظف" : "staff member"));
          playAlertTone(980);
          curNotify(
            row.recipient_id
              ? curLang === "ar"
                ? `رسالة مباشرة جديدة من ${sender}`
                : `New direct message from ${sender}`
              : curLang === "ar"
                ? `رسالة فريق جديدة من ${sender}`
                : `New team message from ${sender}`,
            "info",
          );
        }
      } else if (kind === "overtime") {
        const amount = formatMoney(
          Number(payload?.new?.amount_minor || 0),
          payload?.new?.currency || "EGP",
          curLang,
        );
        curNotify(
          curLang === "ar"
            ? `تم تسجيل رسوم وقت إضافي: ${amount}`
            : `Overtime charge recorded: ${amount}`,
          "info",
        );
      } else if (kind === "ticket" && payload?.eventType === "UPDATE") {
        const before = String(payload?.old?.status || "");
        const after = String(payload?.new?.status || "");
        if (after === "overtime" && before !== "overtime") {
          curNotify(
            curLang === "ar"
              ? "انتهى الوقت المحجوز؛ مهلة السماح المجانية بدأت."
              : "Booked time ended; free grace period started.",
            "warning",
          );
          playAlertTone(880);
        }
      }
      if (reloadTimer.current === null) {
        reloadTimer.current = window.setTimeout(() => {
          reloadTimer.current = null;
          void curRefresh();
        }, 240);
      }
    }

    async function teardownChannels() {
      const toRemove = new Set<any>();
      if (channelRef.current) toRemove.add(channelRef.current);
      if (presenceRef.current) toRemove.add(presenceRef.current);
      channelRef.current = null;
      presenceRef.current = null;
      if (typeof (supabase as any).getChannels === "function") {
        for (const ch of (supabase as any).getChannels()) {
          const topic = String(ch?.topic || "");
          if (topic.includes("playpause-ops-") || topic.includes("playpause-presence")) {
            toRemove.add(ch);
          }
        }
      }
      await Promise.all([...toRemove].map((ch) => supabase.removeChannel(ch).catch(() => "error")));
    }

    function scheduleConnect() {
      realtimeQueueRef.current = realtimeQueueRef.current
        .then(async () => {
          if (disposed) return;
          const currentMe = latestRef.current.me;
          if (!currentMe) return;

          await teardownChannels();
          if (disposed) return;
          if (isStandaloneSession()) {
            realtimeConnectedRef.current = false;
            setOnlineStaff([
              {
                userId: currentMe.id,
                name: currentMe.name,
                role: currentMe.role,
                username: currentMe.username || null,
                page: latestRef.current.page,
                onlineAt: new Date().toISOString(),
              },
            ]);
            setNetwork(
              typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "online",
            );
            return;
          }

          // Ensure Realtime WebSocket uses the latest authenticated JWT before subscribing.
          try {
            const { data: sessionData } = await supabase.auth.getSession();
            const jwt = sessionData?.session?.access_token;
            if (jwt && typeof (supabase as any).realtime?.setAuth === "function") {
              await (supabase as any).realtime.setAuth(jwt);
            }
          } catch {
            /* proceed with existing realtime auth state */
          }

          const seq = ++channelSeqRef.current;
          const dbChannel = supabase.channel(`playpause-ops-${currentMe.id}-${seq}`);
          channelRef.current = dbChannel;
          dbChannel
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "kids_tickets" },
              (p: any) => handleBusinessEvent("ticket", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "ticket_overtime_charges" },
              (p: any) => handleBusinessEvent("overtime", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "cafe_orders" },
              (p: any) => handleBusinessEvent("order", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "cafe_order_items" },
              (p: any) => handleBusinessEvent("order", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "cafe_tables" },
              (p: any) => handleBusinessEvent("table", p),
            )
            .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, (p: any) =>
              handleBusinessEvent("payment", p),
            )
            .on("postgres_changes", { event: "*", schema: "public", table: "shifts" }, (p: any) =>
              handleBusinessEvent("shift", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "cash_movements" },
              (p: any) => handleBusinessEvent("cash", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "team_messages" },
              (p: any) => handleBusinessEvent("message", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "team_message_reads" },
              (p: any) => handleBusinessEvent("read", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "menu_items" },
              (p: any) => handleBusinessEvent("menu", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "menu_categories" },
              (p: any) => handleBusinessEvent("menu", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "inventory_items" },
              (p: any) => handleBusinessEvent("inventory", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "inventory_movements" },
              (p: any) => handleBusinessEvent("inventory", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "inventory_recipes" },
              (p: any) => handleBusinessEvent("recipe", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "pricing_config" },
              (p: any) => handleBusinessEvent("pricing", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "app_state" },
              (p: any) => handleBusinessEvent("settings", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "memberships" },
              (p: any) => handleBusinessEvent("membership", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "customers" },
              (p: any) => handleBusinessEvent("customer", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "cafe_floor_layout_meta" },
              (p: any) => handleBusinessEvent("layout", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "inventory_recipe_lines" },
              (p: any) => handleBusinessEvent("recipe", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "pp_approval_requests" },
              (p: any) => handleBusinessEvent("approval", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "pp_kitchen_print_events" },
              (p: any) => handleBusinessEvent("kitchen", p),
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "app_users" },
              (p: any) => handleBusinessEvent("team", p),
            )
            .subscribe((status: string) => {
              if (disposed || channelRef.current !== dbChannel) return;
              if (status === "SUBSCRIBED") {
                attempt = 0;
                realtimeConnectedRef.current = true;
                setNetwork(
                  typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "online",
                );
                // Catch up on any mutations committed during a disconnect/reconnect gap.
                void latestRef.current.refresh();
              } else if (
                status === "CHANNEL_ERROR" ||
                status === "TIMED_OUT" ||
                status === "CLOSED"
              ) {
                realtimeConnectedRef.current = false;
                if (typeof navigator !== "undefined" && !navigator.onLine) {
                  setNetwork("offline");
                } else {
                  // Fall back smoothly to continuous HTTP cursor sync rather than showing a false server error.
                  void latestRef.current.refresh();
                }
                if (reconnectTimer.current === null && !disposed) {
                  const base = Math.min(20_000, 1500 * Math.pow(2, attempt));
                  const jitter = Math.floor(Math.random() * 600);
                  attempt = Math.min(attempt + 1, 4);
                  reconnectTimer.current = window.setTimeout(() => {
                    reconnectTimer.current = null;
                    scheduleConnect();
                  }, base + jitter);
                }
              }
            });

          const presenceChannel = supabase.channel("playpause-presence", {
            config: { presence: { key: currentMe.id } },
          });
          presenceRef.current = presenceChannel;
          const pState = String((presenceChannel as any).state || "");
          if (pState !== "joined" && pState !== "joining") {
            presenceChannel
              .on("presence", { event: "sync" }, () => {
                if (disposed || presenceRef.current !== presenceChannel) return;
                const state = presenceChannel.presenceState() as Record<string, any[]>;
                const list: OnlineMember[] = [];
                const seen = new Set<string>();
                for (const entries of Object.values(state)) {
                  for (const entry of entries) {
                    if (!entry?.userId || seen.has(entry.userId)) continue;
                    seen.add(entry.userId);
                    list.push({
                      userId: String(entry.userId),
                      name: String(entry.name || "Staff"),
                      role: (entry.role || "cafe_cashier") as Role,
                      username: entry.username || null,
                      page: entry.page || undefined,
                      onlineAt: String(entry.onlineAt || new Date().toISOString()),
                    });
                  }
                }
                setOnlineStaff(list);
              })
              .subscribe((status: string) => {
                if (disposed || presenceRef.current !== presenceChannel) return;
                if (status === "SUBSCRIBED") {
                  const latest = latestRef.current;
                  if (!latest.me) return;
                  void presenceChannel.track({
                    userId: latest.me.id,
                    name: latest.me.name,
                    role: latest.me.role,
                    username: latest.me.username || null,
                    page: latest.page,
                    onlineAt: new Date().toISOString(),
                  });
                }
              });
          }
        })
        .catch(() => {
          realtimeConnectedRef.current = false;
          if (!disposed) {
            if (typeof navigator !== "undefined" && !navigator.onLine) setNetwork("offline");
            else void latestRef.current.refresh();
          }
        });
    }

    forceReconnectRef.current = () => {
      if (disposed) return;
      attempt = 0;
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      scheduleConnect();
    };

    scheduleConnect();

    let cursorBusy = false;
    const checkSyncVersion = async (forceRefreshOnChange = true) => {
      if (disposed || cursorBusy) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setNetwork("offline");
        return;
      }
      cursorBusy = true;
      try {
        const res = await api<{ cursor?: string }>("/api/public/sync/version");
        if (disposed) return;
        const nextCursor = typeof res?.cursor === "string" ? res.cursor : "";
        setNetwork("online");
        if (!nextCursor) return;
        if (lastSyncCursorRef.current === null) {
          lastSyncCursorRef.current = nextCursor;
          return;
        }
        if (nextCursor !== lastSyncCursorRef.current) {
          lastSyncCursorRef.current = nextCursor;
          if (forceRefreshOnChange) void latestRef.current.refresh();
        }
      } catch {
        if (disposed) return;
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          setNetwork("offline");
        } else if (!realtimeConnectedRef.current) {
          // Probe once more via full refresh only if WS is also down.
          void latestRef.current.refresh();
        }
      } finally {
        cursorBusy = false;
      }
    };

    const handleVisibilityOrFocus = () => {
      if (disposed || document.hidden) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      void latestRef.current.refresh();
      void checkSyncVersion(false);
      if (
        !isStandaloneSession() &&
        !realtimeConnectedRef.current &&
        reconnectTimer.current === null
      ) {
        scheduleConnect();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);

    // Continuous lightweight version-cursor check (every 4s when WS is offline/standalone, every 16s when WS is live)
    let tickCount = 0;
    const syncHeartbeat = window.setInterval(() => {
      if (disposed) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setNetwork("offline");
        return;
      }
      tickCount += 1;
      // Keep polling gently even if backgrounded (every 20s) so tablets/second monitors stay warm.
      if (document.hidden) {
        if (tickCount % 5 === 0) void checkSyncVersion(true);
        return;
      }
      const shouldCheck = !realtimeConnectedRef.current || tickCount % 4 === 0;
      if (shouldCheck) void checkSyncVersion(true);
    }, 4_000);

    // Prime initial cursor cleanly.
    void checkSyncVersion(false);

    return () => {
      disposed = true;
      forceReconnectRef.current = null;
      realtimeConnectedRef.current = false;
      window.clearInterval(syncHeartbeat);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      if (reloadTimer.current !== null) {
        window.clearTimeout(reloadTimer.current);
        reloadTimer.current = null;
      }
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      realtimeQueueRef.current = realtimeQueueRef.current
        .then(() => teardownChannels())
        .catch(() => {});
    };
  }, [auth, activeUserId]);

  // Update active page in presence
  useEffect(() => {
    if (presenceRef.current && me && auth === "ready") {
      void presenceRef.current.track({
        userId: me.id,
        name: me.name,
        role: me.role,
        username: me.username || null,
        page,
        onlineAt: new Date().toISOString(),
      });
    }
  }, [page, me, auth]);

  useEffect(() => {
    if (auth === "ready") void refresh();
  }, [auth, refresh]);

  useEffect(() => {
    if (auth !== "ready" || !me || !["management", "kids_cashier"].includes(me.role)) return;
    let stopped = false;
    let running = false;
    const sweep = async () => {
      if (stopped || running) return;
      running = true;
      try {
        const result = await api<{ eventCount: number }>("/api/public/kids/overtime/sweep", {
          method: "POST",
          body: JSON.stringify({}),
        });
        if (!stopped && result.eventCount > 0) await refresh();
      } catch {
        /* ignore offline sweeps */
      } finally {
        running = false;
      }
    };
    void sweep();
    const timer = window.setInterval(() => void sweep(), 60_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [auth, me, refresh]);

  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanedLogin = loginEmail.trim();
    if (!cleanedLogin || !localPassword) return;
    setBusy(true);
    setAuthError(null);
    try {
      await signInWithUsername(cleanedLogin, localPassword);
      setLocalPassword("");
      playIntroSplash();
      notify(lang === "ar" ? "تم تسجيل الدخول بأمان." : "Signed in securely.", "success");
      await loadIdentity();
    } catch (error: any) {
      const msg = error?.message || text("error");
      setAuthError(msg);
      notify(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  const signInWithGoogle = async () => {
    setBusy(true);
    setAuthError(null);
    try {
      const oauthInit = await requestGoogleOAuthUrl();

      if (oauthInit.mode === "unconfigured") {
        const msg =
          lang === "ar"
            ? "تسجيل الدخول عبر Google يتطلب إعداد GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET في إعدادات الخادم (أو تفعيل Google Provider في Supabase). يمكنك تسجيل الدخول الآن باسم المستخدم وكلمة المرور."
            : oauthInit.message ||
              "Google Sign-In requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (or Supabase Google Provider). You can sign in right now with username and password.";
        setAuthError(msg);
        notify(msg, "info");
        return;
      }

      let popupUrl = "";
      if (oauthInit.mode === "supabase") {
        ensureSupabasePrimaryClient();
        if (!isSupabaseClientConfigured()) {
          await loadIdentity();
        }
        const { data: oauthData, error: oauthErr } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: getOAuthRedirectUrl(),
            skipBrowserRedirect: true,
            queryParams: { prompt: "select_account" },
          },
        });
        if (oauthErr || !oauthData?.url) {
          throw new Error(
            oauthErr?.message || "Could not start Google Sign-In with Supabase Auth.",
          );
        }
        popupUrl = oauthData.url;
      } else {
        popupUrl = oauthInit.url;
      }

      const popup = window.open(
        popupUrl,
        "playpause_google_oauth",
        "width=540,height=680,menubar=no,toolbar=no,status=no",
      );
      if (!popup) {
        throw new Error(
          lang === "ar"
            ? "يرجى السماح بالنوافذ المنبثقة (Popups) لإتمام تسجيل الدخول عبر Google."
            : "Please allow popups for this site to complete Google Sign-In.",
        );
      }

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let pollTimer: number | null = null;
        let timeoutTimer: number | null = null;

        const cleanup = () => {
          window.removeEventListener("message", onMessage);
          if (pollTimer !== null) window.clearInterval(pollTimer);
          if (timeoutTimer !== null) window.clearTimeout(timeoutTimer);
        };

        const succeed = async () => {
          if (settled) return;
          settled = true;
          cleanup();
          playIntroSplash();
          notify(
            lang === "ar" ? "تم تسجيل الدخول عبر Google بنجاح." : "Signed in with Google.",
            "success",
          );
          await loadIdentity();
          resolve();
        };

        const fail = (message: string) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(message));
        };

        const onMessage = (event: MessageEvent) => {
          if (event.origin !== window.location.origin) return;
          if (event.source !== popup) return;
          const payload = event.data as
            | { type?: string; error?: string; code?: string }
            | undefined;
          if (!payload?.type) return;

          if (payload.type === "OAUTH_AUTH_SUCCESS") {
            if (oauthInit.mode === "oauth_popup") {
              void completeGoogleOAuthSession()
                .then(() => succeed())
                .catch((err) => fail(err instanceof Error ? err.message : "Google Sign-In failed."));
            } else {
              void succeed();
            }
          } else if (payload.type === "OAUTH_PKCE_CODE" && payload.code) {
            void (async () => {
              const { data: existing } = await supabase.auth.getSession();
              if (!existing?.session) {
                const { error: exErr } = await supabase.auth.exchangeCodeForSession(payload.code!);
                if (exErr) throw exErr;
              }
            })()
              .then(() => succeed())
              .catch((err) => fail(err instanceof Error ? err.message : "Google Sign-In failed."));
          } else if (payload.type === "OAUTH_AUTH_ERROR") {
            fail(payload.error || "Google Sign-In failed.");
          }
        };

        window.addEventListener("message", onMessage);

        pollTimer = window.setInterval(() => {
          if (!popup.closed || settled) return;
          window.clearInterval(pollTimer!);
          pollTimer = null;
          // Fallback in case COOP severed window.opener
          window.setTimeout(() => {
            if (settled) return;
            if (oauthInit.mode === "oauth_popup") {
              void completeGoogleOAuthSession()
                .then(() => succeed())
                .catch(() => {
                  settled = true;
                  cleanup();
                  resolve();
                });
            } else {
              void supabase.auth
                .getSession()
                .then(({ data }) => {
                  if (data?.session) return succeed();
                  settled = true;
                  cleanup();
                  resolve();
                })
                .catch(() => {
                  settled = true;
                  cleanup();
                  resolve();
                });
            }
          }, 250);
        }, 450);

        timeoutTimer = window.setTimeout(() => {
          fail(
            lang === "ar"
              ? "انتهت مهلة تسجيل الدخول عبر Google. حاول مرة أخرى."
              : "Google Sign-In timed out. Please try again.",
          );
        }, 180_000);
      });
    } catch (error: any) {
      const msg = error?.message || text("error");
      setAuthError(msg);
      notify(msg, "error");
    } finally {
      setBusy(false);
    }
  };


  const signUp = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await setupOwnerAccount(loginEmail.trim().toLowerCase(), ownerName.trim(), localPassword);
      setLocalPassword("");
      playIntroSplash();
      notify(lang === "ar" ? "تم إنشاء الحساب." : "Account created.", "success");
      await loadIdentity();
    } catch (error: any) {
      notify(error.message || text("error"), "error");
    } finally {
      setBusy(false);
    }
  };

  const lockAccount = useCallback(() => {
    setLauncherOpen(false);
    setNotifOpen(false);
    setUnlockPassword("");
    setUnlockError(null);
    setLocked(true);
    try {
      window.sessionStorage.setItem("PLAYPAUSE_LOCKED", "1");
    } catch {
      /* storage unavailable */
    }
  }, []);

  const handleUnlock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!unlockPassword) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      await api("/api/public/auth/unlock", {
        method: "POST",
        body: JSON.stringify({ password: unlockPassword }),
      });
      setUnlockPassword("");
      setLocked(false);
      try {
        window.sessionStorage.removeItem("PLAYPAUSE_LOCKED");
      } catch {
        /* storage unavailable */
      }
      notify(lang === "ar" ? "تم فتح القفل بنجاح." : "Workspace unlocked.", "success");
    } catch (error: any) {
      setUnlockError(error?.message || text("wrongPassword"));
    } finally {
      setUnlockBusy(false);
    }
  };

  const logout = async () => {
    try {
      await signOutEverywhere();
    } catch {
      /* local state cleared */
    }
    setLocked(false);
    setLauncherOpen(false);
    setUnlockPassword("");
    setUnlockError(null);
    setMe(null);
    setData(emptyData);
    setOnlineStaff([]);
    setAuth("signedout");
    setNetwork("offline");
    try {
      sessionStorage.clear();
    } catch {
      /* storage unavailable */
    }
  };

  const pagesForRole = useMemo(() => {
    if (!me) return [];
    const list = pages.filter((item) => canAccessPage(me, item.key));
    if (!canAccessPage(me, "dashboard") && hasPermission(me, "view_financial_reports")) {
      list.push({ key: "reports", label: "reports", roles: ["management"], icon: FileBarChart2 });
    }
    return list;
  }, [me]);
  const navTo = useCallback(
    (target: string) => {
      if (target === "reports" && me && canAccessPage(me, "dashboard")) {
        setPage("dashboard");
        window.setTimeout(() => {
          document
            .getElementById("dashboard-reports")
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 80);
        return;
      }
      const allowed = pagesForRole.map((item) => item.key);
      if (allowed.includes(target as Page) || target === "messages") {
        setPage(target as Page);
      }
    },
    [pagesForRole, me],
  );

  const alertItems = useMemo(() => {
    if (!me) return [];
    const items: Array<{
      id: string;
      tone: "danger" | "warning" | "info";
      title: string;
      sub: string;
      target: Page;
    }> = [];
    const nowMs = Date.now();
    const canSeeKids = hasAnyPermission(me, [
      "view_kids",
      "issue_kids_tickets",
      "extend_kids_sessions",
    ]);
    if (canSeeKids) {
      for (const ticket of data.tickets) {
        if (ticket.status === "checked_out" || ticket.status === "cancelled") continue;
        const endMs = new Date(ticket.expectedEndAt).getTime();
        const diffMin = Math.round((endMs - nowMs) / 60_000);
        if (ticket.status === "overtime" || diffMin <= 0) {
          items.push({
            id: `overtime-${ticket.id}`,
            tone: "danger",
            title: `${text("overdueAlertTitle")}: ${ticket.childName}`,
            sub: `#${ticket.ticketNumber} · ${Math.abs(Math.min(0, diffMin))} ${text("minutes")}`,
            target: "kids",
          });
        } else if (diffMin <= 15) {
          items.push({
            id: `near-${ticket.id}`,
            tone: "warning",
            title: `${text("nearExpiryAlertTitle")}: ${ticket.childName}`,
            sub: `#${ticket.ticketNumber} · ${diffMin} ${text("minutes")}`,
            target: "kids",
          });
        }
      }
    }
    if (hasAnyPermission(me, ["view_inventory", "manage_inventory"])) {
      for (const stock of data.inventory) {
        if (stock.active && stock.quantityOnHand <= stock.reorderLevel) {
          items.push({
            id: `stock-${stock.id}`,
            tone: "warning",
            title: `${text("lowStockAlertTitle")}: ${stock.name}`,
            sub: `${stock.quantityOnHand} ${stock.unit} (${text("reorderLevel")}: ${stock.reorderLevel})`,
            target: "inventory",
          });
        }
      }
    }
    const unreadMsgs = data.messages.filter(
      (m) => m.senderId !== me.id && !(m.readByUserIds || []).includes(me.id),
    );
    if (unreadMsgs.length > 0) {
      items.push({
        id: "unread-msgs",
        tone: "info",
        title: `${text("unreadMessagesAlert")} (${unreadMsgs.length})`,
        sub: unreadMsgs[unreadMsgs.length - 1]?.senderName || "",
        target: "messages",
      });
    }
    return items.slice(0, 14);
  }, [data.tickets, data.inventory, data.messages, me, text]);

  const userInitials = useMemo(() => {
    const parts = (me?.name || me?.username || "U").trim().split(/\s+/);
    return (
      parts
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || "")
        .join("") || "U"
    );
  }, [me?.name, me?.username]);

  const runRefresh = async () => {
    try {
      const outcome = await refresh();
      if (!outcome.complete) {
        notify(
          lang === "ar"
            ? "تعذر تحديث بعض البيانات. تحقق من الاتصال وأعد المحاولة."
            : "Some data could not be refreshed. Check the connection and retry.",
          "warning",
        );
        return;
      }
      notify(lang === "ar" ? "تم تحديث البيانات من الخادم." : "Server data refreshed.", "success");
    } catch (error: any) {
      notify(error.message || text("error"), "error");
    }
  };

  const splashOverlay =
    splashPhase !== "gone" ? (
      <div
        id="pp-splash"
        className={`pp-intro-splash${splashPhase === "out" ? " is-out" : ""}`}
        role="status"
        aria-label="PLAYPAUSE — Where kids play and parents pause."
      >
        <div className="pp-intro-ambient" aria-hidden="true">
          <span className="pp-intro-orb orb-play" />
          <span className="pp-intro-orb orb-pause" />
        </div>
        <div className="pp-intro-inner">
          <div className="pp-intro-glow" aria-hidden="true" />
          <div className="pp-intro-ring" aria-hidden="true" />
          <div className="pp-intro-logo-wrap">
            <div className="pp-intro-emblem-shell">
              <img
                className="pp-intro-logo"
                src={brandAssets.introLogoSymbol}
                alt="PLAYPAUSE"
                decoding="async"
                fetchPriority="high"
              />
              <span className="pp-intro-sheen" aria-hidden="true" />
            </div>
            <div className="pp-intro-wordmark" dir="ltr">
              <span className="word-play">PLAY</span>
              <span className="word-pause">PAUSE</span>
              <span className="word-os">OS</span>
            </div>
          </div>
          <div className="pp-intro-divider" aria-hidden="true" />
          <p className="pp-intro-slogan" dir="ltr">
            WHERE KIDS PLAY AND PARENTS PAUSE.
          </p>
          <div className="pp-intro-progress" aria-hidden="true">
            <span className="pp-intro-progress-fill" />
          </div>
        </div>
      </div>
    ) : null;

  if (auth === "loading") {
    return (
      <>
        {splashOverlay}
        <div className="splash">
          <img src={brandAssets.logoSymbol} alt="PLAYPAUSE" />
          <div className="loading-orbit" />
          <span>{text("loading")}…</span>
        </div>
      </>
    );
  }

  if (auth !== "ready" || !me) {
    return (
      <>
        {splashOverlay}
        <LoginView
          auth={auth === "ready" ? "signedout" : auth}
          dark={loginDark}
          setDark={setLoginDark}
          lang={lang}
          setLang={setLang}
          text={text}
          busy={busy}
          authError={authError}
          setAuthError={setAuthError}
          ownerName={ownerName}
          setOwnerName={setOwnerName}
          loginEmail={loginEmail}
          setLoginEmail={setLoginEmail}
          localPassword={localPassword}
          setLocalPassword={setLocalPassword}
          signupSent={signupSent}
          onSignIn={signIn}
          onSignInWithGoogle={signInWithGoogle}
          onSignUp={signUp}
          onLogout={logout}
          onIdentityLoaded={loadIdentity}
          notify={notify}
        />
        <OfflineIndicator lang={lang} />
      </>
    );
  }

  if (locked) {
    return (
      <>
        {splashOverlay}
        <div className="pp-lock-screen" dir={lang === "ar" ? "rtl" : "ltr"}>
          <section
            className="pp-lock-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pp-lock-heading"
          >
            <div className="login-card-brand" style={{ marginBottom: 4 }}>
              <img className="login-card-emblem" src={brandAssets.logoSymbol} alt="PLAYPAUSE" />
              <div className="login-card-wordmark">
                <span className="word-play">PLAY</span>
                <span className="word-pause">PAUSE</span>
              </div>
            </div>
            <span className="pp-lock-badge">
              <Lock size={13} />
              {text("systemLocked")}
            </span>
            <div className="pp-lock-avatar" aria-hidden="true">
              <span style={{ fontSize: "1.35rem", fontWeight: 900 }}>{userInitials}</span>
            </div>
            <div>
              <h1 id="pp-lock-heading" style={{ margin: 0, fontSize: "1.32rem", fontWeight: 900 }}>
                {me.name}
              </h1>
              <p style={{ margin: "4px 0 0", fontSize: "0.84rem", color: "var(--muted)" }}>
                @{me.username || me.email} · {text(me.role)}
              </p>
            </div>
            <p style={{ margin: 0, fontSize: "0.84rem", color: "var(--muted)" }}>
              {text("unlockPrompt")}
            </p>

            <form className="pp-lock-form" onSubmit={(e) => void handleUnlock(e)}>
              <div className="auth-pill-field">
                <span className="auth-pill-badge" aria-hidden="true">
                  <Lock size={15} />
                </span>
                <input
                  type={showUnlockPassword ? "text" : "password"}
                  className="auth-pill-input"
                  value={unlockPassword}
                  onChange={(e) => setUnlockPassword(e.target.value)}
                  placeholder={text("password")}
                  autoComplete="current-password"
                  autoFocus
                  required
                />
                <button
                  type="button"
                  className="auth-eye-btn"
                  aria-label={showUnlockPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowUnlockPassword((s) => !s)}
                >
                  {showUnlockPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {unlockError ? (
                <div
                  style={{ color: "var(--danger)", fontSize: "0.82rem", fontWeight: 750 }}
                  role="alert"
                >
                  {unlockError}
                </div>
              ) : null}
              <button
                type="submit"
                className="auth-login-btn"
                disabled={unlockBusy || !unlockPassword}
              >
                <Unlock size={16} />
                <span>{unlockBusy ? `${text("loading")}…` : text("unlockWorkspace")}</span>
              </button>
              <button type="button" className="auth-back-link" onClick={() => void logout()}>
                <LogOut size={14} />
                <span>{text("logout")}</span>
              </button>
            </form>
          </section>
        </div>
      </>
    );
  }

  const props = {
    user: me,
    data,
    lang,
    text,
    network,
    refresh,
    notify,
    onlineStaff,
    currentPage: page,
    onNavigate: navTo,
  };

  let content: React.ReactNode;
  switch (page) {
    case "dashboard":
      content = <DashboardView {...props} onNavigate={navTo} />;
      break;
    case "kids":
      content = <KidsView {...props} />;
      break;
    case "cafe":
      content = (
        <CafeView
          {...props}
          dark={dark}
          onToggleDark={() => toggleWorkspaceDark((x) => !x)}
          onToggleLang={() => setLang((x) => (x === "ar" ? "en" : "ar"))}
          onLock={lockAccount}
          onLogout={() => void logout()}
          onOpenLauncher={() => setLauncherOpen(true)}
        />
      );
      break;
    case "menu":
      content = <MenuView {...props} />;
      break;
    case "pricing":
      content = <PricingView {...props} />;
      break;
    case "memberships":
      content = <MembershipsView {...props} />;
      break;
    case "shifts":
      content = <ShiftsView {...props} />;
      break;
    case "inventory":
      content = <InventoryView {...props} />;
      break;
    case "reports":
      content = canAccessPage(me, "dashboard") ? (
        <DashboardView {...props} onNavigate={navTo} />
      ) : (
        <ReportsView {...props} />
      );
      break;
    case "audit":
      content = <AuditView {...props} />;
      break;
    case "team":
      content = <TeamView {...props} />;
      break;
    case "messages":
      content = <MessagesView {...props} />;
      break;
    default:
      content = (
        <SettingsView
          {...props}
          theme={theme}
          dark={dark}
          setTheme={() => {}}
          setDark={toggleWorkspaceDark}
          setLang={setLang}
        />
      );
  }

  const syncAgo = (() => {
    if (!lastSynced) return lang === "ar" ? "جاري المزامنة" : "syncing";
    const sec = Math.round((Date.now() - lastSynced) / 1000);
    if (sec < 30) return lang === "ar" ? "الآن" : "now";
    const min = Math.round(sec / 60);
    return lang === "ar" ? `${Math.max(1, min)} د` : `${Math.max(1, min)}m`;
  })();
  const networkKind =
    network === "online"
      ? "success"
      : network === "offline"
        ? "danger"
        : network === "error"
          ? "warning"
          : "neutral";

  const launcherItems: Array<{
    key: Page;
    label: string;
    img?: string;
    icon?: any;
    badge?: number;
  }> = [
    ...(canAccessPage(me, "dashboard")
      ? [
          {
            key: "dashboard" as Page,
            label: text("mainDashboard"),
            img: shortcutAssets.dashboard[lang],
          },
        ]
      : []),
    ...pagesForRole
      .filter((p) => p.key !== "dashboard")
      .map((p) => {
        const asset = (shortcutAssets as Record<string, { ar: string; en: string } | undefined>)[
          p.key
        ];
        const badge =
          p.key === "kids"
            ? data.tickets.filter((tk: any) => tk.status === "active").length
            : p.key === "cafe"
              ? data.orders.filter((o: any) =>
                  ["open", "sent", "preparing", "ready", "served"].includes(o.status),
                ).length
              : p.key === "shifts"
                ? data.shifts.filter((s: any) => s.status === "open").length
                : 0;
        return {
          key: p.key,
          label: text(p.label),
          img: asset?.[lang],
          icon: p.icon,
          badge: badge > 0 ? badge : undefined,
        };
      }),
    {
      key: "messages" as Page,
      label: text("messages"),
      img: shortcutAssets.messages[lang],
      badge: data.messages.filter((m: any) => m.unread && m.senderId !== me.id).length || undefined,
    },
  ];

  return (
    <>
      {splashOverlay}
      <OfflineIndicator lang={lang} />
      <div
        className={`app-shell${page === "cafe" ? " is-cafe-fullscreen" : ""}`}
        dir={lang === "ar" ? "rtl" : "ltr"}
      >
        {page !== "cafe" && (
          <header className="pp-topbar">
          <div className="topbar-main">
            <button
              type="button"
              className="brand-lockup"
              onClick={() => setPage(roleHome[me.role])}
            >
              <img src={brandAssets.logoSymbol} alt="PLAYPAUSE" />
              <div>
                <strong>PLAYPAUSE OS</strong>
                <small>
                  {onlineStaff.length || 1} {lang === "ar" ? "متصل الآن" : "online"}
                </small>
              </div>
            </button>

            <div className="topbar-controls">
              <div
                className="topbar-status-cluster"
                title={
                  lastSynced
                    ? new Date(lastSynced).toLocaleString(
                        lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB",
                      )
                    : ""
                }
              >
                {liveDateTime ? (
                  <>
                    <Clock size={13} style={{ color: "var(--primary)", flexShrink: 0 }} />
                    <span>{liveDateTime.date}</span>
                    <span className="topbar-status-sep" aria-hidden="true">
                      ·
                    </span>
                    <span className="topbar-status-time">{liveDateTime.time}</span>
                    <span className="topbar-status-sep" aria-hidden="true">
                      ·
                    </span>
                  </>
                ) : null}
                <button
                  type="button"
                  className={`topbar-status-net ${networkKind}`}
                  onClick={() => {
                    setNetwork("connecting");
                    void flushOfflineQueue().finally(() => {
                      void refresh();
                      forceReconnectRef.current?.();
                    });
                  }}
                  title={
                    lang === "ar"
                      ? "انقر لإعادة الاتصال والمزامنة الفورية"
                      : "Click to reconnect and sync now"
                  }
                >
                  <span className={`sync-dot sync-dot-${network}`} />
                  <span>
                    {text(statusText[network])}
                    {pendingSyncCount > 0
                      ? ` · ${pendingSyncCount} ${lang === "ar" ? "قيد الحفظ" : "queued"}`
                      : ""}
                  </span>
                  <span className="sync-time">({syncAgo})</span>
                </button>
              </div>

              <div className="topbar-tools-group">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={text("language")}
                  title={text("language")}
                  onClick={() => setLang((x) => (x === "ar" ? "en" : "ar"))}
                >
                  {lang === "ar" ? "EN" : "AR"}
                </button>

                <div className="pp-notif-anchor" ref={notifRef}>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={text("notifications")}
                    title={text("notifications")}
                    aria-expanded={notifOpen}
                    onClick={() => setNotifOpen((open) => !open)}
                  >
                    <Bell size={16} />
                    {alertItems.length > 0 ? (
                      <span className="pp-notif-badge">{alertItems.length}</span>
                    ) : null}
                  </button>
                  {notifOpen ? (
                    <div
                      className="pp-notif-popover"
                      role="region"
                      aria-label={text("notifications")}
                    >
                      <div className="pp-notif-head">
                        <span>{text("notifications")}</span>
                        <span className="badge badge-neutral">{alertItems.length}</span>
                      </div>
                      {alertItems.length === 0 ? (
                        <div className="subtle-note" style={{ padding: "10px 4px" }}>
                          {text("noNotifications")}
                        </div>
                      ) : (
                        alertItems.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className={`pp-notif-item ${item.tone}`}
                            onClick={() => {
                              setNotifOpen(false);
                              navTo(item.target);
                            }}
                          >
                            {item.tone === "danger" ? (
                              <AlertTriangle size={16} style={{ color: "var(--danger)" }} />
                            ) : item.tone === "warning" ? (
                              <Boxes size={16} style={{ color: "var(--warning)" }} />
                            ) : (
                              <MessageSquare size={16} style={{ color: "var(--primary)" }} />
                            )}
                            <div>
                              <strong>{item.title}</strong>
                              <small>{item.sub}</small>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  ) : null}
                </div>

                <button
                  type="button"
                  className={`pp-theme-switch-3d${dark ? " is-dark" : ""}`}
                  role="switch"
                  aria-checked={dark}
                  aria-label={dark ? text("lightMode") : text("darkMode")}
                  title={dark ? text("lightMode") : text("darkMode")}
                  onClick={() => toggleWorkspaceDark((x) => !x)}
                >
                  <span className="pp-theme-switch-track">
                    <span className="pp-theme-switch-sun" aria-hidden="true">
                      <Sun size={13} />
                    </span>
                    <span className="pp-theme-switch-moon" aria-hidden="true">
                      <Moon size={13} />
                    </span>
                    <span className="pp-theme-switch-knob" aria-hidden="true">
                      {dark ? <Moon size={13} /> : <Sun size={13} />}
                    </span>
                  </span>
                </button>

                <PWAInstallButton lang={lang} variant="topbar" />

                <button
                  type="button"
                  className="icon-button"
                  aria-label={text("refresh")}
                  title={text("refresh")}
                  onClick={() => void runRefresh()}
                >
                  <RefreshCw size={15} />
                </button>
              </div>

              <div className="topbar-account-group">
                <button
                  type="button"
                  className="pp-lock-trigger"
                  onClick={lockAccount}
                  aria-label={text("lockSystem")}
                  title={text("lockSystem")}
                >
                  <Lock size={13} />
                  <span>{text("lockSystem")}</span>
                </button>

                <div className="pp-topbar-user-plain" title={`${me.name} — ${text(me.role)}`}>
                  <b>{me.name}</b>
                  <span className="pp-user-dash" aria-hidden="true">
                    —
                  </span>
                  <small>{text(me.role)}</small>
                </div>

                <button
                  type="button"
                  className="btn btn-danger exit-button"
                  onClick={() => void logout()}
                >
                  <LogOut size={14} />
                  {lang === "ar" ? "خروج" : "Exit"}
                </button>
              </div>
            </div>
          </div>
          <nav
            className="main-nav"
            aria-label={lang === "ar" ? "التنقل الرئيسي" : "Main navigation"}
          >
            {pagesForRole.map(({ key, label, icon: Icon }) => (
              <button
                type="button"
                key={key}
                className={`nav-item ${page === key ? "active" : ""}`}
                onClick={() => setPage(key)}
                aria-current={page === key ? "page" : undefined}
              >
                <Icon size={14} />
                <span>{text(label)}</span>
              </button>
            ))}
          </nav>
          </header>
        )}

        <main className={`main-panel${page === "cafe" ? " is-cafe-fullscreen" : ""}`}>
          <div className={`workspace-content${page === "cafe" ? " is-cafe-fullscreen" : ""}`}>
            <WorkspaceErrorBoundary key={page} lang={lang}>
              {content}
            </WorkspaceErrorBoundary>
          </div>
        </main>

        {page !== "cafe" && (
          <div
            className="pp-floating-dock"
            aria-label={lang === "ar" ? "أزرار الوصول السريع" : "Quick floating actions"}
          >
          <PlayPauseAiWidget
            lang={lang}
            context={{
              userName: me?.name,
              userRole: me?.role,
              currentPage: page,
            }}
          />
          <button
            type="button"
            className={`floating-home-glass-btn floating-icon-only${launcherOpen ? " is-current" : ""}`}
            onClick={() => setLauncherOpen((open) => !open)}
            aria-label={text("shortcutLauncher")}
            title={text("shortcutLauncher")}
            aria-expanded={launcherOpen}
            aria-haspopup="dialog"
          >
            <svg
              className="floating-home-svg"
              viewBox="0 0 80 80"
              fill="none"
              aria-hidden="true"
              focusable="false"
            >
              <defs>
                <linearGradient
                  id="pp-home-bar-grad"
                  x1="9"
                  y1="6"
                  x2="9"
                  y2="74"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="#1C92FF" />
                  <stop offset="55%" stopColor="#0C75FF" />
                  <stop offset="100%" stopColor="#085CE0" />
                </linearGradient>
                <linearGradient
                  id="pp-home-play-grad"
                  x1="25"
                  y1="8"
                  x2="73"
                  y2="66"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="#FF9624" />
                  <stop offset="55%" stopColor="#FF7A00" />
                  <stop offset="100%" stopColor="#EC6000" />
                </linearGradient>
              </defs>
              {/* Left vertical rounded blue Pause bar */}
              <rect x="4" y="6" width="11" height="68" rx="5.5" fill="url(#pp-home-bar-grad)" />
              {/* Right rounded orange Play triangle */}
              <path
                d="M23 15.2C23 8.1 30.8 3.7 36.9 7.4L71.2 31.8C76.7 35.7 76.7 44.3 71.2 48.2L36.9 72.6C30.8 76.3 23 71.9 23 64.8V15.2Z"
                fill="url(#pp-home-play-grad)"
              />
            </svg>
          </button>
          <MessengerWidget {...props} />
        </div>
        )}

        {launcherOpen ? (
          <div
            className="pp-launcher-backdrop"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setLauncherOpen(false);
            }}
          >
            <section
              className="pp-launcher-card"
              role="dialog"
              aria-modal="true"
              aria-labelledby="pp-launcher-title"
            >
              <div className="pp-launcher-head">
                <div className="pp-launcher-title" id="pp-launcher-title">
                  <Grid size={19} style={{ color: "var(--primary)" }} />
                  <span>{text("shortcutLauncher")}</span>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setLauncherOpen(false)}
                  aria-label={text("close")}
                >
                  <X size={18} />
                </button>
              </div>
              <div className="pp-launcher-grid">
                {launcherItems.map((item) => {
                  const IconComp = item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className={`pp-launcher-tile${page === item.key ? " is-active" : ""}`}
                      onClick={() => {
                        navTo(item.key);
                        setLauncherOpen(false);
                      }}
                    >
                      {item.badge ? (
                        <span className="pp-launcher-badge">
                          {item.badge > 99 ? "99+" : item.badge}
                        </span>
                      ) : null}
                      {item.img ? (
                        <img src={item.img} alt={item.label} width={52} height={52} />
                      ) : IconComp ? (
                        <span className="pp-launcher-tile-icon">
                          <IconComp size={24} />
                        </span>
                      ) : null}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        ) : null}

        <div className="notice-stack" aria-live="polite">
          {notices.map((notice) => (
            <div key={notice.id} className={`notice notice-${notice.type}`}>
              <Bell size={15} />
              <span>{notice.message}</span>
              <button
                onClick={() => setNotices((items) => items.filter((x) => x.id !== notice.id))}
                aria-label={text("close")}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
