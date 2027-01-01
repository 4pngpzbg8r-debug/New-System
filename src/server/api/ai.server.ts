import { z } from "zod";
import { json, readJson, requireUser } from "@/server/http.server";
import {
  DAKTARA_NAME,
  DAKTARA_NAME_AR,
  executeAiTool,
  formatAiProviderError,
  getUserAiHistory,
  getUserAiPreferences,
  getVoiceProfiles,
  isGeminiConfigured,
  resolveVoiceProfile,
  runPlayPauseAiChat,
  saveUserAiPreferences,
  synthesizeEgyptianSpeech,
  transcribeEgyptianAudio,
  verifyConfirmationToken,
} from "@/server/domain/playpauseAi.server";
import type { ApiRoute } from "./router.server";

const voiceProfileEnum = z.enum(["male", "female"]);

const chatSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  speak: z.boolean().optional().default(true),
  voiceProfile: voiceProfileEnum.optional(),
  currentPage: z.string().trim().max(40).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(2000),
      }),
    )
    .max(12)
    .optional(),
});

const confirmSchema = z.object({
  token: z.string().min(10).max(4096),
  decision: z.enum(["confirm", "cancel"]),
});

const transcribeSchema = z.object({
  audioBase64: z.string().min(20).max(12_000_000),
  mimeType: z.string().min(3).max(80).default("audio/webm"),
});

const ttsSchema = z.object({
  text: z.string().trim().min(1).max(1200),
  voiceProfile: voiceProfileEnum.optional(),
});

const prefsSchema = z.object({
  voiceProfile: voiceProfileEnum.optional(),
  autoSpeak: z.boolean().optional(),
});

export const routes: ApiRoute[] = [
  {
    method: "GET",
    pattern: "/api/ai/preferences",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      const prefs = await getUserAiPreferences(actor.id);
      return json({
        assistantName: DAKTARA_NAME,
        assistantNameAr: DAKTARA_NAME_AR,
        voiceProfile: prefs.voiceProfile,
        autoSpeak: prefs.autoSpeak,
        voices: getVoiceProfiles(),
        configured: isGeminiConfigured(),
      });
    },
  },
  {
    method: "PUT",
    pattern: "/api/ai/preferences",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      const raw = await readJson(request);
      const parsed = prefsSchema.safeParse(raw);
      if (!parsed.success) return json({ error: "invalid_preferences" }, 400);
      const current = await getUserAiPreferences(actor.id);
      const nextVoiceProfile = resolveVoiceProfile(parsed.data.voiceProfile ?? current.voiceProfile);
      const nextAutoSpeak =
        typeof parsed.data.autoSpeak === "boolean" ? parsed.data.autoSpeak : current.autoSpeak;
      await saveUserAiPreferences(actor.id, {
        voiceProfile: nextVoiceProfile,
        autoSpeak: nextAutoSpeak,
      });
      return json({
        saved: true,
        assistantName: DAKTARA_NAME,
        assistantNameAr: DAKTARA_NAME_AR,
        voiceProfile: nextVoiceProfile,
        autoSpeak: nextAutoSpeak,
      });
    },
  },
  {
    method: "GET",
    pattern: "/api/ai/history",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      const messages = await getUserAiHistory(actor.id, 30);
      return json({ messages });
    },
  },
  {
    method: "POST",
    pattern: "/api/ai/chat",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      const raw = await readJson(request);
      const parsed = chatSchema.safeParse(raw);
      if (!parsed.success) {
        return json({ error: "invalid_ai_message", details: parsed.error.issues.map((i) => i.message) }, 400);
      }
      const savedPrefs = await getUserAiPreferences(actor.id);
      const voiceProfile = resolveVoiceProfile(parsed.data.voiceProfile ?? savedPrefs.voiceProfile);
      try {
        const result = await runPlayPauseAiChat({
          actor,
          message: parsed.data.message,
          voiceProfile,
          speak: parsed.data.speak && savedPrefs.autoSpeak !== false,
          currentPage: parsed.data.currentPage,
          history: parsed.data.history,
        });
        return json({
          ...result,
          assistantName: DAKTARA_NAME,
          assistantNameAr: DAKTARA_NAME_AR,
        });
      } catch (err) {
        const formatted = formatAiProviderError(
          err,
          "دكترة غير متاح لحظياً، بس كل وظائف النظام شغالة عادي.",
        );
        return json({ error: formatted.code, message: formatted.message }, formatted.status);
      }
    },
  },
  {
    method: "POST",
    pattern: "/api/ai/confirm",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      const raw = await readJson(request);
      const parsed = confirmSchema.safeParse(raw);
      if (!parsed.success) return json({ error: "invalid_confirmation" }, 400);
      const verified = verifyConfirmationToken(parsed.data.token, actor.id);
      if (!verified) {
        return json(
          { error: "confirmation_expired", message: "صلاحية طلب التأكيد انتهت، ابعت الأمر من تاني يا ريس." },
          409,
        );
      }
      if (parsed.data.decision === "cancel") {
        return json({
          status: "cancelled",
          reply: "مية مية، لغينا العملية ومفيش أي حاجة اتغيرت.",
        });
      }
      const execOut = await executeAiTool(actor, verified.toolName, verified.args, true);
      return json({
        status: execOut.result.status,
        result: execOut.result,
        clientActions: execOut.clientAction ? [execOut.clientAction] : [],
        reply: execOut.result.summary,
      });
    },
  },
  {
    method: "POST",
    pattern: "/api/ai/transcribe",
    handler: async ({ request }) => {
      await requireUser(request);
      const raw = await readJson(request);
      const parsed = transcribeSchema.safeParse(raw);
      if (!parsed.success) return json({ error: "invalid_audio_payload" }, 400);
      try {
        const transcript = await transcribeEgyptianAudio(
          parsed.data.audioBase64,
          parsed.data.mimeType,
        );
        return json({ transcript });
      } catch (err) {
        const formatted = formatAiProviderError(err, "تعذر تحويل الصوت لنص حالياً.");
        return json({ error: formatted.code, message: formatted.message }, formatted.status);
      }
    },
  },
  {
    method: "POST",
    pattern: "/api/ai/tts",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      const raw = await readJson(request);
      const parsed = ttsSchema.safeParse(raw);
      if (!parsed.success) return json({ error: "invalid_tts_payload" }, 400);
      const savedPrefs = await getUserAiPreferences(actor.id);
      const voiceProfile = resolveVoiceProfile(parsed.data.voiceProfile ?? savedPrefs.voiceProfile);
      try {
        const audio = await synthesizeEgyptianSpeech(parsed.data.text, voiceProfile);
        return json({
          assistantName: DAKTARA_NAME,
          assistantNameAr: DAKTARA_NAME_AR,
          audioBase64: audio.data,
          audioMimeType: audio.mimeType,
          voiceProfile,
        });
      } catch (err) {
        const formatted = formatAiProviderError(err, "تعذر توليد صوت دكترة حالياً.");
        return json({ error: formatted.code, message: formatted.message }, formatted.status);
      }
    },
  },
];
