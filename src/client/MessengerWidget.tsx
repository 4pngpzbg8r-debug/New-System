import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CheckCheck, MessageSquare, Search, Send, Users, WifiOff, X } from "lucide-react";
import { api, idempotencyKey } from "./api.js";
import { brandAssets } from "./assets.js";
import { Badge, Button, EmptyState, Input, Textarea, formatDate } from "./components.js";
import { enqueueSafeOperation, isOfflineTransportError } from "./offlineQueue.js";
import type { ViewProps } from "./types.js";

const txt = (lang: string, en: string, ar: string) => (lang === "ar" ? ar : en);
type Recipient = { id: string; name: string; role: string };

type ActiveThread =
  { kind: "channel"; channel: "team" | "kids" | "cafe" } | { kind: "direct"; recipientId: string };

export interface MessengerWidgetProps extends ViewProps {
  externalOpen?: boolean;
  onExternalOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}

export function MessengerWidget({
  user,
  data,
  lang,
  text,
  refresh,
  notify,
  onlineStaff = [],
  externalOpen,
  onExternalOpenChange,
  hideTrigger = false,
}: MessengerWidgetProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = typeof externalOpen === "boolean" ? externalOpen : internalOpen;
  const setOpen = (next: boolean | ((current: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(open) : next;
    if (typeof externalOpen !== "boolean") setInternalOpen(resolved);
    onExternalOpenChange?.(resolved);
  };
  const [thread, setThread] = useState<ActiveThread>({ kind: "channel", channel: "team" });
  const [threadSearch, setThreadSearch] = useState("");
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [recipientError, setRecipientError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const markedIds = useRef(new Set<string>());

  const channels = useMemo(
    () =>
      user.role === "management"
        ? (["team", "kids", "cafe"] as const)
        : (["team", user.role === "kids_cashier" ? "kids" : "cafe"] as const),
    [user.role],
  );
  const messages = data.messages || [];

  const onlineUserIds = useMemo(
    () => new Set((onlineStaff || []).map((m) => m.userId)),
    [onlineStaff],
  );

  const visibleMessages = useMemo(() => {
    if (thread.kind === "direct") {
      return messages.filter(
        (message: any) =>
          message.channel === "direct" &&
          (message.senderId === thread.recipientId || message.recipientId === thread.recipientId),
      );
    }
    return messages.filter((message: any) => message.channel === thread.channel);
  }, [messages, thread]);

  const unreadCount = useMemo(
    () => messages.filter((m: any) => m.unread && m.senderId !== user.id).length,
    [messages, user.id],
  );

  const channelMeta = useMemo(
    () =>
      channels.map((ch) => {
        const chMsgs = messages.filter((m: any) => m.channel === ch);
        const latest = chMsgs[chMsgs.length - 1];
        const unread = chMsgs.filter((m: any) => m.unread && m.senderId !== user.id).length;
        const label = ch === "team" ? txt(lang, "All staff", "كل الفريق") : text(`${ch}Channel`);
        return { channel: ch, label, latest, unread };
      }),
    [channels, messages, lang, text, user.id],
  );

  const directMeta = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    return recipients
      .filter((r) => !q || `${r.name} ${text(r.role)}`.toLowerCase().includes(q))
      .map((r) => {
        const dm = messages.filter(
          (m: any) => m.channel === "direct" && (m.senderId === r.id || m.recipientId === r.id),
        );
        const latest = dm[dm.length - 1];
        const unread = dm.filter((m: any) => m.unread && m.senderId !== user.id).length;
        const isOnline = onlineUserIds.has(r.id);
        return { ...r, latest, unread, isOnline };
      })
      .sort((a, b) => Number(b.isOnline) - Number(a.isOnline) || b.unread - a.unread);
  }, [recipients, threadSearch, messages, onlineUserIds, text, user.id]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api<any>("/api/public/messages/recipients")
      .then((result) => {
        if (cancelled) return;
        setRecipients(result.recipients || []);
        setRecipientError("");
      })
      .catch((error: any) => {
        if (!cancelled)
          setRecipientError(
            error.message ||
              txt(lang, "Could not load staff recipients.", "تعذر تحميل قائمة الموظفين."),
          );
      });
    return () => {
      cancelled = true;
    };
  }, [open, lang]);

  useEffect(() => {
    if (!open) return;
    const unread = visibleMessages.filter(
      (message: any) =>
        message.senderId !== user.id && message.unread && !markedIds.current.has(message.id),
    );
    if (unread.length === 0) return;
    unread.forEach((message: any) => markedIds.current.add(message.id));
    void api("/api/public/messages/read", {
      method: "POST",
      body: JSON.stringify({ ids: unread.map((message: any) => message.id) }),
    })
      .then(() => refresh())
      .catch(() => unread.forEach((message: any) => markedIds.current.delete(message.id)));
  }, [open, visibleMessages, user.id, refresh]);

  useEffect(() => {
    if (open && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [open, visibleMessages.length, thread]);

  const activeDirectRecipient =
    thread.kind === "direct" ? recipients.find((r) => r.id === thread.recipientId) : null;
  const activeTitle =
    thread.kind === "direct"
      ? activeDirectRecipient?.name || txt(lang, "Direct chat", "محادثة مباشرة")
      : thread.channel === "team"
        ? txt(lang, "All staff", "كل الفريق")
        : text(`${thread.channel}Channel`);

  const send = async (event?: FormEvent) => {
    if (event) event.preventDefault();
    const message = body.trim();
    if (!message || busy) return;
    if (thread.kind === "direct" && !thread.recipientId) {
      return notify(txt(lang, "Choose an employee first.", "اختر موظفاً أولاً."), "error");
    }
    const payload =
      thread.kind === "direct"
        ? { channel: "direct", body: message, recipientId: thread.recipientId }
        : { channel: thread.channel, body: message };

    setBusy(true);
    try {
      await api("/api/public/messages", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify(payload),
      });
      setBody("");
      await refresh();
    } catch (error: any) {
      if (isOfflineTransportError(error)) {
        enqueueSafeOperation({
          kind: "team_message",
          endpoint: "/api/public/messages",
          method: "POST",
          body: payload,
          label: txt(lang, "Team message", "رسالة فريق"),
        });
        setBody("");
        notify(
          txt(
            lang,
            "Offline: message queued and will send automatically on reconnect.",
            "غير متصل: تم حفظ الرسالة وستُرسل تلقائياً عند عودة الاتصال.",
          ),
          "warning",
        );
      } else {
        notify(
          error.message ||
            txt(
              lang,
              "The message was not confirmed by the server.",
              "لم يؤكد الخادم حفظ الرسالة.",
            ),
          "error",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="messenger-widget" dir={lang === "ar" ? "rtl" : "ltr"}>
      {open && (
        <section
          className="messenger-panel-two"
          role="dialog"
          aria-label={text("messages")}
          aria-modal="false"
        >
          <header className="messenger-two-header">
            <div className="inline-actions" style={{ gap: "10px" }}>
              <span
                className="quick-shortcut-glass-frame"
                style={{ width: "36px", height: "36px", borderRadius: "11px" }}
              >
                <MessageSquare size={18} />
              </span>
              <div>
                <strong style={{ display: "block", fontSize: ".95rem" }}>{text("messages")}</strong>
                <small style={{ color: "var(--muted-2)", fontSize: ".72rem" }}>
                  {onlineStaff.length} {txt(lang, "staff online", "متصلون الآن")} ·{" "}
                  {txt(lang, "Real-time team hub", "تواصل فوري للفريق")}
                </small>
              </div>
            </div>
            <button
              type="button"
              className="icon-button"
              onClick={() => setOpen(false)}
              aria-label={text("close")}
            >
              <X size={17} />
            </button>
          </header>

          {/* Left Navigation Column: Channels & Direct Staff Threads */}
          <aside
            className="messenger-sidebar-list"
            aria-label={txt(lang, "Conversations", "المحادثات")}
          >
            <label className="search-control" style={{ marginBottom: "6px" }}>
              <Search size={14} />
              <Input
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
                placeholder={txt(lang, "Search staff or channel…", "بحث موظف أو قناة…")}
              />
            </label>

            <small
              style={{
                fontSize: ".68rem",
                fontWeight: 800,
                color: "var(--muted-2)",
                padding: "2px 6px",
              }}
            >
              {txt(lang, "AREA CHANNELS", "قنوات الأقسام")}
            </small>
            {channelMeta.map((ch) => (
              <button
                key={ch.channel}
                type="button"
                className={`messenger-thread-btn ${thread.kind === "channel" && thread.channel === ch.channel ? "active" : ""}`}
                onClick={() => setThread({ kind: "channel", channel: ch.channel })}
              >
                <span className="status-dot status-online" />
                <span className="messenger-thread-main">
                  <b>{ch.label}</b>
                  <small>
                    {ch.latest
                      ? `${ch.latest.senderName || ""}: ${ch.latest.body}`
                      : txt(lang, "No messages yet", "لا رسائل بعد")}
                  </small>
                </span>
                {ch.unread > 0 && <Badge kind="warning">{ch.unread}</Badge>}
              </button>
            ))}

            <small
              style={{
                fontSize: ".68rem",
                fontWeight: 800,
                color: "var(--muted-2)",
                padding: "6px 6px 2px",
                display: "flex",
                alignItems: "center",
                gap: "4px",
              }}
            >
              <Users size={11} /> {txt(lang, "DIRECT STAFF", "رسائل الموظفين المباشرة")}
            </small>
            {recipientError && <p className="messenger-error">{recipientError}</p>}
            {directMeta.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`messenger-thread-btn ${thread.kind === "direct" && thread.recipientId === r.id ? "active" : ""}`}
                onClick={() => setThread({ kind: "direct", recipientId: r.id })}
              >
                <span
                  className={`status-dot ${r.isOnline ? "status-online" : "status-offline"}`}
                  title={r.isOnline ? "Online" : "Offline"}
                />
                <span className="messenger-thread-main">
                  <b>{r.name}</b>
                  <small>{r.latest ? r.latest.body : text(r.role)}</small>
                </span>
                {r.unread > 0 && <Badge kind="danger">{r.unread}</Badge>}
              </button>
            ))}
          </aside>

          {/* Right Thread Pane */}
          <div className="messenger-chat-pane">
            <div
              className="inline-actions"
              style={{
                justifyContent: "space-between",
                paddingBottom: "8px",
                borderBottom: "1px solid var(--border)",
              }}
            >
              <div>
                <strong style={{ fontSize: ".92rem" }}>{activeTitle}</strong>
                {activeDirectRecipient && (
                  <small style={{ display: "block", fontSize: ".72rem", color: "var(--muted-2)" }}>
                    {text(activeDirectRecipient.role)} ·{" "}
                    {onlineUserIds.has(activeDirectRecipient.id)
                      ? txt(lang, "Online now", "متصل الآن")
                      : txt(lang, "Offline (receives when back)", "غير متصل (سيستلم عند العودة)")}
                  </small>
                )}
              </div>
              {typeof navigator !== "undefined" && navigator.onLine === false && (
                <Badge kind="warning">
                  <WifiOff size={12} /> {txt(lang, "Offline Queue", "وضع عدم الاتصال")}
                </Badge>
              )}
            </div>

            <div
              ref={listRef}
              className="messenger-message-list"
              style={{ flex: 1, minHeight: 0 }}
              aria-live="polite"
            >
              {visibleMessages.length === 0 ? (
                <EmptyState
                  title={txt(lang, "No messages yet", "لا توجد رسائل بعد")}
                  detail={txt(
                    lang,
                    "Send a message to start collaborating with your team.",
                    "أرسل رسالة لبدء المحادثة مع الفريق.",
                  )}
                />
              ) : (
                visibleMessages.map((message: any) => {
                  const mine = message.senderId === user.id;
                  return (
                    <article
                      key={message.id}
                      className={`messenger-message ${mine ? "mine" : "theirs"}`}
                    >
                      <div className="messenger-message-meta">
                        <b>{message.senderName || txt(lang, "Staff", "فريق العمل")}</b>
                        <time>{formatDate(message.createdAt, lang)}</time>
                      </div>
                      <p>{message.body}</p>
                      {thread.kind === "direct" && mine && (
                        <small
                          className="read-receipt"
                          style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
                        >
                          <CheckCheck size={12} />
                          {message.readAt
                            ? txt(lang, "Read", "مقروءة")
                            : txt(lang, "Sent", "مرسلة")}
                        </small>
                      )}
                    </article>
                  );
                })
              )}
            </div>

            <form className="messenger-compose" onSubmit={(event) => void send(event)}>
              <Textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void send();
                  }
                }}
                rows={2}
                maxLength={2000}
                placeholder={txt(
                  lang,
                  "Write a message… (Enter to send)",
                  "اكتب رسالة… (Enter للإرسال)",
                )}
                required
              />
              <Button type="submit" disabled={busy || !body.trim()} loading={busy}>
                <Send size={15} />
                {text("sendMessage")}
              </Button>
            </form>
          </div>
        </section>
      )}

      {!hideTrigger && (
        <button
          type="button"
          className={`floating-messenger-glass-btn floating-icon-only${unreadCount > 0 ? " has-unread" : ""}${open ? " is-open" : ""}`}
          onClick={() => setOpen((current) => !current)}
          aria-label={text("messages")}
          aria-expanded={open}
          title={text("messages")}
        >
          <img src={brandAssets.chatIcon} alt="" className="floating-btn-standalone-chat" />
          {unreadCount > 0 && <i className="messenger-unread">{Math.min(unreadCount, 99)}</i>}
        </button>
      )}
    </div>
  );
}
