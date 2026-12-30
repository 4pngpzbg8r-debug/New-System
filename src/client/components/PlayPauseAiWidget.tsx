/**
 * Dr.Solly Floating Assistant Widget
 *
 * Connects directly to the Supabase Edge Function `dr-solly` via
 * `supabase.functions.invoke("dr-solly", { body: ... })` so it operates
 * independently of Google Cloud Run permissions or billing upgrades.
 *
 * Setup:
 * 1. Add `GEMINI_API_KEY` in Supabase Dashboard -> Edge Functions -> Secrets
 * 2. Deploy: `npx supabase functions deploy dr-solly --no-verify-jwt`
 */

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
import { isSupabaseClientConfigured, supabase } from "@/integrations/supabase/client";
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

interface DrSollyContext {
  userName?: string;
  userRole?: string;
  currentPage?: string;
}

interface EdgeFunctionErrorPayload {
  error?: string;
  missingKey?: boolean;
  configured?: boolean;
  message?: string;
}

interface ParsedInvokeError {
  message: string;
  isMissingKey: boolean;
}

const AUTO_SPEAK_STORAGE_KEY = "pp_dr_solly_auto_speak";

function readAutoSpeakPref(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_SPEAK_STORAGE_KEY);
    if (raw === "false") return false;
  } catch {
    // Ignore storage access errors
  }
  return true;
}

function writeAutoSpeakPref(value: boolean): void {
  try {
    window.localStorage.setItem(AUTO_SPEAK_STORAGE_KEY, String(value));
  } catch {
    // Ignore storage access errors
  }
}

function isMissingKeyPayload(payload: EdgeFunctionErrorPayload | null | undefined): boolean {
  if (!payload || typeof payload !== "object") return false;
  return payload.missingKey === true || payload.error === "missing_gemini_api_key";
}

async function parseEdgeFunctionError(
  error: unknown,
  fallbackMessage: string,
): Promise<ParsedInvokeError> {
  if (error && typeof error === "object") {
    const maybeContext = (error as { context?: unknown }).context;
    if (maybeContext && typeof (maybeContext as Response).json === "function") {
      try {
        const res = maybeContext as Response;
        const cloned = typeof res.clone === "function" ? res.clone() : res;
        const body = (await cloned.json()) as EdgeFunctionErrorPayload;
        if (body && typeof body === "object") {
          return {
            message:
              typeof body.message === "string" && body.message.trim()
                ? body.message.trim()
                : fallbackMessage,
            isMissingKey: isMissingKeyPayload(body),
          };
        }
      } catch {
        // Non-JSON error response; fall through to error message
      }
    }
    const rawMsg = (error as { message?: unknown }).message;
    if (typeof rawMsg === "string" && rawMsg.trim()) {
      const lower = rawMsg.toLowerCase();
      if (lower.includes("failed to send a request") || lower.includes("fetch")) {
        return { message: fallbackMessage, isMissingKey: false };
      }
      return { message: rawMsg.trim(), isMissingKey: false };
    }
  }
  return { message: fallbackMessage, isMissingKey: false };
}

function pickArabicVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  const egVoice = voices.find((v) => v.lang.toLowerCase().startsWith("ar-eg"));
  if (egVoice) return egVoice;
  const arMaleVoice = voices.find(
    (v) =>
      v.lang.toLowerCase().startsWith("ar") &&
      /male|tariq|omar|hamed|maged|shakir|salman|naayf|rami|bassel/i.test(v.name),
  );
  if (arMaleVoice) return arMaleVoice;
  const anyArabic = voices.find((v) => v.lang.toLowerCase().startsWith("ar"));
  return anyArabic ?? null;
}

