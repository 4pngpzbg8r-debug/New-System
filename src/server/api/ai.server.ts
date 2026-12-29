import { z } from "zod";
import { json, readJson, requireUser } from "@/server/http.server";
import {
  DR_SOLLY_NAME,
  executeAiTool,
  getUserAiHistory,
  getUserAiPreferences,
  getVoiceProfiles,
  runPlayPauseAiChat,
  saveUserAiPreferences,
  synthesizeEgyptianSpeech,
  transcribeEgyptianAudio,
  verifyConfirmationToken,
} from "@/server/domain/playpauseAi.server";
import type { ApiRoute } from "./router.server";

const chatSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  speak: z.boolean().optional().default(true),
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
});

const prefsSchema = z.object({
  autoSpeak: z.boolean().default(true),
});

export const routes: ApiRoute[] = [
  {
    method: "GET",
    pattern: "/api/ai/preferences",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      const prefs = await getUserAiPreferences(actor.id);
      return json({
        assistantName: DR_SOLLY_NAME,
        voiceProfile: "male",
        autoSpeak: prefs.autoSpeak,
        voices: getVoiceProfiles(),
        configured: Boolean(process.env["GEMINI_API_KEY"]?.trim()),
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
      await saveUserAiPreferences(actor.id, { voiceProfile: "male", autoSpeak: parsed.data.autoSpeak });
      return json({ saved: true, assistantName: DR_SOLLY_NAME, voiceProfile: "male", autoSpeak: parsed.data.autoSpeak });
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
      try {
        const result = await runPlayPauseAiChat({
          actor,
          message: parsed.data.message,
          voiceProfile: "male",
          speak: parsed.data.speak && savedPrefs.autoSpeak !== false,
          history: parsed.data.history,
        });
        return json({ ...result, assistantName: DR_SOLLY_NAME });
      } catch (err: any) {
        const status = Number(err?.status) === 503 ? 503 : 502;
        return json(
          {
            error: err?.code || "ai_unavailable",
            message:
              err instanceof Error
                ? err.message
                : "Dr.Solly غير متاح مؤقتاً، بس كل وظائف النظام شغالة عادي.",
          },
          status,
        );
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
          { error: "confirmation_expired", message: "صلاحية طلب التأكيد انتهت، أعد إرسال الأمر." },
          409,
        );
      }
      if (parsed.data.decision === "cancel") {
        return json({
          status: "cancelled",
          reply: "تمام يا باشا، لغينا العملية ومفيش أي حاجة اتغيرت.",
        });
      }
      const execOut = await executeAiTool(actor, verified.toolName, verified.args, true);
      return json({
        status: execOut.result.status,
        result: execOut.result,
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
        return json(
          {
            error: "transcription_failed",
            message: err instanceof Error ? err.message : "تعذر تحويل الصوت لنص.",
          },
          502,
        );
      }
    },
  },
  {
    method: "POST",
    pattern: "/api/ai/tts",
    handler: async ({ request }) => {
      await requireUser(request);
      const raw = await readJson(request);
      const parsed = ttsSchema.safeParse(raw);
      if (!parsed.success) return json({ error: "invalid_tts_payload" }, 400);
      try {
        const audio = await synthesizeEgyptianSpeech(parsed.data.text, "male");
        return json({
          assistantName: DR_SOLLY_NAME,
          audioBase64: audio.data,
          audioMimeType: audio.mimeType,
          voiceProfile: "male",
        });
      } catch (err) {
        return json(
          {
            error: "tts_failed",
            message: err instanceof Error ? err.message : "تعذر توليد صوت Dr.Solly.",
          },
          502,
        );
      }
    },
  },
];
