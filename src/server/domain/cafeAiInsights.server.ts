import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { isGeminiConfigured } from "../geminiConfig.server";

export interface CafeAiInsightsSnapshot {
  lang: "en" | "ar";
  currency: string;
  shift: {
    status: string;
    openedAt?: string | null;
    invoiceCount: number;
    openOrderCount: number;
    grossSalesMinor: number;
    netSalesMinor: number;
    totalRefundsMinor: number;
  } | null;
  tables: {
    total: number;
    occupied: number;
    free: number;
    reserved: number;
    cleaning: number;
    unavailable: number;
  };
  orders: {
    activeCount: number;
    paidTodayCount: number;
    paidTodayRevenueMinor: number;
    averageTicketMinor: number;
    topItems: Array<{ name: string; quantity: number; revenueMinor: number }>;
  };
  stockAndWaste: {
    trackedItems: number;
    inStockItems: number;
    lowStockItems: number;
    outOfStockItems: number;
    wasteLossMinor: number;
    damageLossMinor: number;
    totalLossMinor: number;
    expectedRecipeWasteMinor: number;
    lowestCapacityItems: Array<{
      name: string;
      status: string;
      producibleCount: number | null;
      bottleneckName: string | null;
    }>;
  };
}

export interface CafeAiInsightsResult {
  headline: string;
  shiftSummary: string;
  tableFlowInsight: string;
  wasteStockAlert: string;
  recommendations: string[];
  generatedAt: string;
}

const aiResponseSchema = {
  type: "object",
  properties: {
    headline: { type: "string" },
    shiftSummary: { type: "string" },
    tableFlowInsight: { type: "string" },
    wasteStockAlert: { type: "string" },
    recommendations: {
      type: "array",
      items: { type: "string" },
      minItems: 2,
      maxItems: 4,
    },
  },
  required: [
    "headline",
    "shiftSummary",
    "tableFlowInsight",
    "wasteStockAlert",
    "recommendations",
  ],
  additionalProperties: false,
} as const;

const parsedResultSchema = z.object({
  headline: z.string().trim().min(1),
  shiftSummary: z.string().trim().min(1),
  tableFlowInsight: z.string().trim().min(1),
  wasteStockAlert: z.string().trim().min(1),
  recommendations: z.array(z.string().trim().min(1)).min(1).max(5),
});

export class CafeAiInsightsError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function generateCafeAiInsights(
  snapshot: CafeAiInsightsSnapshot,
): Promise<CafeAiInsightsResult> {
  if (!isGeminiConfigured()) {
    throw new CafeAiInsightsError(
      503,
      "gemini_not_configured",
      snapshot.lang === "ar"
        ? "مفتاح GEMINI_API_KEY غير مضبوط على الخادم لتوليد تحليلات الذكاء الاصطناعي."
        : "GEMINI_API_KEY is not configured on the server for AI shift insights.",
    );
  }
  const apiKey = process.env.GEMINI_API_KEY!.trim();

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });

  const targetLanguage = snapshot.lang === "ar" ? "Arabic" : "English";
  const prompt = [
    `Analyze this live PLAYPAUSE Café POS shift, tables, revenue, and recipe-stock snapshot.`,
    `Respond strictly in ${targetLanguage} (except keep "PLAYPAUSE" in English if mentioned).`,
    `Be concrete, quantitative, concise, and tailored to a café cashier/manager dashboard:`,
    JSON.stringify(snapshot),
  ].join("\n\n");

  try {
    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      input: prompt,
      system_instruction:
        "You are an operations analyst for PLAYPAUSE Café POS. Never invent numbers outside the provided JSON snapshot. Return only concise, actionable insights matching the JSON schema.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: aiResponseSchema,
      },
      store: false,
    });

    const textOutput = (interaction.output_text ?? "").trim();

    if (!textOutput) {
      throw new CafeAiInsightsError(
        502,
        "gemini_empty_response",
        "AI service returned an empty insight payload.",
      );
    }

    const parsedJson = JSON.parse(textOutput);
    const validated = parsedResultSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new CafeAiInsightsError(
        502,
        "gemini_invalid_payload",
        "AI service returned an unexpected insight structure.",
      );
    }

    return {
      ...validated.data,
      generatedAt: new Date().toISOString(),
    };
  } catch (error) {
    if (error instanceof CafeAiInsightsError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : "Failed to generate AI shift insights.";
    throw new CafeAiInsightsError(502, "gemini_request_failed", message);
  }
}
