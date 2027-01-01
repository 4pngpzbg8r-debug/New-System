/**
 * Daktara (دكترة) Floating Voice Assistant Widget
 *
 * Uses the unified PLAYPAUSE OS backend (`/api/public/ai/*`) for live database
 * tools, action confirmations, UI navigation/print dispatch, and natural Cairo
 * Egyptian Gemini speech synthesis (both male `Puck` and female `Kore` profiles),
 * with automatic Supabase Edge Function (`dr-solly`) fallback.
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
  Square,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from "lucide-react";
import {
  callSameOriginAiEndpoint,
  dedupeRequest,
  ensureSupabasePrimaryClient,
  invokeDrSolly,
  type AiClientActionPayload,
  type EdgeFunctionPayload,
} from "../backendAdapter.js";
import { brandAssets } from "../assets.js";
import type { Language } from "../i18n.js";

type AiVisualState = "idle" | "listening" | "processing" | "speaking" | "muted" | "error";
export type VoiceProfile = "male" | "female";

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

interface DaktoraContext {
  userName?: string;
  userRole?: string;
  currentPage?: string;
}

const AUTO_SPEAK_STORAGE_KEY = "pp_daktara_auto_speak";
const LEGACY_AUTO_SPEAK_KEYS = ["pp_daktora_auto_speak", "pp_dr_solly_auto_speak"];
const VOICE_PROFILE_STORAGE_KEY = "pp_daktara_voice_profile";
const LEGACY_VOICE_PROFILE_KEY = "pp_daktora_voice_profile";

function readAutoSpeakPref(): boolean {
  try {
    if (typeof window === "undefined") return true;
    const raw =
      window.localStorage.getItem(AUTO_SPEAK_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_AUTO_SPEAK_KEYS[0]!) ??
      window.localStorage.getItem(LEGACY_AUTO_SPEAK_KEYS[1]!);
    if (raw === "false") return false;
  } catch {
    // Ignore storage access errors
  }
  return true;
}

function writeAutoSpeakPref(value: boolean): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(AUTO_SPEAK_STORAGE_KEY, String(value));
    }
  } catch {
    // Ignore storage access errors
  }
}

function readVoiceProfilePref(): VoiceProfile {
  try {
    if (typeof window === "undefined") return "male";
    const raw =
      window.localStorage.getItem(VOICE_PROFILE_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_VOICE_PROFILE_KEY);
    if (raw === "female") return "female";
  } catch {
    // Ignore storage access errors
  }
  return "male";
}

function writeVoiceProfilePref(value: VoiceProfile): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(VOICE_PROFILE_STORAGE_KEY, value);
    }
  } catch {
    // Ignore storage access errors
  }
}

function cleanTextForSpeech(text: string): string {
  return text
    .replace(/[*_`#]+/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function pickArabicVoice(
  voices: SpeechSynthesisVoice[],
  profile: VoiceProfile,
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  const femaleHint = /salma|hoda|laila|sara|amira|mona|zainab|noura|rana|female|woman/i;
  const maleHint = /shakir|tariq|omar|hamed|maged|salman|naayf|rami|bassel|male|man/i;
  const targetHint = profile === "female" ? femaleHint : maleHint;

  const egNaturalTarget = voices.find(
    (v) =>
      v.lang.toLowerCase().startsWith("ar-eg") &&
      /natural|neural|online|google/i.test(v.name) &&
      targetHint.test(v.name),
  );
  if (egNaturalTarget) return egNaturalTarget;

  const egNatural = voices.find(
    (v) => v.lang.toLowerCase().startsWith("ar-eg") && /natural|neural|online|google/i.test(v.name),
  );
  if (egNatural) return egNatural;

  const egVoice = voices.find((v) => v.lang.toLowerCase().startsWith("ar-eg"));
  if (egVoice) return egVoice;

  const arGendered = voices.find(
    (v) => v.lang.toLowerCase().startsWith("ar") && targetHint.test(v.name),
  );
  if (arGendered) return arGendered;

  const anyArabic = voices.find((v) => v.lang.toLowerCase().startsWith("ar"));
  return anyArabic ?? null;
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || "audio/wav" });
  return URL.createObjectURL(blob);
}

export function PlayPauseAiWidget({
  lang,
  context,
  onActionExecuted,
  onClientActions,
}: {
  lang: Language;
  context?: DaktoraContext;
  onActionExecuted?: () => void;
  onClientActions?: (actions: AiClientActionPayload[]) => void;
}) {
  const isAr = lang === "ar";
  const hasAuthenticatedOs = Boolean(context?.userRole);
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState<"idle" | "listening" | "processing" | "speaking">("idle");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [voiceProfile, setVoiceProfile] = useState<VoiceProfile>("male");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyPreview, setBusyPreview] = useState(false);
  const [confirmBusyId, setConfirmBusyId] = useState<string | null>(null);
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
  const voiceProfileRef = useRef<VoiceProfile>("male");
  const statusCheckedRef = useRef(false);
  messagesRef.current = messages;
  autoSpeakRef.current = autoSpeak;
  voiceProfileRef.current = voiceProfile;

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
    setVoiceProfile(readVoiceProfilePref());
  }, []);

  useEffect(() => {
    if (!open || statusCheckedRef.current) return;
    let cancelled = false;
    void (async () => {
      try {
        if (hasAuthenticatedOs) {
          const res = await fetch("/api/public/ai/preferences", { credentials: "include" }).catch(
            () => null,
          );
          if (res?.ok) {
            const prefs = (await res.json().catch(() => null)) as {
              configured?: boolean;
              voiceProfile?: string;
              autoSpeak?: boolean;
            } | null;
            if (!cancelled && prefs) {
              if (prefs.voiceProfile === "female" || prefs.voiceProfile === "male") {
                setVoiceProfile(prefs.voiceProfile);
                writeVoiceProfilePref(prefs.voiceProfile);
              }
              if (typeof prefs.autoSpeak === "boolean") {
                setAutoSpeak(prefs.autoSpeak);
                writeAutoSpeakPref(prefs.autoSpeak);
              }
              if (prefs.configured) {
                statusCheckedRef.current = true;
                setMissingKey(false);
                return;
              }
            }
          }
        }
        if (!ensureSupabasePrimaryClient()) return;
        const result = await dedupeRequest("daktara:status", () =>
          invokeDrSolly<EdgeFunctionPayload>({
            body: { action: "status" },
            fallbackErrorMessage: "",
            allowSecondaryFallback: false,
          }),
        );
        if (cancelled) return;
        if (result.isMissingKey) {
          setMissingKey(true);
        } else if (result.ok && result.data?.configured === true) {
          statusCheckedRef.current = true;
          setMissingKey(false);
        } else {
          setMissingKey(false);
        }
      } catch {
        if (!cancelled) setMissingKey(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, hasAuthenticatedOs]);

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

  const persistPrefs = async (next: { voiceProfile: VoiceProfile; autoSpeak: boolean }) => {
    if (!hasAuthenticatedOs) return;
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      try {
        const { getAccessToken } = await import("../authBridge.js");
        const token = await getAccessToken();
        if (token) headers["Authorization"] = `Bearer ${token}`;
      } catch {
        // ignore
      }
      await fetch("/api/public/ai/preferences", {
        method: "PUT",
        headers,
        credentials: "include",
        body: JSON.stringify(next),
      }).catch(() => {});
    } catch {
      // non-fatal preference sync error
    }
  };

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

  const speakWithBrowser = (textToSpeak: string, profile: VoiceProfile): boolean => {
    const clean = cleanTextForSpeech(textToSpeak);
    if (!clean) return false;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setActivity("idle");
      return false;
    }
    stopAudio();
    try {
      const synthesis = window.speechSynthesis;
      const utterance = new SpeechSynthesisUtterance(clean);
      const voices = synthesis.getVoices();
      const hasArabic = /[\u0600-\u06FF]/.test(clean);
      if (hasArabic) {
        const arabicVoice = pickArabicVoice(voices, profile);
        utterance.lang = arabicVoice?.lang || "ar-EG";
        if (arabicVoice) utterance.voice = arabicVoice;
      } else {
        utterance.lang = "en-US";
      }
      utterance.rate = 1.18;
      utterance.pitch = profile === "female" ? 1.1 : 1.04;
      utterance.onstart = () => setActivity("speaking");
      utterance.onend = () => setActivity((prev) => (prev === "speaking" ? "idle" : prev));
      utterance.onerror = () => setActivity((prev) => (prev === "speaking" ? "idle" : prev));
      setActivity("speaking");
      synthesis.speak(utterance);
      return true;
    } catch {
      setActivity("idle");
      return false;
    }
  };

  const playServerAudio = async (base64: string, mimeType = "audio/wav"): Promise<boolean> => {
    if (typeof Audio === "undefined" || !base64) return false;
    stopAudio();
    try {
      const url = base64ToBlobUrl(base64, mimeType);
      audioObjectUrlRef.current = url;
      const audio = new Audio(url);
      audio.playbackRate = 1.08;
      audioRef.current = audio;
      audio.onended = () => {
        if (audioObjectUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioObjectUrlRef.current = null;
        }
        if (audioRef.current === audio) audioRef.current = null;
        setActivity((prev) => (prev === "speaking" ? "idle" : prev));
      };
      audio.onerror = () => {
        if (audioObjectUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioObjectUrlRef.current = null;
        }
        if (audioRef.current === audio) audioRef.current = null;
        setActivity((prev) => (prev === "speaking" ? "idle" : prev));
      };
      setActivity("speaking");
      await audio.play();
      return true;
    } catch {
      stopAudio();
      return false;
    }
  };

  const playReplyVoice = async (
    textToSpeak: string,
    serverAudio?: { audioBase64?: string | null; audioMimeType?: string | null },
    overrideProfile?: VoiceProfile,
  ) => {
    const activeProfile = overrideProfile ?? voiceProfileRef.current;
    if (serverAudio?.audioBase64) {
      const played = await playServerAudio(
        serverAudio.audioBase64,
        serverAudio.audioMimeType || "audio/wav",
      );
      if (played) return;
    }
    const clean = cleanTextForSpeech(textToSpeak);
    if (!clean) {
      setActivity("idle");
      return;
    }
    if (hasAuthenticatedOs) {
      const ttsRes = await callSameOriginAiEndpoint<EdgeFunctionPayload>("/api/public/ai/tts", {
        text: clean.slice(0, 1200),
        voiceProfile: activeProfile,
      });
      if (ttsRes.ok && ttsRes.data?.audioBase64) {
        const played = await playServerAudio(
          ttsRes.data.audioBase64,
          ttsRes.data.audioMimeType || "audio/wav",
        );
        if (played) return;
      }
    }
    const edgeTts = await invokeDrSolly<EdgeFunctionPayload>({
      body: { action: "tts", text: clean.slice(0, 1200), voiceProfile: activeProfile },
      fallbackErrorMessage: "",
      allowSecondaryFallback: false,
    }).catch(() => null);
    if (edgeTts?.ok && edgeTts.data?.audioBase64) {
      const played = await playServerAudio(
        edgeTts.data.audioBase64,
        edgeTts.data.audioMimeType || "audio/wav",
      );
      if (played) return;
    }
    speakWithBrowser(clean, activeProfile);
  };

  const speakMessageText = async (textToSpeak: string) => {
    if (!textToSpeak.trim()) return;
    setErrorMsg(null);
    setActivity("processing");
    await playReplyVoice(textToSpeak);
  };

  const toggleAutoSpeak = () => {
    const nextSpeak = !autoSpeak;
    if (!nextSpeak) stopAudio();
    setAutoSpeak(nextSpeak);
    writeAutoSpeakPref(nextSpeak);
    void persistPrefs({ voiceProfile: voiceProfileRef.current, autoSpeak: nextSpeak });
  };

  const selectVoiceProfile = (nextProfile: VoiceProfile) => {
    if (nextProfile === voiceProfile) return;
    stopAudio();
    setVoiceProfile(nextProfile);
    voiceProfileRef.current = nextProfile;
    writeVoiceProfilePref(nextProfile);
    void persistPrefs({ voiceProfile: nextProfile, autoSpeak: autoSpeakRef.current });
  };

  const previewDaktoraVoice = async () => {
    setBusyPreview(true);
    setErrorMsg(null);
    try {
      const sample =
        voiceProfile === "female"
          ? isAr
            ? "أهلاً بيك يا ريس! أنا دكترة، مساعدتك الذكية في بلاي بوز. قولّي محتاج إيه في الكافيه أو الكيدز أريا وأنا هظبطلك الدنيا حالاً!"
            : "Hey there boss! I'm Daktara, your smart voice ops partner in PLAYPAUSE. Tell me what you need and I'm right on it!"
          : isAr
            ? "أهلاً بيك يا ريس! أنا دكترة، مساعدك الذكي في بلاي بوز. قولّي محتاج إيه في الكافيه أو الكيدز أريا وأنا هظبطلك الدنيا حالاً!"
            : "Hey there boss! I'm Daktara, your smart voice ops partner in PLAYPAUSE. Tell me what you need and I'm right on it!";
      await playReplyVoice(sample, undefined, voiceProfile);
    } finally {
      setBusyPreview(false);
    }
  };

  const dispatchToolsAndActions = (data: EdgeFunctionPayload) => {
    if (Array.isArray(data.clientActions) && data.clientActions.length > 0) {
      onClientActions?.(data.clientActions);
    }
    if (
      Array.isArray(data.toolResults) &&
      data.toolResults.some((tr) => tr.status === "success")
    ) {
      onActionExecuted?.();
    }
  };

  const sendMessage = async (textToSend?: string, options?: { fromVoice?: boolean }) => {
    const clean = (textToSend ?? input).trim();
    if (!clean) return;
    if (processingRef.current && !options?.fromVoice) return;

    stopAudio();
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
    const activeProfile = voiceProfileRef.current;
    const contextPayload = {
      lang,
      assistantName: "Daktara",
      assistantNameAr: "دكترة",
      voiceProfile: activeProfile,
      ...(context?.userName ? { userName: context.userName } : {}),
      ...(context?.userRole ? { userRole: context.userRole } : {}),
      ...(context?.currentPage ? { currentPage: context.currentPage } : {}),
    };

    try {
      let data: EdgeFunctionPayload | null = null;
      let errMessage: string | null = null;
      let keyMissing = false;

      if (hasAuthenticatedOs) {
        const sameOriginRes = await callSameOriginAiEndpoint<EdgeFunctionPayload>(
          "/api/public/ai/chat",
          {
            message: clean,
            speak: shouldSpeak,
            voiceProfile: activeProfile,
            currentPage: context?.currentPage,
            history: priorHistory,
          },
        );
        if (sameOriginRes.ok && sameOriginRes.data?.reply) {
          data = sameOriginRes.data;
        } else if (
          sameOriginRes.status &&
          sameOriginRes.status < 500 &&
          sameOriginRes.status !== 404 &&
          sameOriginRes.errorMessage
        ) {
          errMessage = sameOriginRes.errorMessage;
        } else {
          keyMissing = Boolean(sameOriginRes.isMissingKey);
          errMessage = sameOriginRes.errorMessage || null;
        }
      }

      if (!data && !errMessage) {
        const edgeRes = await invokeDrSolly<EdgeFunctionPayload>({
          body: {
            prompt: clean,
            history: priorHistory,
            context: contextPayload,
            speak: shouldSpeak,
            voiceProfile: activeProfile,
          },
          fallbackPath: "/api/public/ai/chat",
          fallbackPayload: {
            message: clean,
            speak: shouldSpeak,
            voiceProfile: activeProfile,
            currentPage: context?.currentPage,
            history: priorHistory,
          },
          fallbackErrorMessage: isAr
            ? "دكترة غير متاح لحظياً، بس كل شاشات النظام شغالة تمام. جرّب كمان ثانية."
            : "Daktara is temporarily unavailable, while all workspace features continue normally.",
          allowSecondaryFallback: true,
        });
        if (edgeRes.ok && edgeRes.data) {
          data = edgeRes.data;
        } else {
          keyMissing = edgeRes.isMissingKey;
          errMessage =
            edgeRes.errorMessage ||
            (isAr ? "تعذر الاتصال بـ دكترة حالياً." : "Could not reach Daktara right now.");
        }
      }

      if (!data) {
        setMissingKey(keyMissing);
        setActivity("idle");
        setErrorMsg(
          errMessage ||
            (isAr ? "تعذر الاتصال بـ دكترة حالياً." : "Could not reach Daktara right now."),
        );
        return;
      }

      const replyText = typeof data.reply === "string" ? data.reply.trim() : "";
      if (!replyText) {
        setActivity("idle");
        setErrorMsg(
          (typeof data.message === "string" && data.message.trim()) ||
            (isAr
              ? "لم يصل رد واضح من دكترة، حاول مرة أخرى."
              : "No clear reply received from Daktara. Please try again."),
        );
        return;
      }

      setMissingKey(false);
      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: replyText,
        toolResults: Array.isArray(data.toolResults) ? data.toolResults : undefined,
        pendingConfirmation: data.pendingConfirmation ?? null,
        status: data.status || "ok",
      };
      setMessages((prev) => [...prev, assistantMsg]);

      dispatchToolsAndActions(data);

      if (shouldSpeak) {
        await playReplyVoice(
          replyText,
          {
            audioBase64: data.audioBase64,
            audioMimeType: data.audioMimeType,
          },
          activeProfile,
        );
      } else {
        setActivity("idle");
      }
    } catch {
      setActivity("idle");
      setErrorMsg(isAr ? "تعذر الاتصال بـ دكترة حالياً." : "Could not reach Daktara right now.");
    } finally {
      processingRef.current = false;
    }
  };

  const handleConfirm = async (token: string, decision: "confirm" | "cancel", msgId: string) => {
    setConfirmBusyId(msgId);
    setErrorMsg(null);
    try {
      const res = await callSameOriginAiEndpoint<EdgeFunctionPayload>("/api/public/ai/confirm", {
        token,
        decision,
      });
      const replyText =
        res.ok && res.data?.reply
          ? res.data.reply
          : decision === "cancel"
            ? isAr
              ? "مية مية، لغينا العملية ومفيش أي حاجة اتغيرت."
              : "Got it, cancelled with no changes."
            : res.errorMessage ||
              (isAr
                ? "تعذر تأكيد العملية من الخادم، حاول من شاشة النظام."
                : "Could not complete confirmation; please apply from the workspace screen.");

      setMessages((prev) =>
        prev
          .map((m) => (m.id === msgId ? { ...m, pendingConfirmation: null } : m))
          .concat({
            id: `c-${Date.now()}`,
            role: "assistant",
            content: replyText,
            status: res.ok ? res.data?.status || decision : "failed",
          }),
      );

      if (res.ok && decision === "confirm") {
        if (Array.isArray(res.data?.clientActions) && res.data.clientActions.length > 0) {
          onClientActions?.(res.data.clientActions);
        }
        onActionExecuted?.();
      }
      if (autoSpeakRef.current) {
        await playReplyVoice(replyText);
      }
    } finally {
      setConfirmBusyId(null);
    }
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

          let transcript = "";
          let transcribeErr: string | null = null;
          let keyMissing = false;

          if (hasAuthenticatedOs) {
            const localRes = await callSameOriginAiEndpoint<EdgeFunctionPayload>(
              "/api/public/ai/transcribe",
              { audioBase64: base64, mimeType: resolvedMime },
            );
            if (localRes.ok && typeof localRes.data?.transcript === "string") {
              transcript = localRes.data.transcript.trim();
            } else if (localRes.errorMessage && localRes.status && localRes.status < 500) {
              transcribeErr = localRes.errorMessage;
            }
          }

          if (!transcript && !transcribeErr) {
            const result = await invokeDrSolly<EdgeFunctionPayload>({
              body: {
                action: "transcribe",
                audioBase64: base64,
                mimeType: resolvedMime,
              },
              fallbackPath: "/api/public/ai/transcribe",
              fallbackPayload: {
                audioBase64: base64,
                mimeType: resolvedMime,
              },
              fallbackErrorMessage: isAr ? "فشل تحويل الصوت لنص." : "Transcription failed.",
              allowSecondaryFallback: true,
            });

            if (!result.ok) {
              keyMissing = result.isMissingKey;
              transcribeErr =
                result.errorMessage || (isAr ? "فشل تحويل الصوت لنص." : "Transcription failed.");
            } else {
              transcript =
                typeof result.data?.transcript === "string" ? result.data.transcript.trim() : "";
            }
          }

          if (transcribeErr && !transcript) {
            setMissingKey(keyMissing);
            processingRef.current = false;
            setActivity("idle");
            setErrorMsg(transcribeErr);
            return;
          }

          setMissingKey(false);
          if (transcript) {
            await sendMessage(transcript, { fromVoice: true });
          } else {
            processingRef.current = false;
            setActivity("idle");
            setErrorMsg(
              isAr ? "مسمعتش صوت واضح، جرّب تاني يا ريس." : "No clear speech detected.",
            );
          }
        } catch {
          processingRef.current = false;
          setActivity("idle");
          setErrorMsg(isAr ? "فشل تحويل الصوت لنص." : "Transcription failed.");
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

  const assistantDisplayName = isAr ? "دكترة" : "Daktara";
  const stateLabel =
    visualState === "listening"
      ? isAr
        ? "دكترة سامعاك دلوقتي..."
        : "Daktara is listening..."
      : visualState === "processing"
        ? isAr
          ? "ثانية واحدة، براجعلك الأرقام..."
          : "Checking live numbers..."
        : visualState === "speaking"
          ? isAr
            ? "دكترة بتتكلم معاك..."
            : "Daktara is speaking..."
          : visualState === "muted"
            ? isAr
              ? "الصوت مكتوم · دكترة"
              : "Muted · Daktara"
            : visualState === "error"
              ? isAr
                ? "تنبيه · اضغط لإعادة المحاولة"
                : "Notice · tap to retry"
              : isAr
                ? "مساعدك المصري الذكي · PLAYPAUSE"
                : "Your Egyptian Voice Ops Partner";

  return (
    <div className="pp-drsolly-dock-slot">
      {/* Official Daktara (دكترة) Floating Dock Button */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`pp-drsolly-fab is-${visualState}${open ? " is-open" : ""}`}
        aria-label={isAr ? "فتح مساعد دكترة الصوتي" : "Open Daktara Voice Assistant"}
        title={`${assistantDisplayName} — ${stateLabel}`}
        aria-expanded={open}
      >
        <span className="pp-drsolly-state-ring" aria-hidden="true" />
        <img
          src={brandAssets.drSollyAvatar}
          alt={assistantDisplayName}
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

      {/* Glassmorphic DAKTORA Voice Workspace Drawer */}
      {open && (
        <aside
          className="pp-drsolly-drawer"
          dir={isAr ? "rtl" : "ltr"}
          aria-label={assistantDisplayName}
        >
          {/* Header */}
          <header className="pp-drsolly-header">
            <img
              src={brandAssets.drSollyAvatar}
              alt={assistantDisplayName}
              className="pp-drsolly-header-avatar"
              draggable={false}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: "0.02em" }}>
                {isAr ? "دكترة · Daktara" : "Daktara · دكترة"}
              </div>
              <div style={{ fontSize: 11, opacity: 0.9 }}>{stateLabel}</div>
            </div>
            {activity === "speaking" && (
              <button
                type="button"
                onClick={stopAudio}
                aria-label={isAr ? "إيقاف الصوت" : "Stop speaking"}
                title={isAr ? "إيقاف الصوت" : "Stop speaking"}
                className="pp-drsolly-icon-btn"
                style={{ background: "rgba(220,38,38,0.85)" }}
              >
                <Square size={12} fill="currentColor" />
              </button>
            )}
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

          {/* Voice Profile Switcher (Male/Female) + Preview */}
          <div className="pp-drsolly-voice-bar" style={{ flexWrap: "wrap" }}>
            <div
              role="group"
              aria-label={isAr ? "اختيار صوت دكترة" : "Select Daktara voice profile"}
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <button
                type="button"
                onClick={() => selectVoiceProfile("male")}
                className="pp-drsolly-preview-btn"
                style={
                  voiceProfile === "male"
                    ? {
                        background: "rgba(37,99,235,0.16)",
                        borderColor: "#2563eb",
                        color: "#2563eb",
                      }
                    : undefined
                }
              >
                <span>{isAr ? "صوت رجالي" : "Male"}</span>
              </button>
              <button
                type="button"
                onClick={() => selectVoiceProfile("female")}
                className="pp-drsolly-preview-btn"
                style={
                  voiceProfile === "female"
                    ? {
                        background: "rgba(219,39,119,0.14)",
                        borderColor: "#db2777",
                        color: "#db2777",
                      }
                    : undefined
                }
              >
                <span>{isAr ? "صوت نسائي" : "Female"}</span>
              </button>
            </div>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              {activity === "speaking" ? (
                <button
                  type="button"
                  onClick={stopAudio}
                  className="pp-drsolly-preview-btn"
                  style={{ borderColor: "#dc2626", color: "#dc2626" }}
                >
                  <Square size={10} fill="currentColor" />
                  <span>{isAr ? "إيقاف" : "Stop"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyPreview}
                  onClick={() => void previewDaktoraVoice()}
                  className="pp-drsolly-preview-btn"
                >
                  {busyPreview ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Play size={12} />
                  )}
                  <span>{isAr ? "جرّب الصوت" : "Preview"}</span>
                </button>
              )}
            </div>
          </div>

          {missingKey && (
            <div className="pp-drsolly-warn-banner">
              {isAr
                ? "مفتاح GEMINI_API_KEY غير مضبوط حالياً في إعدادات الخادم."
                : "GEMINI_API_KEY is not configured in server secrets yet."}
            </div>
          )}

          {/* Conversation */}
          <div className="pp-drsolly-messages">
            {messages.length === 0 && (
              <div className="pp-drsolly-welcome">
                <strong style={{ display: "block", marginBottom: 4 }}>
                  {isAr ? "أهلاً يا ريس! أنا دكترة" : "Hey there boss! I'm Daktara"}
                </strong>
                {isAr
                  ? "اتكلم بالمايك أو اكتبلي بالمصري عادي: مبيعات النهاردة، قطع تذكرة كيدز، طلب كافيه جديد، ترابيزات الكافيه، الوردية الحالية، طباعة فاتورة، أو افتح أي شاشة."
                  : "Speak or type naturally in Egyptian Arabic or English: today's sales, issue a kids ticket, create a café order, table status, print receipt, or navigate."}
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
                      aria-label={isAr ? "استماع لرد دكترة" : "Play Daktara reply"}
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
                        disabled={confirmBusyId === m.id}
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
                          cursor: confirmBusyId === m.id ? "wait" : "pointer",
                        }}
                      >
                        {isAr ? "تأكيد التنفيذ" : "Confirm"}
                      </button>
                      <button
                        type="button"
                        disabled={confirmBusyId === m.id}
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
                          cursor: confirmBusyId === m.id ? "wait" : "pointer",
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
              aria-label={activity === "listening" ? "Stop recording" : "Talk to Daktara"}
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
                isAr ? "اتكلم بالمايك أو اكتب لـ دكترة..." : "Speak or message Daktara..."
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
