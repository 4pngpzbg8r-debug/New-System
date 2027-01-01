/**
 * Daktara (دكترة) — Supabase Edge Function (`dr-solly`)
 *
 * Slug remains `dr-solly` so live Supabase deployments stay compatible.
 * Setup & Deployment:
 * 1. Add `GEMINI_API_KEY` in:
 *    Supabase Dashboard -> Edge Functions -> Secrets
 * 2. Deploy the function:
 *    npx supabase functions deploy dr-solly --no-verify-jwt
 */

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const GEMINI_TTS_MODELS = ["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"];

const PLACEHOLDER_KEYS = new Set([
  "GEMINI_API_KEY",
  "MY_GEMINI_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "REPLACE_ME",
]);

const MAX_PROMPT_LENGTH = 4000;
const MAX_HISTORY_ITEMS = 12;
const MAX_HISTORY_ITEM_LENGTH = 2000;
const MAX_AUDIO_BASE64_LENGTH = 12_000_000;
const MAX_CONTEXT_JSON_LENGTH = 12000;

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function getConfiguredGeminiKey(): string | null {
  const raw = Deno.env.get("GEMINI_API_KEY")?.trim() || "";
  if (!raw || PLACEHOLDER_KEYS.has(raw.toUpperCase())) return null;
  return raw;
}

function missingKeyResponse(): Response {
  return jsonResponse(
    {
      error: "missing_gemini_api_key",
      missingKey: true,
      configured: false,
      message:
        "مفتاح GEMINI_API_KEY غير مضبوط في Secrets على Supabase. أضفه من Supabase Dashboard -> Edge Functions -> Secrets ثم أعد المحاولة.",
    },
    503,
  );
}

function sanitizeContext(context: unknown): string {
  if (!context) return "";
  if (typeof context === "string") {
    return context.trim().slice(0, MAX_CONTEXT_JSON_LENGTH);
  }
  if (typeof context === "object") {
    try {
      return JSON.stringify(context).slice(0, MAX_CONTEXT_JSON_LENGTH);
    } catch {
      return "";
    }
  }
  return "";
}

type VoiceProfile = "male" | "female";

function resolveVoiceProfile(raw: unknown): VoiceProfile {
  return String(raw || "").trim().toLowerCase() === "female" ? "female" : "male";
}

function buildSystemInstruction(context: unknown, voiceProfile: VoiceProfile = "male"): string {
  const cairoToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const personaLine =
    voiceProfile === "female"
      ? "إنتي دكترة (Daktara) — المساعدة الصوتية الذكية وزمايل الشغل الجدعة في نظام PLAYPAUSE OS. شخصيتك: بنت مصرية من القاهرة ذكية، دمها خفيف، متحمسة، ودودة جداً، وبتلقطها وهي طايرة."
      : "إنت دكترة (Daktara — اسم دلع مصري من دكاترة/أطباء) — المساعد الصوتي الذكي وزمايل الشغل الجدع في نظام PLAYPAUSE OS. شخصيتك: شاب مصري من القاهرة ذكي، دمه خفيف، متحمس، ودود جداً، وبيلقطها وهي طايرة.";

  const parts = [
    personaLine,
    "اتكلم دائماً بالعامية المصرية الطبيعية من القاهرة (زي: أهلاً يا ريس، من عيوني الاتنين، ثانية واحدة، مية مية، بص يا سيدي، الدنيا زي الفل). ممنوع الفصحى الرسمية أو اللهجات التانية أو الكلام البطيء الآلي.",
    "لو المستخدم كتب بالإنجليزية، رد عليه بنفس الحماس والود بالإنجليزية بشكل طبيعي ومختصر.",
    "لو البيانات الحقيقية مرفقة في السياق اللي قدامك، جاوب منها بدقة فورية. ممنوع تألف أرقام مش موجودة في السياق.",
    `التاريخ اليوم بتوقيت القاهرة (Africa/Cairo): ${cairoToday}. العملة: EGP.`,
    "خلي ردودك مختصرة، سريعة الإيقاع، وطبيعية جداً لما تتقرأ بصوت عالي.",
  ];

  const contextText = sanitizeContext(context);
  if (contextText) {
    parts.push(`بيانات وسياق الجلسة الحالية: ${contextText}`);
  }

  return parts.join("\n");
}

interface IncomingHistoryItem {
  role?: unknown;
  content?: unknown;
  text?: unknown;
}