export function PlayPauseAiWidget({
  lang,
  context,
}: {
  lang: Language;
  context?: DrSollyContext;
}) {
  const isAr = lang === "ar";
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState<"idle" | "listening" | "processing" | "speaking">("idle");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyPreview, setBusyPreview] = useState(false);
  // Only set to true when the `dr-solly` Edge Function explicitly reports missing GEMINI_API_KEY
  const [missingKey, setMissingKey] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const processingRef = useRef(false);
  const autoSpeakRef = useRef(true);
  const statusCheckedRef = useRef(false);
  messagesRef.current = messages;
  autoSpeakRef.current = autoSpeak;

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
    setAutoSpeak(readAutoSpeakPref());
  }, []);

  useEffect(() => {
    if (!open || statusCheckedRef.current) return;
    if (!isSupabaseClientConfigured() || !supabase.functions?.invoke) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase.functions.invoke<EdgeFunctionErrorPayload>(
          "dr-solly",
          { body: { action: "status" } },
        );
        if (cancelled) return;
        if (error) {
          const parsed = await parseEdgeFunctionError(error, "");
          if (!cancelled) {
            setMissingKey(parsed.isMissingKey);
          }
          return;
        }
        if (data && isMissingKeyPayload(data)) {
          setMissingKey(true);
        } else if (data?.configured === true) {
          statusCheckedRef.current = true;
          setMissingKey(false);
        }
      } catch {
        // Do not flag GEMINI_API_KEY as missing on transient network/deploy errors
        if (!cancelled) setMissingKey(false);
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
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (audioObjectUrlRef.current) {
        URL.revokeObjectURL(audioObjectUrlRef.current);
        audioObjectUrlRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const stopAudio = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioObjectUrlRef.current) {
      URL.revokeObjectURL(audioObjectUrlRef.current);
      audioObjectUrlRef.current = null;
    }
    setActivity((prev) => (prev === "speaking" ? "idle" : prev));
  };

  const speakWithBrowser = (textToSpeak: string): boolean => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setActivity("idle");
      setErrorMsg(
        isAr
          ? "المتصفح الحالي لا يدعم تشغيل الصوت التلقائي."
          : "This browser does not support speech playback.",
      );
      return false;
    }
    stopAudio();
    try {
      const synthesis = window.speechSynthesis;
      const utterance = new SpeechSynthesisUtterance(textToSpeak);
      const voices = synthesis.getVoices();
      const hasArabic = /[\u0600-\u06FF]/.test(textToSpeak);
      if (hasArabic) {
        const arabicVoice = pickArabicVoice(voices);
        utterance.lang = arabicVoice?.lang || "ar-EG";
        if (arabicVoice) utterance.voice = arabicVoice;
      } else {
        utterance.lang = "en-US";
      }
      utterance.rate = 1.02;
      utterance.pitch = 0.96;
      utterance.onstart = () => setActivity("speaking");
      utterance.onend = () => setActivity((prev) => (prev === "speaking" ? "idle" : prev));
      utterance.onerror = () => setActivity((prev) => (prev === "speaking" ? "idle" : prev));
      setActivity("speaking");
      synthesis.speak(utterance);
      return true;
    } catch {
      setActivity("idle");
      setErrorMsg(
        isAr
          ? "تعذر تشغيل صوت Dr.Solly حالياً."
          : "Could not play Dr.Solly voice right now.",
      );
      return false;
    }
  };

  const speakMessageText = async (textToSpeak: string) => {
    if (!textToSpeak.trim()) return;
    setErrorMsg(null);
    speakWithBrowser(textToSpeak);
  };

  const toggleAutoSpeak = () => {
    const nextSpeak = !autoSpeak;
    if (!nextSpeak) stopAudio();
    setAutoSpeak(nextSpeak);
    writeAutoSpeakPref(nextSpeak);
  };

  const previewDrSollyVoice = async () => {
    setBusyPreview(true);
    setErrorMsg(null);
    try {
      const sample =
        "صباح الفل يا باشا! أنا Dr.Solly، زميلك في PLAYPAUSE، قولّي محتاج إيه وأنا هظبطلك الدنيا حالاً.";
      speakWithBrowser(sample);
    } finally {
      setBusyPreview(false);
    }
  };

  const ensureEdgeFunctionClient = (): boolean => {
    if (!isSupabaseClientConfigured() || !supabase.functions?.invoke) {
      setErrorMsg(
        isAr
          ? "اتصال Supabase غير مضبوط بعد لتشغيل Dr.Solly."
          : "Supabase client is not configured for Dr.Solly yet.",
      );
      return false;
    }
    return true;
  };

  const sendMessage = async (textToSend?: string, options?: { fromVoice?: boolean }) => {
    const clean = (textToSend ?? input).trim();
    if (!clean) return;
    if (processingRef.current && !options?.fromVoice) return;
    if (!ensureEdgeFunctionClient()) return;

    setErrorMsg(null);
    setInput("");

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: clean };
    const priorHistory = messagesRef.current.slice(-10).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    setMessages((prev) => [...prev, userMsg]);
    processingRef.current = true;
    setActivity("processing");

    const shouldSpeak = autoSpeakRef.current;
    try {
      const { data, error } = await supabase.functions.invoke<
        { reply?: string } & EdgeFunctionErrorPayload
      >("dr-solly", {
        body: {
          prompt: clean,
          history: priorHistory,
          context: {
            lang,
            assistantName: "Dr.Solly",
            ...(context?.userName ? { userName: context.userName } : {}),
            ...(context?.userRole ? { userRole: context.userRole } : {}),
            ...(context?.currentPage ? { currentPage: context.currentPage } : {}),
          },
        },
      });

      if (error) {
        const parsed = await parseEdgeFunctionError(
          error,
          isAr
            ? "تعذر الاتصال بـ Dr.Solly حالياً. تأكد من نشر الدالة dr-solly على Supabase."
            : "Could not reach Dr.Solly right now. Ensure the dr-solly function is deployed on Supabase.",
        );
        setMissingKey(parsed.isMissingKey);
        setActivity("idle");
        setErrorMsg(parsed.message);
        return;
      }

      if (data && isMissingKeyPayload(data)) {
        setMissingKey(true);
        setActivity("idle");
        setErrorMsg(
          data.message ||
            (isAr
              ? "مفتاح GEMINI_API_KEY غير مضبوط في Secrets على Supabase."
              : "GEMINI_API_KEY is not configured in Supabase Secrets."),
        );
        return;
      }

      const replyText = typeof data?.reply === "string" ? data.reply.trim() : "";
      if (!replyText) {
        setActivity("idle");
        setErrorMsg(
          (typeof data?.message === "string" && data.message.trim()) ||
            (isAr
              ? "لم يصل رد واضح من Dr.Solly، حاول مرة أخرى."
              : "No clear reply received from Dr.Solly. Please try again."),
        );
        return;
      }

      setMissingKey(false);
      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: replyText,
        status: "ok",
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (shouldSpeak) {
        speakWithBrowser(replyText);
      } else {
        setActivity("idle");
      }
    } catch (err) {
      setActivity("idle");
      const parsed = await parseEdgeFunctionError(
        err,
        isAr ? "تعذر الاتصال بـ Dr.Solly حالياً." : "Could not reach Dr.Solly right now.",
      );
      setMissingKey(parsed.isMissingKey);
      setErrorMsg(parsed.message);
    } finally {
      processingRef.current = false;
    }
  };

  const handleConfirm = async (_token: string, decision: "confirm" | "cancel", msgId: string) => {
    setMessages((prev) =>
      prev
        .map((m) => (m.id === msgId ? { ...m, pendingConfirmation: null } : m))
        .concat({
          id: `c-${Date.now()}`,
          role: "assistant",
          content:
            decision === "cancel"
              ? isAr
                ? "تمام يا باشا، لغينا العملية ومفيش أي حاجة اتغيرت."
                : "Got it, cancelled with no changes."
              : isAr
                ? "يرجى تنفيذ هذا الإجراء من شاشة النظام المختصة لتأكيد الصلاحيات."
                : "Please perform this action directly from the relevant workspace screen.",
          status: decision === "cancel" ? "cancelled" : "info",
        }),
    );
  };

  const pickRecorderMimeType = (): string | undefined => {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      return undefined;
    }
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
      "audio/ogg;codecs=opus",
      "audio/ogg",
    ];
    return candidates.find((type) => {
      try {
        return MediaRecorder.isTypeSupported(type);
      } catch {
        return false;
      }
    });
  };

  const toggleRecording = async () => {
    if (activity === "listening" && recorderRef.current) {
      if (recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      return;
    }
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setErrorMsg(
        isAr
          ? "المتصفح الحالي لا يدعم التسجيل الصوتي. جرّب Chrome أو Safari عبر HTTPS."
          : "Voice recording is not supported in this browser. Use Chrome or Safari over HTTPS.",
      );
      return;
    }
    if (!ensureEdgeFunctionClient()) return;

    stopAudio();
    setErrorMsg(null);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      const preferredMime = pickRecorderMimeType();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onerror = () => {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        processingRef.current = false;
        setActivity("idle");
        setErrorMsg(isAr ? "حدث خطأ أثناء التسجيل الصوتي." : "Recording error occurred.");
      };
      recorder.onstop = async () => {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        const resolvedMime = recorder.mimeType || preferredMime || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: resolvedMime });
        chunksRef.current = [];
        if (blob.size < 200) {
          setActivity("idle");
          setErrorMsg(
            isAr
              ? "التسجيل قصير جداً، اضغط وتكلم بوضوح."
              : "Recording was too short. Please try again.",
          );
          return;
        }
        processingRef.current = true;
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

          const { data, error } = await supabase.functions.invoke<
            { transcript?: string } & EdgeFunctionErrorPayload
          >("dr-solly", {
            body: {
              action: "transcribe",
              audioBase64: base64,
              mimeType: resolvedMime,
            },
          });

          if (error) {
            const parsed = await parseEdgeFunctionError(
              error,
              isAr ? "فشل تحويل الصوت لنص." : "Transcription failed.",
            );
            setMissingKey(parsed.isMissingKey);
            processingRef.current = false;
            setActivity("idle");
            setErrorMsg(parsed.message);
            return;
          }

          if (data && isMissingKeyPayload(data)) {
            setMissingKey(true);
            processingRef.current = false;
            setActivity("idle");
            setErrorMsg(
              data.message ||
                (isAr
                  ? "مفتاح GEMINI_API_KEY غير مضبوط في Secrets على Supabase."
                  : "GEMINI_API_KEY is not configured in Supabase Secrets."),
            );
            return;
          }

          setMissingKey(false);
          const transcript = typeof data?.transcript === "string" ? data.transcript.trim() : "";
          if (transcript) {
            await sendMessage(transcript, { fromVoice: true });
          } else {
            processingRef.current = false;
            setActivity("idle");
            setErrorMsg(
              isAr ? "مسمعتش صوت واضح، جرّب تاني يا باشا." : "No clear speech detected.",
            );
          }
        } catch (err) {
          processingRef.current = false;
          setActivity("idle");
          const parsed = await parseEdgeFunctionError(
            err,
            isAr ? "فشل تحويل الصوت لنص." : "Transcription failed.",
          );
          setMissingKey(parsed.isMissingKey);
          setErrorMsg(parsed.message);
        }
      };
      recorderRef.current = recorder;
      recorder.start(250);
      setActivity("listening");
    } catch {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setActivity("idle");
      setErrorMsg(
        isAr ? "اسمح بالوصول للميكروفون من المتصفح الأول." : "Please allow microphone access.",
      );
    }
  };

  const stateLabel =
    visualState === "listening"
      ? isAr ? "Dr.Solly بيسمعك دلوقتي..." : "Dr.Solly is listening..."
      : visualState === "processing"
        ? isAr ? "ثانية واحدة، براجعلك طلبك..." : "Thinking..."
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
              onClick={toggleAutoSpeak}
              aria-label={
                autoSpeak
                  ? isAr
                    ? "كتم الصوت"
                    : "Mute voice"
                  : isAr
                    ? "تشغيل الصوت"
                    : "Unmute voice"
              }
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

          {missingKey && (
            <div className="pp-drsolly-warn-banner">
              {isAr
                ? "مفتاح GEMINI_API_KEY غير مضبوط في Secrets على Supabase حالياً."
                : "GEMINI_API_KEY is not configured in Supabase Edge Function Secrets yet."}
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
                  <div>{m.content}</div>
                  {m.role === "assistant" && (
                    <button
                      type="button"
                      onClick={() => void speakMessageText(m.content)}
                      aria-label={isAr ? "استماع لرد Dr.Solly" : "Play Dr.Solly reply"}
                      title={isAr ? "تشغيل الصوت" : "Play voice"}
                      style={{
                        marginTop: 6,
                        padding: "2px 8px",
                        borderRadius: 999,
                        border: "1px solid rgba(37,99,235,0.28)",
                        background: "rgba(37,99,235,0.08)",
                        color: "inherit",
                        fontSize: 10.5,
                        fontWeight: 700,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        cursor: "pointer",
                      }}
                    >
                      <Volume2 size={11} />
                      <span>{isAr ? "استماع" : "Listen"}</span>
                    </button>
                  )}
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
                    <strong>
                      {isAr ? m.pendingConfirmation.titleAr : m.pendingConfirmation.titleEn}
                    </strong>
                    <span>
                      {isAr
                        ? m.pendingConfirmation.descriptionAr
                        : m.pendingConfirmation.descriptionEn}
                    </span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        onClick={() =>
                          void handleConfirm(m.pendingConfirmation!.token, "confirm", m.id)
                        }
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
                        onClick={() =>
                          void handleConfirm(m.pendingConfirmation!.token, "cancel", m.id)
                        }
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
              placeholder={
                isAr ? "اتكلم بالمايك أو اكتب لـ Dr.Solly..." : "Speak or message Dr.Solly..."
              }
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
              {activity === "processing" ? (
                <Loader2 size={17} className="animate-spin" />
              ) : (
                <Send size={17} />
              )}
            </button>
          </form>
        </aside>
      )}
    </div>
  );
}
