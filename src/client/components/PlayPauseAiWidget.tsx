import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Play,
  Send,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api.js";
import { brandAssets } from "../assets.js";
import type { Language } from "../i18n.js";

type AiVisualState = "idle" | "listening" | "processing" | "speaking" | "muted" | "error";

interface ToolResultCard {
  name: string;
  status: "success" | "awaiting_confirmation" | "denied" | "failed";
  summary: string;
  data?: unknown;
}

interface PendingConfirmation {
  token: string;
  toolName: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  expiresAt: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolResults?: ToolResultCard[];
  pendingConfirmation?: PendingConfirmation | null;
  status?: string;
}

export function PlayPauseAiWidget({ lang }: { lang: Language }) {
  const isAr = lang === "ar";
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState<"idle" | "listening" | "processing" | "speaking">("idle");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyPreview, setBusyPreview] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const visualState: AiVisualState =
    activity === "listening"
      ? "listening"
      : activity === "processing"
        ? "processing"
        : activity === "speaking"
          ? "speaking"
          : errorMsg
            ? "error"
            : !autoSpeak
              ? "muted"
              : "idle";

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const [prefs, hist] = await Promise.all([
          api<{ autoSpeak: boolean; configured: boolean }>("/api/public/ai/preferences"),
          api<{ messages: ChatMessage[] }>("/api/public/ai/history"),
        ]);
        if (cancelled) return;
        setAutoSpeak(prefs.autoSpeak !== false);
        setConfigured(prefs.configured);
        if (Array.isArray(hist.messages) && hist.messages.length > 0) {
          setMessages(hist.messages);
        }
      } catch {
        // Keep Dr.Solly non-blocking if preference sync fails temporarily
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, activity, open]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
    };
  }, []);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setActivity((prev) => (prev === "speaking" ? "idle" : prev));
  };

  const playWavBase64 = (base64: string, mimeType = "audio/wav") => {
    stopAudio();
    try {
      const audio = new Audio(`data:${mimeType};base64,${base64}`);
      audioRef.current = audio;
      setActivity("speaking");
      audio.onended = () => setActivity("idle");
      audio.onerror = () => setActivity("idle");
      void audio.play().catch(() => setActivity("idle"));
    } catch {
      setActivity("idle");
    }
  };

  const toggleAutoSpeak = async () => {
    const nextSpeak = !autoSpeak;
    if (!nextSpeak) stopAudio();
    setAutoSpeak(nextSpeak);
    try {
      await api("/api/public/ai/preferences", {
        method: "PUT",
        body: JSON.stringify({ autoSpeak: nextSpeak }),
      });
    } catch {
      /* best-effort preference persistence */
    }
  };

  const previewDrSollyVoice = async () => {
    setBusyPreview(true);
    setErrorMsg(null);
    try {
      const sample = "صباح الفل يا باشا! أنا Dr.Solly، زميلك في PLAYPAUSE، قولّي محتاج إيه وأنا هظبطلك الدنيا حالاً.";
      const res = await api<{ audioBase64: string; audioMimeType: string }>("/api/public/ai/tts", {
        method: "POST",
        body: JSON.stringify({ text: sample }),
      });
      playWavBase64(res.audioBase64, res.audioMimeType);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر تشغيل تجربة صوت Dr.Solly حالياً."
            : "Could not preview Dr.Solly voice right now.",
      );
    } finally {
      setBusyPreview(false);
    }
  };

  const sendMessage = async (textToSend?: string) => {
    const clean = (textToSend ?? input).trim();
    if (!clean || activity === "processing") return;
    setErrorMsg(null);
    setInput("");

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: clean };
    setMessages((prev) => [...prev, userMsg]);
    setActivity("processing");

    try {
      const historyPayload = messages.slice(-6).map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const res = await api<{
        reply: string;
        toolResults: ToolResultCard[];
        pendingConfirmation: PendingConfirmation | null;
        audioBase64: string | null;
        audioMimeType: string | null;
        status: string;
      }>("/api/public/ai/chat", {
        method: "POST",
        body: JSON.stringify({
          message: clean,
          speak: autoSpeak,
          history: historyPayload,
        }),
      });

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: res.reply,
        toolResults: res.toolResults,
        pendingConfirmation: res.pendingConfirmation,
        status: res.status,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (res.audioBase64 && autoSpeak) {
        playWavBase64(res.audioBase64, res.audioMimeType || "audio/wav");
      } else {
        setActivity("idle");
      }
    } catch (err) {
      setActivity("idle");
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر الاتصال بـ Dr.Solly حالياً."
            : "Could not reach Dr.Solly right now.",
      );
    }
  };

  const handleConfirm = async (token: string, decision: "confirm" | "cancel", msgId: string) => {
    setActivity("processing");
    setErrorMsg(null);
    try {
      const res = await api<{ status: string; reply: string; result?: ToolResultCard }>(
        "/api/public/ai/confirm",
        {
          method: "POST",
          body: JSON.stringify({ token, decision }),
        },
      );
      setMessages((prev) =>
        prev
          .map((m) => (m.id === msgId ? { ...m, pendingConfirmation: null } : m))
          .concat({
            id: `c-${Date.now()}`,
            role: "assistant",
            content: res.reply,
            toolResults: res.result ? [res.result] : undefined,
            status: res.status,
          }),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : isAr ? "فشل تنفيذ التأكيد." : "Confirmation failed.");
    } finally {
      setActivity("idle");
    }
  };

  const toggleRecording = async () => {
    if (activity === "listening" && recorderRef.current) {
      recorderRef.current.stop();
      return;
    }
    stopAudio();
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        setActivity("processing");
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const s = String(reader.result || "");
              const idx = s.indexOf(",");
              resolve(idx >= 0 ? s.slice(idx + 1) : s);
            };
            reader.onerror = () => reject(new Error("Failed to read audio"));
            reader.readAsDataURL(blob);
          });
          const res = await api<{ transcript: string }>("/api/public/ai/transcribe", {
            method: "POST",
            body: JSON.stringify({
              audioBase64: base64,
              mimeType: blob.type || "audio/webm",
            }),
          });
          if (res.transcript?.trim()) {
            await sendMessage(res.transcript.trim());
          } else {
            setActivity("idle");
            setErrorMsg(isAr ? "مسمعتش صوت واضح، جرّب تاني يا باشا." : "No clear speech detected.");
          }
        } catch (err) {
          setActivity("idle");
          setErrorMsg(err instanceof Error ? err.message : isAr ? "فشل تحويل الصوت لنص." : "Transcription failed.");
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setActivity("listening");
    } catch {
      setActivity("idle");
      setErrorMsg(isAr ? "اسمح بالوصول للميكروفون من المتصفح الأول." : "Please allow microphone access.");
    }
  };

  const stateLabel =
    visualState === "listening"
      ? isAr ? "Dr.Solly بيسمعك دلوقتي..." : "Dr.Solly is listening..."
      : visualState === "processing"
        ? isAr ? "ثانية واحدة، براجعلك الأرقام..." : "Checking live data..."
        : visualState === "speaking"
          ? isAr ? "Dr.Solly بيتكلم..." : "Dr.Solly is speaking..."
          : visualState === "muted"
            ? isAr ? "الصوت مكتوم · Dr.Solly" : "Muted · Dr.Solly"
            : visualState === "error"
              ? isAr ? "تنبيه · اضغط لإعادة المحاولة" : "Error · tap to retry"
              : isAr ? "مساعدك الذكي في PLAYPAUSE · مصري" : "Your Egyptian Voice Ops Partner";

  return (
    <div className="pp-drsolly-dock-slot">
      {/* Official Dr.Solly Floating Dock Button — ALWAYS TOP of the 3-button vertical stack */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`pp-drsolly-fab is-${visualState}${open ? " is-open" : ""}`}
        aria-label={isAr ? "فتح مساعد Dr.Solly الصوتي" : "Open Dr.Solly Voice Assistant"}
        title={`Dr.Solly — ${stateLabel}`}
        aria-expanded={open}
      >
        <span className="pp-drsolly-state-ring" aria-hidden="true" />
        <img
          src={brandAssets.drSollyAvatar}
          alt="Dr.Solly"
          className="pp-drsolly-avatar-img"
          draggable={false}
        />
        {visualState === "speaking" && (
          <span className="pp-drsolly-wave" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
        )}
        {visualState === "muted" && (
          <span className="pp-drsolly-status-badge is-muted" aria-hidden="true">
            <MicOff size={10} />
          </span>
        )}
        {visualState === "error" && (
          <span className="pp-drsolly-status-badge is-error" aria-hidden="true">
            <AlertCircle size={10} />
          </span>
        )}
      </button>

      {/* Glassmorphic Dr.Solly Voice Workspace Drawer */}
      {open && (
        <aside
          className="pp-drsolly-drawer"
          dir={isAr ? "rtl" : "ltr"}
          aria-label="Dr.Solly"
        >
          {/* Header */}
          <header className="pp-drsolly-header">
            <img
              src={brandAssets.drSollyAvatar}
              alt="Dr.Solly"
              className="pp-drsolly-header-avatar"
              draggable={false}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: "0.02em" }}>Dr.Solly</div>
              <div style={{ fontSize: 11, opacity: 0.9 }}>{stateLabel}</div>
            </div>
            <button
              type="button"
              onClick={() => void toggleAutoSpeak()}
              aria-label={autoSpeak ? (isAr ? "كتم الصوت" : "Mute voice") : (isAr ? "تشغيل الصوت" : "Unmute voice")}
              className="pp-drsolly-icon-btn"
            >
              {autoSpeak ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            <button
              type="button"
              onClick={() => {
                stopAudio();
                setOpen(false);
              }}
              aria-label={isAr ? "إغلاق" : "Close"}
              className="pp-drsolly-icon-btn"
            >
              <X size={16} />
            </button>
          </header>

          {/* Single-identity Dr.Solly Voice Bar (no female option) */}
          <div className="pp-drsolly-voice-bar">
            <span style={{ fontWeight: 700, fontSize: 11.5 }}>
              {isAr ? "صوت Dr.Solly · عامية مصرية طبيعية" : "Dr.Solly · Natural Egyptian Male"}
            </span>
            <button
              type="button"
              disabled={busyPreview}
              onClick={() => void previewDrSollyVoice()}
              className="pp-drsolly-preview-btn"
            >
              {busyPreview ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
              <span>{isAr ? "جرّب الصوت" : "Preview"}</span>
            </button>
          </div>

          {configured === false && (
            <div className="pp-drsolly-warn-banner">
              {isAr
                ? "مفتاح GEMINI_API_KEY غير مضبوط في Secrets على الخادم حالياً."
                : "GEMINI_API_KEY is not configured in server Secrets yet."}
            </div>
          )}

          {/* Conversation */}
          <div className="pp-drsolly-messages">
            {messages.length === 0 && (
              <div className="pp-drsolly-welcome">
                <strong style={{ display: "block", marginBottom: 4 }}>
                  {isAr ? "صباح الفل! أنا Dr.Solly" : "Hey there! I'm Dr.Solly"}
                </strong>
                {isAr
                  ? "اتكلم بالمايك أو اكتبلي بالمصري عادي: مبيعات النهاردة، الوردية الحالية، البحث عن طفل أو عميل، نواقص المخزون، أو حالة قاعدة البيانات."
                  : "Speak or type naturally in Egyptian Arabic or English: today's sales, active shift, customer lookup, low stock, or database health."}
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                style={{
                  justifySelf: m.role === "user" ? "end" : "start",
                  maxWidth: "90%",
                  display: "grid",
                  gap: 6,
                }}
              >
                <div
                  style={{
                    padding: "9px 12px",
                    borderRadius: 16,
                    fontSize: 13,
                    lineHeight: 1.55,
                    background: m.role === "user" ? "#2563eb" : "rgba(148,163,184,0.16)",
                    color: m.role === "user" ? "#fff" : "inherit",
                  }}
                >
                  {m.content}
                </div>

                {m.toolResults && m.toolResults.length > 0 && (
                  <div style={{ display: "grid", gap: 4 }}>
                    {m.toolResults.map((tr, i) => (
                      <div
                        key={`${m.id}-tr-${i}`}
                        style={{
                          fontSize: 11,
                          padding: "6px 9px",
                          borderRadius: 10,
                          border: "1px solid var(--border, rgba(148,163,184,0.3))",
                          background:
                            tr.status === "success"
                              ? "rgba(22,163,74,0.08)"
                              : tr.status === "denied" || tr.status === "failed"
                                ? "rgba(220,38,38,0.08)"
                                : "rgba(245,158,11,0.08)",
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        {tr.status === "success" ? (
                          <CheckCircle2 size={13} color="#16a34a" />
                        ) : tr.status === "awaiting_confirmation" ? (
                          <ShieldAlert size={13} color="#d97706" />
                        ) : (
                          <XCircle size={13} color="#dc2626" />
                        )}
                        <span>{tr.summary}</span>
                      </div>
                    ))}
                  </div>
                )}

                {m.pendingConfirmation && (
                  <div
                    style={{
                      padding: 10,
                      borderRadius: 14,
                      border: "1.5px solid #d97706",
                      background: "rgba(245,158,11,0.12)",
                      display: "grid",
                      gap: 8,
                      fontSize: 12,
                    }}
                  >
                    <strong>{isAr ? m.pendingConfirmation.titleAr : m.pendingConfirmation.titleEn}</strong>
                    <span>{isAr ? m.pendingConfirmation.descriptionAr : m.pendingConfirmation.descriptionEn}</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => void handleConfirm(m.pendingConfirmation!.token, "confirm", m.id)}
                        style={{
                          flex: 1,
                          padding: "6px 10px",
                          borderRadius: 10,
                          border: 0,
                          background: "#16a34a",
                          color: "#fff",
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        {isAr ? "تأكيد التنفيذ" : "Confirm"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirm(m.pendingConfirmation!.token, "cancel", m.id)}
                        style={{
                          flex: 1,
                          padding: "6px 10px",
                          borderRadius: 10,
                          border: "1px solid #cbd5e1",
                          background: "transparent",
                          color: "inherit",
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        {isAr ? "إلغاء" : "Cancel"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {errorMsg && <div className="pp-drsolly-error-box">{errorMsg}</div>}
            <div ref={scrollEndRef} />
          </div>

          {/* Input Bar */}
          <form
            className="pp-drsolly-input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
          >
            <button
              type="button"
              onClick={() => void toggleRecording()}
              aria-label={activity === "listening" ? "Stop recording" : "Talk to Dr.Solly"}
              style={{
                width: 40,
                height: 40,
                borderRadius: 14,
                border: 0,
                background: activity === "listening" ? "#dc2626" : "rgba(37,99,235,0.14)",
                color: activity === "listening" ? "#fff" : "#2563eb",
                cursor: "pointer",
                display: "grid",
                placeItems: "center",
                flexShrink: 0,
              }}
            >
              {activity === "listening" ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={isAr ? "اتكلم بالمايك أو اكتب لـ Dr.Solly..." : "Speak or message Dr.Solly..."}
              className="pp-drsolly-input"
            />
            <button
              type="submit"
              disabled={!input.trim() || activity === "processing"}
              aria-label={isAr ? "إرسال" : "Send"}
              style={{
                width: 40,
                height: 40,
                borderRadius: 14,
                border: 0,
                background: "#2563eb",
                color: "#fff",
                cursor: "pointer",
                display: "grid",
                placeItems: "center",
                flexShrink: 0,
                opacity: !input.trim() || activity === "processing" ? 0.5 : 1,
              }}
            >
              {activity === "processing" ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
            </button>
          </form>
        </aside>
      )}
    </div>
  );
}
