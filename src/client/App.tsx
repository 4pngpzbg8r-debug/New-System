import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { lovable } from '@/integrations/lovable';
import {
  Bell, Coffee, LayoutDashboard, LogOut, Moon, Settings, ShieldCheck, Sun, Users,
  WalletCards, Baby, Boxes, BadgePercent, RefreshCw, ClipboardList, ScrollText,
} from 'lucide-react';
import { signInWithUsername, setupOwnerAccount, signOutEverywhere, usesLovableOAuthBroker } from './authBridge.js';
import { api, formatMoney, idempotencyKey } from './api.js';
import { brandAssets } from './assets.js';
import { flushOfflineQueue, readOfflineQueue } from './offlineQueue.js';
import { t as translate, type Language } from './i18n.js';
import type { AppData, Notice, NoticeType, NetworkState, OnlineMember, Role, User } from './types.js';
import { LoginView } from './LoginView.js';
import {
  DashboardView, AuditView, KidsView, CafeView, MenuView, PricingView,
  MembershipsView, ShiftsView, InventoryView, ReportsView, TeamView,
  MessagesView, SettingsView, MessengerWidget,
} from './views.js';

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
  | 'dashboard'
  | 'kids'
  | 'cafe'
  | 'menu'
  | 'pricing'
  | 'memberships'
  | 'shifts'
  | 'inventory'
  | 'reports'
  | 'audit'
  | 'team'
  | 'messages'
  | 'settings';

type AuthState = 'loading' | 'signedout' | 'setup' | 'unassigned' | 'ready';

function safeStored(key: string): string | null {
  try { return typeof window === 'undefined' ? null : window.localStorage.getItem(key); } catch { return null; }
}

const pages: Array<{ key: Page; label: string; roles: Role[]; icon: any }> = [
  { key: 'dashboard', label: 'dashboard', roles: ['management'], icon: LayoutDashboard },
  { key: 'kids', label: 'kids', roles: ['management', 'kids_cashier'], icon: Baby },
  { key: 'cafe', label: 'cafe', roles: ['management', 'cafe_cashier'], icon: Coffee },
  { key: 'menu', label: 'menu', roles: ['management', 'cafe_cashier'], icon: ClipboardList },
  { key: 'pricing', label: 'pricing', roles: ['management'], icon: BadgePercent },
  { key: 'memberships', label: 'memberships', roles: ['management', 'kids_cashier'], icon: Users },
  { key: 'shifts', label: 'shifts', roles: ['management', 'kids_cashier', 'cafe_cashier'], icon: WalletCards },
  { key: 'inventory', label: 'inventory', roles: ['management'], icon: Boxes },
  { key: 'reports', label: 'reports', roles: ['management'], icon: LayoutDashboard },
  { key: 'audit', label: 'auditLog', roles: ['management'], icon: ScrollText },
  { key: 'team', label: 'team', roles: ['management'], icon: ShieldCheck },
  { key: 'settings', label: 'settings', roles: ['management'], icon: Settings },
];

const roleHome: Record<Role, Page> = { management: 'dashboard', kids_cashier: 'kids', cafe_cashier: 'cafe' };
const statusText: Record<NetworkState, string> = { connecting: 'connecting', online: 'online', offline: 'offline', error: 'error' };

function playAlertTone(frequency = 880) {
  try {
    const Context = window.AudioContext;
    if (!Context) return;
    const context = new Context();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.035, context.currentTime);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.16);
    oscillator.onended = () => { void context.close(); };
  } catch {
    /* Browsers may block audio before interaction */
  }
}