function buildGeminiContents(
  prompt: string,
  history: unknown,
): Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> {
  const contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];

  if (Array.isArray(history)) {
    const recent = history.slice(-MAX_HISTORY_ITEMS) as IncomingHistoryItem[];
    for (const item of recent) {
      if (!item || typeof item !== "object") continue;
      const roleRaw = typeof item.role === "string" ? item.role.toLowerCase() : "";
      const role: "user" | "model" =
        roleRaw === "assistant" || roleRaw === "model" ? "model" : "user";
      const textRaw =
        typeof item.content === "string"
          ? item.content
          : typeof item.text === "string"
            ? item.text
            : "";
      const text = textRaw.trim().slice(0, MAX_HISTORY_ITEM_LENGTH);
      if (!text) continue;
      contents.push({ role, parts: [{ text }] });
    }
  }

  contents.push({ role: "user", parts: [{ text: prompt }] });
  return contents;
}

function extractGeminiText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return "";
  const first = candidates[0] as { content?: { parts?: Array<{ text?: unknown }> } };
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .join("")
    .trim();
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function wrapPcmBytesAsWav(pcm: Uint8Array, sampleRate = 24000): string {
  if (
    pcm.length >= 12 &&
    pcm[0] === 0x52 &&
    pcm[1] === 0x49 &&
    pcm[2] === 0x46 &&
    pcm[3] === 0x46
  ) {
    return bytesToBase64(pcm);
  }
  const wav = new Uint8Array(44 + pcm.length);
  const view = new DataView(wav.buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav[offset + i] = s.charCodeAt(i);
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm.length, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm.length, true);
  wav.set(pcm, 44);
  return bytesToBase64(wav);
}

