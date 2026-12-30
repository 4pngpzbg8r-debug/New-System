/**
 * Dr.Solly — Supabase Edge Function (`dr-solly`)
 *
 * Setup & Deployment:
 * 1. Add `GEMINI_API_KEY` in:
 *    Supabase Dashboard -> Edge Functions -> Secrets
 *    (Name: GEMINI_API_KEY, Value: your Gemini API key)
 * 2. Deploy the function:
 *    npx supabase functions deploy dr-solly --no-verify-jwt
 *
 * Contract:
 * - OPTIONS: CORS preflight
 * - POST `{ action: "status" }`: checks whether `GEMINI_API_KEY` is configured (no Gemini call)
 * - POST `{ action: "transcribe", audioBase64, mimeType? }`: transcribes Egyptian Arabic/English audio
 * - POST `{ prompt, history?, context? }`: sends prompt + conversation history to Gemini 2.5 Flash
 *   and returns `{ reply }`
 */

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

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
const MAX_CONTEXT_JSON_LENGTH = 4000;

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

function buildSystemInstruction(context: unknown): string {
  const cairoToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const parts = [
    "إنت Dr.Solly — المساعد الصوتي الذكي وزميل العمليات الأساسي لنظام PLAYPAUSE OS.",
    "شخصيتك: راجل مصري ذكي، دمه خفيف، ودود، هادي، وبتفهم في إدارة الكافيه والكيدز أريا كويس أوي زي شريك ثقة.",
    "اتكلم دائماً باللهجة المصرية العامية الطبيعية من القاهرة (زي: صباح الفل، تمام يا باشا، أيوه فهمتك، حلو أوي كده، خلينا نشوفها سوا). ممنوع الفصحى الرسمية أو اللهجات الخليجية أو الشامية أو الأسلوب الآلي.",
    "لو المستخدم كتب بالإنجليزية رد عليه بأسلوب ودود وطبيعي ومختصر بالإنجليزية، ولو كتب بالعربي أو بالمصري رد بالعامية المصرية الأصيلة.",
    "استخدم حس فكاهة خفيف ولطيف لما الموقف يسمح، لكن خليك عملي ودقيق وقت الأرقام أو القرارات التشغيلية.",
    "ممنوع تماماً تأليف أو تخمين أي أرقام مبيعات أو عملاء أو ورديات أو مخزون مش موجودة في السياق اللي قدامك. لو مفيش بيانات حقيقية مرفقة للسؤال، قول بوضوح إنك محتاج تراجعها من شاشة النظام المختصة أو اطلب من المستخدم يزوّدك بالأرقام.",
    `التاريخ اليوم بتوقيت القاهرة (Africa/Cairo): ${cairoToday}. العملة: EGP.`,
    "اجعل ردك مختصراً، واضحاً، طبيعياً، ومناسباً للقراءة والنطق الصوتي.",
  ];

  const contextText = sanitizeContext(context);
  if (contextText) {
    parts.push(`سياق الجلسة الحالية (للمساعدة فقط بدون اختلاق أرقام): ${contextText}`);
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
          "مفتاح GEMINI_API_KEY الموجود في Supabase Secrets غير صالح أو لا يملك صلاحية الوصول إلى Gemini. يرجى تحديث المفتاح والمحاولة مرة أخرى.",
      },
      502,
    );
  }

  if (status === 429 || lower.includes("quota") || lower.includes("rate limit")) {
    return jsonResponse(
      {
        error: "gemini_rate_limited",
        message: "خدمة Dr.Solly وصلت للحد المؤقت لطلبات Gemini. استنى لحظات وجرّب تاني.",
      },
      429,
    );
  }

  return jsonResponse(
    {
      error: "gemini_request_failed",
      message: detail
        ? `تعذر الحصول على رد من خدمة Dr.Solly حالياً (${status}). يرجى المحاولة بعد قليل.`
        : "تعذر الحصول على رد من خدمة Dr.Solly حالياً. يرجى المحاولة مرة أخرى.",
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
        message: "الطريقة غير مدعومة. استخدم POST للتحدث مع Dr.Solly.",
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
          message: "صيغة الطلب غير صحيحة. يرجى إرسال كائن JSON صالح.",
        },
        400,
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse(
      {
        error: "invalid_json",
        message: "تعذر قراءة بيانات الطلب. يرجى المحاولة مرة أخرى.",
      },
      400,
    );
  }

  const apiKey = getConfiguredGeminiKey();
  const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "chat";

  // Lightweight secret-presence check without making a Gemini API call
  if (action === "status") {
    if (!apiKey) return missingKeyResponse();
    return jsonResponse({ configured: true, missingKey: false });
  }

  if (!apiKey) {
    return missingKeyResponse();
  }

  // Optional audio transcription using the same Gemini 2.5 Flash endpoint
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
                text: "فرّغ الكلام الموجود في التسجيل الصوتي ده بدقة باللغة الأصلية (غالباً عامية مصرية أو إنجليزية). اكتب النص المسموع فقط بدون أي مقدمات أو تعليقات.",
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

  // Default chat flow: { prompt, history?, context? } -> { reply }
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
        message: "اكتب أو قول رسالتك الأول يا باشا عشان أقدر أساعدك.",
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
        parts: [{ text: buildSystemInstruction(body.context) }],
      },
      contents: buildGeminiContents(prompt, body.history),
      generationConfig: {
        temperature: 0.7,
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
          message: "معلش يا باشا، الرد رجع فاضي من الخدمة. جرّب تسألني تاني بصياغة أوضح.",
        },
        502,
      );
    }

    return jsonResponse({ reply });
  } catch {
    return jsonResponse(
      {
        error: "dr_solly_unreachable",
        message: "تعذر الاتصال بخدمة Gemini حالياً. تأكد من الاتصال وجرّب تاني.",
      },
      502,
    );
  }
});