export function App() {
  const [auth, setAuth] = useState<AuthState>('loading');
  const [me, setMe] = useState<User | null>(null);
  const [signupSent] = useState(false);
  const [ownerName, setOwnerName] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [localPassword, setLocalPassword] = useState('');
  const [lang, setLang] = useState<Language>('ar');
  const [theme, setTheme] = useState<'claymorphism' | 'newtheme'>('claymorphism');
  const [dark, setDark] = useState(false);
  const [prefsReady, setPrefsReady] = useState(false);
  const [page, setPage] = useState<Page>('dashboard');
  const [data, setData] = useState<AppData>(emptyData);
  const [onlineStaff, setOnlineStaff] = useState<OnlineMember[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [network, setNetwork] = useState<NetworkState>('connecting');
  const [lastSynced, setLastSynced] = useState<number | null>(null);
  const [, setClock] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setClock((x) => x + 1), 15_000);
    return () => window.clearInterval(t);
  }, []);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const channelRef = useRef<any>(null);
  const presenceRef = useRef<any>(null);
  const reloadTimer = useRef<number | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const seenEvents = useRef(new Set<string>());
  const text = useCallback((key: string) => translate(lang, key), [lang]);

  const notify = useCallback((message: string, type: NoticeType = 'info') => {
    const id = idempotencyKey();
    setNotices((previous) => [...previous.slice(-3), { id, message, type }]);
    window.setTimeout(() => setNotices((previous) => previous.filter((x) => x.id !== id)), 5500);
  }, []);

  const loadIdentity = useCallback(async () => {
    try {
      const result = await api<any>('/api/public/me');
      if (result?.user) {
        setMe(result.user as User);
        setAuth('ready');
        setPage((prev) => {
          const allowed = pages.filter((p) => p.roles.includes(result.user.role as Role)).map((p) => p.key);
          return allowed.includes(prev) ? prev : roleHome[result.user.role as Role];
        });
      } else if (result?.setupRequired) {
        setMe(null);
        setAuth('setup');
      } else if (result?.accountNotAssigned) {
        setMe(null);
        setAuth('unassigned');
      } else {
        setMe(null);
        setAuth('signedout');
      }
    } catch {
      setMe(null);
      setAuth('signedout');
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!me) return { complete: true, failed: [] as Array<keyof AppData> };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setNetwork('offline');
      return { complete: false, failed: ['bootstrap'] as Array<keyof AppData> };
    }
    const role = me.role;
    const jobs: Array<[keyof AppData, string]> = [
      ['bootstrap', '/api/public/bootstrap'],
      ['messages', '/api/public/messages'],
    ];
    if (role === 'management' || role === 'kids_cashier') {
      jobs.push(['tickets', '/api/public/kids/tickets?status=all'], ['memberships', '/api/public/memberships'], ['customers', '/api/public/customers']);
    }
    if (role === 'management' || role === 'cafe_cashier') {
      jobs.push(
        ['menu', `/api/public/menu${role === 'management' ? '?includeInactive=true' : ''}`],
        ['orders', '/api/public/cafe/orders'],
        ['tables', '/api/public/cafe/tables'],
      );
    }
    jobs.push(['shifts', '/api/public/shifts']);
    if (role === 'management') {
      jobs.push(
        ['inventory', '/api/public/inventory'],
        ['wasteReport', '/api/public/inventory/waste-report?days=7'],
        ['users', '/api/public/team/users'],
        ['report', '/api/public/reports/daily'],
        ['imports', '/api/public/menu/imports'],
        ['audit', '/api/public/audit?limit=100'],
      );
    }

    const results = await Promise.allSettled(jobs.map(([, path]) => api<any>(path)));
    const failed = results.flatMap((result, index) => (result.status === 'rejected' ? [jobs[index]![0]] : []));
    const next: Partial<AppData> = {};
    results.forEach((result, index) => {
      if (result.status !== 'fulfilled') return;
      const key = jobs[index]![0];
      const value = result.value;
      if (key === 'bootstrap') next.bootstrap = value;
      else if (key === 'tickets') next.tickets = value.tickets || [];
      else if (key === 'menu') next.menu = value;
      else if (key === 'orders') next.orders = value.orders || [];
      else if (key === 'tables') next.tables = value.tables || [];
      else if (key === 'memberships') next.memberships = value;
      else if (key === 'customers') next.customers = value.customers || [];
      else if (key === 'shifts') next.shifts = value.shifts || [];
      else if (key === 'inventory') next.inventory = value.items || [];
      else if (key === 'wasteReport') next.wasteReport = value;
      else if (key === 'users') next.users = value.users || [];
      else if (key === 'invites') next.invites = value.invites || [];
      else if (key === 'report') next.report = value;
      else if (key === 'imports') next.imports = value.imports || [];
      else if (key === 'audit') next.audit = value.entries || [];
      else if (key === 'messages') next.messages = value.messages || [];
    });
    setData((previous) => ({ ...previous, ...next }));
    if (failed.length) setNetwork(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error');
    else setNetwork('online');
    if (results.some((x) => x.status === 'fulfilled')) setLastSynced(Date.now());
    return { complete: failed.length === 0, failed };
  }, [me]);

  // Hydrate browser-only preferences after mount so initial client render matches SSR HTML
  useEffect(() => {
    const storedLang = safeStored('PLAYPAUSE_LANGUAGE');
    const storedTheme = safeStored('PLAYPAUSE_THEME');
    const storedDark = safeStored('PLAYPAUSE_DARK');
    if (storedLang === 'en') setLang('en');
    if (storedTheme === 'newtheme') setTheme('newtheme');
    if (storedDark === 'true') setDark(true);
    if (typeof navigator !== 'undefined' && !navigator.onLine) setNetwork('offline');
    setPrefsReady(true);
  }, []);

  // Document language / RTL / theme / day-night sync
  useEffect(() => {
    if (!prefsReady) return;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('PLAYPAUSE_LANGUAGE', lang);
      localStorage.setItem('PLAYPAUSE_THEME', theme);
      localStorage.setItem('PLAYPAUSE_DARK', String(dark));
    } catch {
      /* storage may be unavailable */
    }
  }, [prefsReady, lang, theme, dark]);

  useEffect(() => {
    void loadIdentity();
  }, [loadIdentity]);

  useEffect(() => {
    const { data: authSub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' || event === 'USER_UPDATED') void loadIdentity();
      else if (event === 'SIGNED_OUT') {
        setMe(null);
        setData(emptyData);
        setOnlineStaff([]);
        setAuth('signedout');
      }
    });
    return () => authSub.subscription.unsubscribe();
  }, [loadIdentity]);

  // Online/offline detection & automatic replay of safe non-financial queue
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncQueue = async () => {
      if (!me) return;
      if (readOfflineQueue().length > 0) {
        const res = await flushOfflineQueue();
        if (res.flushed > 0) {
          notify(
            lang === 'ar'
              ? `تمت مزامنة ${res.flushed} تعديل محفوظ محلياً مع الخادم.`
              : `Synced ${res.flushed} offline queued updates to server.`,
            'success',
          );
          void refresh();
        }
      }
    };
    const handleOnline = () => {
      setNetwork('connecting');
      void syncQueue().then(() => refresh());
    };
    const handleOffline = () => {
      setNetwork('offline');
      notify(text('offline'), 'warning');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    if (navigator.onLine && auth === 'ready' && me) void syncQueue();
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [auth, me, lang, notify, refresh, text]);

  const realtimeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const channelSeqRef = useRef(0);
  const latestRef = useRef({ lang, notify, refresh, page, me });
  latestRef.current = { lang, notify, refresh, page, me };

  // Supabase Realtime DB synchronization + auto-reconnect + Live Presence
  const activeUserId = me?.id ?? null;
  useEffect(() => {
    if (auth !== 'ready' || !activeUserId) return;
    let disposed = false;
    let attempt = 0;

    function handleBusinessEvent(kind: string, payload?: any) {
      const { lang: curLang, notify: curNotify, refresh: curRefresh } = latestRef.current;
      const eventId = `${kind}:${payload?.new?.id ?? payload?.old?.id ?? ''}:${payload?.eventType || ''}:${payload?.commit_timestamp || ''}`;
      if (seenEvents.current.has(eventId)) return;
      seenEvents.current.add(eventId);
      if (seenEvents.current.size > 300) seenEvents.current.delete(seenEvents.current.values().next().value!);

      if (kind === 'message') {
        const row = payload?.new;
        if (row && row.sender_id !== activeUserId) {
          const sender = String(row.sender_name || (curLang === 'ar' ? 'موظف' : 'staff member'));
          playAlertTone(980);
          curNotify(
            row.recipient_id
              ? (curLang === 'ar' ? `رسالة مباشرة جديدة من ${sender}` : `New direct message from ${sender}`)
              : (curLang === 'ar' ? `رسالة فريق جديدة من ${sender}` : `New team message from ${sender}`),
            'info',
          );
        }
      } else if (kind === 'overtime') {
        const amount = formatMoney(Number(payload?.new?.amount_minor || 0), payload?.new?.currency || 'EGP', curLang);
        curNotify(curLang === 'ar' ? `تم تسجيل رسوم وقت إضافي: ${amount}` : `Overtime charge recorded: ${amount}`, 'info');
      } else if (kind === 'ticket' && payload?.eventType === 'UPDATE') {
        const before = String(payload?.old?.status || '');
        const after = String(payload?.new?.status || '');
        if (after === 'overtime' && before !== 'overtime') {
          curNotify(
            curLang === 'ar' ? 'انتهى الوقت المحجوز؛ مهلة السماح المجانية بدأت.' : 'Booked time ended; free grace period started.',
            'warning',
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
      if (typeof (supabase as any).getChannels === 'function') {
        for (const ch of (supabase as any).getChannels()) {
          const topic = String(ch?.topic || '');
          if (topic.includes('playpause-ops-') || topic.includes('playpause-presence')) {
            toRemove.add(ch);
          }
        }
      }
      await Promise.all([...toRemove].map((ch) => supabase.removeChannel(ch).catch(() => 'error')));
    }

    function scheduleConnect() {
      realtimeQueueRef.current = realtimeQueueRef.current.then(async () => {
        if (disposed) return;
        const currentMe = latestRef.current.me;
        if (!currentMe) return;

        await teardownChannels();
        if (disposed) return;

        const seq = ++channelSeqRef.current;
        const dbChannel = supabase.channel(`playpause-ops-${currentMe.id}-${seq}`);
        channelRef.current = dbChannel;
        dbChannel
          .on('postgres_changes', { event: '*', schema: 'public', table: 'kids_tickets' }, (p: any) => handleBusinessEvent('ticket', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'ticket_overtime_charges' }, (p: any) => handleBusinessEvent('overtime', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'cafe_orders' }, (p: any) => handleBusinessEvent('order', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'cafe_order_items' }, (p: any) => handleBusinessEvent('order', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'cafe_tables' }, (p: any) => handleBusinessEvent('table', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'shifts' }, (p: any) => handleBusinessEvent('shift', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'cash_movements' }, (p: any) => handleBusinessEvent('cash', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'team_messages' }, (p: any) => handleBusinessEvent('message', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'team_message_reads' }, (p: any) => handleBusinessEvent('read', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items' }, (p: any) => handleBusinessEvent('menu', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_categories' }, (p: any) => handleBusinessEvent('menu', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_items' }, (p: any) => handleBusinessEvent('inventory', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_movements' }, (p: any) => handleBusinessEvent('inventory', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_recipes' }, (p: any) => handleBusinessEvent('recipe', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'pricing_config' }, (p: any) => handleBusinessEvent('pricing', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'app_state' }, (p: any) => handleBusinessEvent('settings', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'memberships' }, (p: any) => handleBusinessEvent('membership', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'customers' }, (p: any) => handleBusinessEvent('customer', p))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'app_users' }, (p: any) => handleBusinessEvent('team', p))
          .subscribe((status: string) => {
            if (disposed || channelRef.current !== dbChannel) return;
            if (status === 'SUBSCRIBED') {
              attempt = 0;
              setNetwork(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online');
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              setNetwork(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error');
              if (reconnectTimer.current === null && !disposed) {
                const delay = Math.min(30_000, 1500 * Math.pow(2, attempt));
                attempt = Math.min(attempt + 1, 5);
                reconnectTimer.current = window.setTimeout(() => {
                  reconnectTimer.current = null;
                  scheduleConnect();
                }, delay);
              }
            }
          });

        const presenceChannel = supabase.channel('playpause-presence', { config: { presence: { key: currentMe.id } } });
        presenceRef.current = presenceChannel;
        const pState = String((presenceChannel as any).state || '');
        if (pState !== 'joined' && pState !== 'joining') {
          presenceChannel
            .on('presence', { event: 'sync' }, () => {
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
                    name: String(entry.name || 'Staff'),
                    role: (entry.role || 'cafe_cashier') as Role,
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
              if (status === 'SUBSCRIBED') {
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
      }).catch(() => {
        if (!disposed) setNetwork(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error');
      });
    }

    scheduleConnect();

    return () => {
      disposed = true;
      if (reloadTimer.current !== null) {
        window.clearTimeout(reloadTimer.current);
        reloadTimer.current = null;
      }
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      realtimeQueueRef.current = realtimeQueueRef.current.then(() => teardownChannels()).catch(() => {});
    };
  }, [auth, activeUserId]);

  // Update active page in presence
  useEffect(() => {
    if (presenceRef.current && me && auth === 'ready') {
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

  useEffect(() => { if (auth === 'ready') void refresh(); }, [auth, refresh]);

  useEffect(() => {
    if (auth !== 'ready' || !me || !['management', 'kids_cashier'].includes(me.role)) return;
    let stopped = false;
    let running = false;
    const sweep = async () => {
      if (stopped || running) return;
      running = true;
      try {
        const result = await api<{ eventCount: number }>('/api/public/kids/overtime/sweep', { method: 'POST', body: JSON.stringify({}) });
        if (!stopped && result.eventCount > 0) await refresh();
      } catch {
        /* ignore offline sweeps */
      } finally {
        running = false;
      }
    };
    void sweep();
    const timer = window.setInterval(() => void sweep(), 60_000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [auth, me, refresh]);

  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setAuthError(null);
    try {
      await signInWithUsername(loginEmail.trim().toLowerCase(), localPassword);
      setLocalPassword('');
      notify(lang === 'ar' ? 'تم تسجيل الدخول بأمان.' : 'Signed in securely.', 'success');
      await loadIdentity();
    } catch (error: any) {
      const msg = error?.message || text('error');
      setAuthError(msg);
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const signInWithGoogle = async () => {
    setBusy(true);
    setAuthError(null);
    try {
      if (usesLovableOAuthBroker(window.location.hostname)) {
        const result = await lovable.auth.signInWithOAuth('google', { redirect_uri: window.location.origin });
        if (result.error) throw result.error;
        if (result.redirected) return;
      } else {
        const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
        if (error) throw error;
        return;
      }
      notify(lang === 'ar' ? 'تم تسجيل الدخول بأمان.' : 'Signed in securely.', 'success');
      await loadIdentity();
    } catch (error: unknown) {
      setAuthError(error instanceof Error ? error.message : text('error'));
    } finally {
      setBusy(false);
    }
  };

  const signInWithLovable = async () => {
    setBusy(true);
    setAuthError(null);
    try {
      const result = await lovable.auth.signInWithOAuth('lovable', { redirect_uri: window.location.origin });
      if (result.error) throw result.error;
      if (result.redirected) return;
      notify(lang === 'ar' ? 'تم تسجيل الدخول بأمان.' : 'Signed in securely.', 'success');
      await loadIdentity();
    } catch (error: unknown) {
      setAuthError(error instanceof Error ? error.message : text('error'));
    } finally {
      setBusy(false);
    }
  };

  const signUp = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await setupOwnerAccount(loginEmail.trim().toLowerCase(), ownerName.trim(), localPassword);
      setLocalPassword('');
      notify(lang === 'ar' ? 'تم إنشاء الحساب.' : 'Account created.', 'success');
      await loadIdentity();
    } catch (error: any) {
      notify(error.message || text('error'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    try { await signOutEverywhere(); } catch { /* local state cleared */ }
    setMe(null);
    setData(emptyData);
    setOnlineStaff([]);
    setAuth('signedout');
    setNetwork('offline');
    try { sessionStorage.clear(); } catch { /* storage unavailable */ }
  };

  const pagesForRole = useMemo(() => (me ? pages.filter((item) => item.roles.includes(me.role)) : []), [me]);
  const runRefresh = async () => {
    try {
      const outcome = await refresh();
      if (!outcome.complete) {
        notify(
          lang === 'ar' ? 'تعذر تحديث بعض البيانات. تحقق من الاتصال وأعد المحاولة.' : 'Some data could not be refreshed. Check the connection and retry.',
          'warning',
        );
        return;
      }
      notify(lang === 'ar' ? 'تم تحديث البيانات من الخادم.' : 'Server data refreshed.', 'success');
    } catch (error: any) {
      notify(error.message || text('error'), 'error');
    }
  };

  if (auth === 'loading') {
    return (
      <div className="splash">
        <img src={brandAssets.logoSymbol} alt="PLAYPAUSE" />
        <div className="loading-orbit" />
        <span>{text('loading')}…</span>
      </div>
    );
  }

  if (auth !== 'ready' || !me) {
    return (
      <LoginView
        auth={auth === 'ready' ? 'signedout' : auth}
        dark={dark}
        setDark={setDark}
        lang={lang}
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
        onSignUp={signUp}
        onSignInWithGoogle={signInWithGoogle}
        onSignInWithLovable={signInWithLovable}
        onLogout={logout}
        onIdentityLoaded={loadIdentity}
        notify={notify}
      />
    );
  }

  const props = { user: me, data, lang, text, network, refresh, notify, onlineStaff, currentPage: page };
  let content: React.ReactNode;
  switch (page) {
    case 'dashboard': content = <DashboardView {...props} onNavigate={(target) => setPage(target as Page)} />; break;
    case 'kids': content = <KidsView {...props} />; break;
    case 'cafe': content = <CafeView {...props} />; break;
    case 'menu': content = <MenuView {...props} />; break;
    case 'pricing': content = <PricingView {...props} />; break;
    case 'memberships': content = <MembershipsView {...props} />; break;
    case 'shifts': content = <ShiftsView {...props} />; break;
    case 'inventory': content = <InventoryView {...props} />; break;
    case 'reports': content = <ReportsView {...props} />; break;
    case 'audit': content = <AuditView {...props} />; break;
    case 'team': content = <TeamView {...props} />; break;
    case 'messages': content = <MessagesView {...props} />; break;
    default: content = <SettingsView {...props} theme={theme} dark={dark} setTheme={setTheme} setDark={setDark} setLang={setLang} />;
  }

  const syncAgo = (() => {
    if (!lastSynced) return lang === 'ar' ? 'لم تتم المزامنة بعد' : 'not synced yet';
    const sec = Math.round((Date.now() - lastSynced) / 1000);
    const time = new Date(lastSynced).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
    if (sec < 30) return lang === 'ar' ? `آخر تحديث الآن (${time})` : `updated just now (${time})`;
    const min = Math.round(sec / 60);
    return lang === 'ar' ? `آخر تحديث منذ ${Math.max(1, min)} د (${time})` : `updated ${Math.max(1, min)} min ago (${time})`;
  })();
  const networkKind = network === 'online' ? 'success' : network === 'offline' ? 'danger' : network === 'error' ? 'warning' : 'neutral';

  return (
    <div className="app-shell" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="sidebar">
        <div className="topbar-main">
          <div className="brand-lockup">
            <img src={brandAssets.logoSymbol} alt="PLAYPAUSE" />
            <div><strong>PLAYPAUSE OS</strong><small>{text('welcome')}</small></div>
          </div>
          <div className="onduty-line">
            <small>{lang === 'ar' ? 'الموظف المسؤول الحالي:' : 'On duty:'}</small>
            <b>{me.name}</b>
            <span>({me.username || me.email || '—'})</span>
            <span className="presence-count-badge" title={text('onlineStaff')}>
              <span className="presence-dot-live" />
              {onlineStaff.length || 1} {lang === 'ar' ? 'متصل' : 'online'}
            </span>
          </div>
          <div className="topbar-controls">
            <span className={`network-pill ${networkKind}`} title={lastSynced ? new Date(lastSynced).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB') : ''}>
              <span className={`sync-dot sync-dot-${network}`} />
              {text(statusText[network])}
              <span className="sync-time">· {syncAgo}</span>
            </span>
            <button className="icon-button" aria-label={dark ? text('lightMode') : text('darkMode')} title={dark ? text('lightMode') : text('darkMode')} onClick={() => setDark((x) => !x)}>
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button className="icon-button" aria-label={text('language')} title={text('language')} onClick={() => setLang((x) => (x === 'ar' ? 'en' : 'ar'))}>
              {lang === 'ar' ? 'EN' : 'ع'}
            </button>
            <button className="icon-button" aria-label={text('refresh')} title={text('refresh')} onClick={() => void runRefresh()}>
              <RefreshCw size={16} />
            </button>
            <button className="btn btn-danger exit-button" onClick={() => void logout()}>
              <LogOut size={16} />{lang === 'ar' ? 'خروج' : 'Exit'}
            </button>
          </div>
        </div>
        <nav className="main-nav" aria-label={lang === 'ar' ? 'التنقل الرئيسي' : 'Main navigation'}>
          {pagesForRole.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              className={`nav-item ${page === key ? 'active' : ''}`}
              onClick={() => setPage(key)}
              aria-current={page === key ? 'page' : undefined}
            >
              <Icon size={16} />
              <span>{text(label)}</span>
            </button>
          ))}
        </nav>
      </header>

      <main className="main-panel">
        <div className="workspace-content">{content}</div>
      </main>

      <MessengerWidget {...props} />

      <div className="notice-stack" aria-live="polite">
        {notices.map((notice) => (
          <div key={notice.id} className={`notice notice-${notice.type}`}>
            <Bell size={15} />
            <span>{notice.message}</span>
            <button onClick={() => setNotices((items) => items.filter((x) => x.id !== notice.id))} aria-label={text('close')}>×</button>
          </div>
        ))}
      </div>
    </div>
  );
}