async function synthesizeSpeechWav(
  apiKey: string,
  text: string,
  voiceProfile: VoiceProfile = "male",
): Promise<{ audioBase64: string; audioMimeType: string } | null> {
  const clean = text.replace(/[*_`#]+/g, "").trim().slice(0, 1200);
  if (!clean) return null;
  const voiceName = voiceProfile === "female" ? "Kore" : "Puck";
  const promptInstruction =
    voiceProfile === "female"
      ? `Read aloud enthusiastically and naturally as a friendly, lively Egyptian woman from Cairo named Daktara (دكترة) at a brisk conversational tempo (never slow or robotic): ${clean}`
      : `Read aloud enthusiastically and naturally as a friendly, lively Egyptian guy from Cairo named Daktara (دكترة) at a brisk conversational tempo (never slow or robotic): ${clean}`;
  for (const model of GEMINI_TTS_MODELS) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: promptInstruction,
                },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
          },
        }),
      });
      if (!res.ok) continue;
      const payload = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
          };
        }>;
      };
      const parts = payload?.candidates?.[0]?.content?.parts || [];
      const inline = parts.find((p) => p.inlineData?.data)?.inlineData;
      if (!inline?.data) continue;
      const rawBytes = base64ToBytes(inline.data);
      const mime = (inline.mimeType || "").toLowerCase();
      if (!mime || mime.includes("l16") || mime.includes("pcm") || mime.includes("wav")) {
        const rateMatch = /rate=(\d+)/i.exec(mime);
        const rate = rateMatch?.[1] ? Number(rateMatch[1]) : 24000;
        return {
          audioBase64: wrapPcmBytesAsWav(rawBytes, Number.isFinite(rate) && rate > 0 ? rate : 24000),
          audioMimeType: "audio/wav",
        };
      }
      return {
        audioBase64: inline.data,
        audioMimeType: inline.mimeType || "audio/wav",
      };
    } catch {
      continue;
    }
  }
  return null;
}

async function mapGeminiErrorResponse(res: Response): Promise<Response> {
  const status = res.status;
  let detail = "";
  try {
    const errJson = (await res.json()) as { error?: { message?: string; status?: string } };
    detail = errJson?.error?.message || "";
  } catch {
    // ignore non-JSON error bodies
  }

  const lower = detail.toLowerCase();
  if (
    status === 401 ||
    status === 403 ||
    lower.includes("api key not valid") ||
    lower.includes("invalid api key")
  ) {
    return jsonResponse(
      {
        error: "invalid_gemini_api_key",
        message:
          "مفتاح GEMINI_API_KEY الموجود في Supabase Secrets غير صالح أو لا يملك صلاحية الوصول إلى Gemini.",
      },
      502,
    );
  }

  if (status === 429 || lower.includes("quota") || lower.includes("rate limit")) {
    return jsonResponse(
      {
        error: "gemini_rate_limited",
        message: "دكترة عليه ضغط لحظي دلوقتي، استنى ثواني وجرّب تاني يا ريس.",
      },
      429,
    );
  }

  return jsonResponse(
    {
      error: "gemini_request_failed",
      message: detail
        ? `تعذر الحصول على رد من دكترة حالياً (${status}). يرجى المحاولة بعد قليل.`
        : "تعذر الحصول على رد من دكترة حالياً. يرجى المحاولة مرة أخرى.",
    },
    status >= 400 && status < 600 ? 502 : 500,
  );
}

async function callGemini(apiKey: string, body: Record<string, unknown>): Promise<Response> {
  return await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse(
      {
        error: "method_not_allowed",
        message: "الطريقة غير مدعومة. استخدم POST للتحدث مع دكترة.",
      },
      405,
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse(
        {
          error: "invalid_json",
          message: "صيغة الطلب غير صحيحة.",
        },
        400,
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse(
      {
        error: "invalid_json",
        message: "تعذر قراءة بيانات الطلب.",
      },
      400,
    );
  }

  const apiKey = getConfiguredGeminiKey();
  const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "chat";
  const voiceProfile = resolveVoiceProfile(body.voiceProfile);

  if (action === "status") {
    if (!apiKey) return missingKeyResponse();
    return jsonResponse({
      configured: true,
      missingKey: false,
      assistantName: "Daktara",
      assistantNameAr: "دكترة",
    });
  }

  if (!apiKey) {
    return missingKeyResponse();
  }

  if (action === "tts") {
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      return jsonResponse({ error: "empty_text", message: "مفيش نص لتحويله لصوت." }, 400);
    }
    const tts = await synthesizeSpeechWav(apiKey, text, voiceProfile);
    if (!tts) {
      return jsonResponse(
        { error: "tts_failed", message: "تعذر توليد صوت دكترة حالياً." },
        502,
      );
    }
    return jsonResponse({
      assistantName: "Daktara",
      assistantNameAr: "دكترة",
      voiceProfile,
      audioBase64: tts.audioBase64,
      audioMimeType: tts.audioMimeType,
    });
  }

  if (action === "transcribe") {
    const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
    const rawMime = typeof body.mimeType === "string" ? body.mimeType.trim() : "audio/webm";
    const mimeType = rawMime.split(";")[0]?.trim() || "audio/webm";

    if (audioBase64.length < 20 || audioBase64.length > MAX_AUDIO_BASE64_LENGTH) {
      return jsonResponse(
        {
          error: "invalid_audio_payload",
          message: "التسجيل الصوتي غير صالح أو حجمه كبير جداً. جرّب تسجل مرة تانية.",
        },
        400,
      );
    }

    try {
      const geminiRes = await callGemini(apiKey, {
        contents: [
          {
            role: "user",
            parts: [
              {
                text: "فرّغ الكلام الموجود في التسجيل الصوتي ده بدقة باللغة الأصلية (غالباً عامية مصرية أو إنجليزية). اكتب النص المسموع فقط بدون أي مقدمات.",
              },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: audioBase64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
        },
      });

      if (!geminiRes.ok) {
        return await mapGeminiErrorResponse(geminiRes);
      }

      const data = await geminiRes.json();
      const transcript = extractGeminiText(data);
      return jsonResponse({ transcript });
    } catch {
      return jsonResponse(
        {
          error: "transcription_failed",
          message: "تعذر تحويل الصوت لنص حالياً. جرّب تاني أو اكتب رسالتك.",
        },
        502,
      );
    }
  }

  const rawPrompt =
    typeof body.prompt === "string"
      ? body.prompt
      : typeof body.message === "string"
        ? body.message
        : "";
  const prompt = rawPrompt.trim();

  if (!prompt) {
    return jsonResponse(
      {
        error: "empty_prompt",
        message: "اكتب أو قول رسالتك الأول يا ريس عشان أقدر أساعدك.",
      },
      400,
    );
  }

  if (prompt.length > MAX_PROMPT_LENGTH) {
    return jsonResponse(
      {
        error: "prompt_too_long",
        message: "الرسالة طويلة شوية، اختصرها وجرّب تبعتها تاني.",
      },
      400,
    );
  }

  try {
    const geminiRes = await callGemini(apiKey, {
      system_instruction: {
        parts: [{ text: buildSystemInstruction(body.context, voiceProfile) }],
      },
      contents: buildGeminiContents(prompt, body.history),
      generationConfig: {
        temperature: 0.75,
        maxOutputTokens: 1024,
      },
    });

    if (!geminiRes.ok) {
      return await mapGeminiErrorResponse(geminiRes);
    }

    const data = await geminiRes.json();
    const reply = extractGeminiText(data);
    if (!reply) {
      return jsonResponse(
        {
          error: "empty_gemini_reply",
          message: "معلش يا ريس، الرد رجع فاضي. جرّب تسألني تاني بصياغة أوضح.",
        },
        502,
      );
    }

    const speak = body.speak === true;
    const tts = speak ? await synthesizeSpeechWav(apiKey, reply, voiceProfile) : null;

    return jsonResponse({
      assistantName: "Daktara",
      assistantNameAr: "دكترة",
      voiceProfile,
      reply,
      audioBase64: tts?.audioBase64 ?? null,
      audioMimeType: tts?.audioMimeType ?? null,
    });
  } catch {
    return jsonResponse(
      {
        error: "daktara_unreachable",
        message: "تعذر الاتصال بخدمة دكترة حالياً. تأكد من الاتصال وجرّب تاني.",
      },
      502,
    );
  }
});
