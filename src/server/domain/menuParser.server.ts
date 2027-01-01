import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { inflateRawSync, inflateSync } from "node:zlib";
import { GoogleGenAI } from "@google/genai";
import * as XLSX from "xlsx";
import { isGeminiConfigured } from "../geminiConfig.server";

const execFileAsync = promisify(execFile);

function minorUnitDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    throw new Error("Currency must be a valid ISO 4217 code.");
  }
}

function parseMoneyToMinor(value: string | number, currency: string): number {
  const digits = minorUnitDigits(currency);
  const raw = String(value).trim();
  if (!/^\d+(?:\.\d{1,3})?$/.test(raw))
    throw new Error("Enter a non-negative amount with valid decimal places.");
  const [whole, fraction = ""] = raw.split(".");
  if (fraction.length > digits)
    throw new Error(`This currency accepts at most ${digits} fractional digits.`);
  const minor =
    Number(whole) * 10 ** digits + Number((fraction + "0".repeat(digits)).slice(0, digits) || "0");
  if (!Number.isSafeInteger(minor) || minor < 0)
    throw new Error("Amount is outside the supported range.");
  return minor;
}

export type MenuCandidateVariant = { name: string; priceMinor: number };

export type MenuCandidate = {
  id: string;
  name: string;
  nameAr?: string | null;
  category: string;
  categoryAr?: string | null;
  description: string | null;
  priceMinor: number | null;
  currency: string;
  confidence: number;
  warnings: string[];
  raw: string;
  variants?: MenuCandidateVariant[];
};

const MONEY_TOKEN =
  /(\d{1,4}(?:[.,]\d{1,2})?(?:\s*\/\s*\d{1,4}(?:[.,]\d{1,2})?)?)\s*(EGP(?![A-Z])|L\.?E\.?(?![A-Z])|ج\.?\s*م\.?(?!\p{L})|جنيه(?:ات)?(?!\p{L})|USD(?![A-Z])|US\$|\$|EUR(?![A-Z])|€|GBP(?![A-Z])|£|SAR(?![A-Z])|AED(?![A-Z])|KWD(?![A-Z]))/giu;
const KNOWN_SECTION =
  /^(?:hot drinks?|cold drinks?|coffee|espresso|tea|matcha|blenders?|signature(?: drinks?)?|sparkling|bubble soda|iced coffee|frappe(?: drinks?)?|milk ?shakes?|fresh juice|soft drinks?|waffles?|pancakes?|cheesecakes?|desserts?|snacks?|candies|ice[- ]?cream|sandwich(?:es)?|kids|menu|مشروبات|مشروبات ساخنة|مشروبات باردة|قهوة|حلويات|عصائر|ماتشا|المشروبات|وافل|بان كيك|ميلك شيك)$/iu;

const OCR_HEADING_MAP: Array<[RegExp, string]> = [
  [/^ESPRESS[O0]$/i, "ESPRESSO"],
  [/^H[O0]T\s*DRIN[KR]S?$/i, "HOT DRINKS"],
  [/^MATCHA$/i, "MATCHA"],
  [/^SIGNATURE(?:\s*DRIN[KR]S?)?$/i, "SIGNATURE"],
  [/^SPAR[KR]LING$/i, "SPARKLING"],
  [/^BUBBLE\s*S[O0]DA$/i, "BUBBLE SODA"],
  [/^ICED\s*C[O0]FFEE$/i, "ICED COFFEE"],
  [/^FRAPPE(?:\s*DRIN[KR]S?)?$/i, "FRAPPE DRINKS"],
  [/^MIL[KR]\s*SHA[KR]E$/i, "MILK SHAKE"],
  [/^FRESH\s*[JI]UICE$/i, "FRESH JUICE"],
  [/^S[O0]FT\s*DRIN[KR]S?$/i, "SOFT DRINKS"],
  [/^WAFFLES?$/i, "WAFFLES"],
  [/^PANCA[KR]ES?$/i, "PANCAKES"],
  [/^CHEESECA[KR]ES?$/i, "CHEESECAKES"],
  [/^DESSERTS?$/i, "DESSERTS"],
  [/^CANDIES$/i, "CANDIES"],
];

const BOILERPLATE_NOISE =
  /(?:ALL PRICES ARE SUBJECT TO|PLAY\s*PAUSE|WE ARE HONORED TO SERVE|THANK YOU FOR CHOOSING|ضريبة القيمة المضافة|Curated selection|Freshly Baked Daily|40 EGP MENU)/i;

function cleanName(value: string) {
  return value
    .replace(/[|•·—–~_=[\]]+/g, " ")
    .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s:;,.-]+|[\s:;,.-]+$/g, "")
    .trim();
}

function normalizeSectionHeading(raw: string): string | null {
  const cleaned = cleanName(raw)
    .replace(/\s+\d+$/, "")
    .trim();
  if (!cleaned || cleaned.length > 48) return null;
  for (const [pattern, canonical] of OCR_HEADING_MAP) {
    if (pattern.test(cleaned)) return canonical;
  }
  if (KNOWN_SECTION.test(cleaned)) return cleaned;
  const words = cleaned.split(" ");
  if (
    words.length <= 4 &&
    cleaned === cleaned.toLocaleUpperCase("en") &&
    !/\d/.test(cleaned) &&
    /\b(?:MENU|DRINKS|DESSERTS|SNACKS|MATCHA|COFFEE|BURGERS|SANDWICHES|WAFFLES|PANCAKES|CHEESECAKES|MILKSHAKE|JUICE|SODA)\b/i.test(
      cleaned,
    )
  ) {
    return cleaned;
  }
  return null;
}

function heading(value: string) {
  return normalizeSectionHeading(value) !== null;
}

function toMinor(raw: string, currency: string): number | null {
  const normalized = raw.replace(/,/g, ".").replace(/\s/g, "");
  try {
    return parseMoneyToMinor(normalized, currency);
  } catch {
    return null;
  }
}

function isContinuationFragment(line: string): boolean {
  const cleaned = cleanName(line);
  if (!cleaned || cleaned.length < 3 || cleaned.length > 44) return false;
  if (/\d/.test(cleaned) || BOILERPLATE_NOISE.test(cleaned) || heading(cleaned)) return false;
  if (!/[\p{L}]/u.test(cleaned)) return false;
  const words = cleaned.split(/\s+/);
  return words.length <= 4 && words.every((word) => word.length >= 2);
}

function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

const PLAIN_PRICE_TRAILING =
  /^(.+?)\s*(?:[.\-–—·…]{2,}|\s{1,})\s*(\d{1,4}(?:[.,]\d{1,2})?(?:\s*\/\s*\d{1,4}(?:[.,]\d{1,2})?)*)$/;
const PLAIN_PRICE_LEADING =
  /^(\d{1,4}(?:[.,]\d{1,2})?(?:\s*\/\s*\d{1,4}(?:[.,]\d{1,2})?)*)\s+(?:[.\-–—·…]*\s*)?(.+)$/;
const STANDALONE_PRICE_LINE =
  /^(\d{1,4}(?:[.,]\d{1,2})?(?:\s*\/\s*\d{1,4}(?:[.,]\d{1,2})?)*)\s*(?:EGP|L\.?E\.?|ج\.?\s*م\.?|جنيه)?$/iu;

function pushParsedCandidate(
  candidates: MenuCandidate[],
  opts: {
    rawName: string;
    amountText: string;
    marker: string;
    currentCategory: string;
    currency: string;
    line: string;
    multiMatchOnLine?: boolean;
  },
): boolean {
  const { rawName, amountText, marker, currentCategory, currency, line, multiMatchOnLine } = opts;
  if (!rawName || /^(?:vat|tax|service|total|subtotal|page|صفحة|ضريبة|خدمة)$/iu.test(rawName))
    return false;
  if (!/[\p{L}]/u.test(rawName)) return false;

  const warnings: string[] = [];
  const markerCurrency = /EGP|L\.?E\.?|ج\.?\s*م\.?|جنيه/iu.test(marker)
    ? "EGP"
    : /USD|US\$|\$/iu.test(marker)
      ? "USD"
      : /EUR|€/iu.test(marker)
        ? "EUR"
        : /GBP|£/iu.test(marker)
          ? "GBP"
          : /SAR/iu.test(marker)
            ? "SAR"
            : /AED/iu.test(marker)
              ? "AED"
              : /KWD/iu.test(marker)
                ? "KWD"
                : null;
  const numericParts = amountText
    .split("/")
    .map((x) => x.trim())
    .filter(Boolean);
  let priceMinor: number | null = null;
  const variants: MenuCandidateVariant[] = [];
  if (markerCurrency && markerCurrency !== currency)
    warnings.push("currency_marker_does_not_match_selected_import_currency");
  if (numericParts.length === 1 && (!markerCurrency || markerCurrency === currency)) {
    priceMinor = toMinor(numericParts[0]!, currency);
  } else if (numericParts.length >= 2 && (!markerCurrency || markerCurrency === currency)) {
    const parsedPrices = numericParts
      .map((part) => toMinor(part, currency))
      .filter((val): val is number => val !== null);
    if (parsedPrices.length === numericParts.length && parsedPrices.length >= 2) {
      priceMinor = parsedPrices[0]!;
      const labels =
        parsedPrices.length === 2
          ? ["Single", "Double"]
          : parsedPrices.map((_, idx) => `Size ${idx + 1}`);
      for (let idx = 0; idx < parsedPrices.length; idx++) {
        variants.push({
          name: labels[idx]!,
          priceMinor: Math.max(0, parsedPrices[idx]! - priceMinor),
        });
      }
      warnings.push("multiple_prices_or_sizes_require_manual_review");
    } else {
      warnings.push("multiple_prices_or_sizes_require_manual_review");
    }
  } else {
    warnings.push("multiple_prices_or_sizes_require_manual_review");
  }
  let name = cleanName(rawName);
  let description: string | null = null;
  const dash = name.search(/\s[–—:-]\s/);
  if (dash > 0) {
    description = name.slice(dash + 3).trim() || null;
    name = name.slice(0, dash).trim();
  }
  if (!name || !/[\p{L}]/u.test(name)) return false;
  if (name.length < 2) warnings.push("short_or_unreadable_item_name");
  if (name.length > 90) warnings.push("long_item_name_needs_review");
  if (multiMatchOnLine) warnings.push("multiple_items_on_one_layout_line_check_category_and_name");
  if (priceMinor === null && numericParts.length === 1) warnings.push("price_not_reliably_parsed");
  const stable = createHash("sha256")
    .update(`${currentCategory}\0${name}\0${amountText}\0${line}`)
    .digest("hex")
    .slice(0, 32);
  const confidence = Math.max(
    0.2,
    Math.min(
      0.98,
      0.94 -
        warnings.length * 0.14 -
        (currentCategory === "Uncategorized" ? 0.1 : 0) -
        (marker ? 0 : 0.04),
    ),
  );
  candidates.push({
    id: stable,
    name,
    category: currentCategory,
    description,
    priceMinor,
    currency,
    confidence,
    warnings,
    raw: line.slice(0, 500),
    ...(variants.length ? { variants } : {}),
  });
  return true;
}

export function parseMenuText(text: string, currency = "EGP"): MenuCandidate[] {
  const candidates: MenuCandidate[] = [];
  let currentCategory = "Uncategorized";
  let justParsedCandidate = false;
  let pendingNameLine: string | null = null;

  const allLines = normalizeDigits(text).replace(/\r/g, "").split(/\n|\f/);
  for (let lineIdx = 0; lineIdx < allLines.length; lineIdx++) {
    const original = allLines[lineIdx] || "";
    const line = original.replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim();
    if (!line || line.length > 500) {
      justParsedCandidate = false;
      pendingNameLine = null;
      continue;
    }
    if (BOILERPLATE_NOISE.test(line)) {
      justParsedCandidate = false;
      pendingNameLine = null;
      continue;
    }

    // Check if this line is a standalone price for the previous pending item name line
    if (pendingNameLine) {
      const solo = line.match(STANDALONE_PRICE_LINE);
      if (solo) {
        const added = pushParsedCandidate(candidates, {
          rawName: pendingNameLine,
          amountText: solo[1] || "",
          marker: "",
          currentCategory,
          currency,
          line: `${pendingNameLine} ${line}`,
        });
        pendingNameLine = null;
        justParsedCandidate = added;
        continue;
      }
    }

    const matches = [...line.matchAll(MONEY_TOKEN)];
    if (matches.length) {
      pendingNameLine = null;
      let priorEnd = 0;
      let addedAny = false;
      for (const match of matches) {
        const index = match.index ?? 0;
        const amountText = match[1] || "";
        const marker = (match[2] || "").toLocaleUpperCase();
        const rawName = cleanName(line.slice(priorEnd, index));
        priorEnd = index + match[0].length;
        if (
          pushParsedCandidate(candidates, {
            rawName,
            amountText,
            marker,
            currentCategory,
            currency,
            line,
            multiMatchOnLine: matches.length > 1,
          })
        ) {
          addedAny = true;
        }
      }
      justParsedCandidate = addedAny;
      const tail = cleanName(line.slice(priorEnd));
      const tailSection = normalizeSectionHeading(tail);
      if (tailSection) {
        currentCategory = tailSection;
        justParsedCandidate = false;
      } else if (tail && candidates.length && !/^(?:vat|%|subject)/i.test(tail)) {
        candidates[candidates.length - 1]!.warnings.push("trailing_text_needs_review");
      }
      continue;
    }

    // No explicit currency suffix: check for section headings first
    const normalizedSection = normalizeSectionHeading(line);
    if (normalizedSection) {
      currentCategory = normalizedSection;
      justParsedCandidate = false;
      pendingNameLine = null;
      continue;
    }

    // Check for plain trailing price ("Iced Latte .... 85" or "Espresso 45 / 60" or "وافل نوتيلا 115")
    const trailing = line.match(PLAIN_PRICE_TRAILING);
    if (trailing) {
      const rawName = cleanName(trailing[1] || "");
      const amountText = (trailing[2] || "").trim();
      const firstNum = Number(amountText.split("/")[0]?.replace(",", ".") || "0");
      if (rawName.length >= 2 && firstNum >= 1 && firstNum <= 20000) {
        pendingNameLine = null;
        justParsedCandidate = pushParsedCandidate(candidates, {
          rawName,
          amountText,
          marker: "",
          currentCategory,
          currency,
          line,
        });
        continue;
      }
    }

    // Check for plain leading price ("85   وافل نوتيلا" common in RTL PDF extraction)
    const leading = line.match(PLAIN_PRICE_LEADING);
    if (leading) {
      const amountText = (leading[1] || "").trim();
      const rawName = cleanName(leading[2] || "");
      const firstNum = Number(amountText.split("/")[0]?.replace(",", ".") || "0");
      if (rawName.length >= 2 && firstNum >= 1 && firstNum <= 20000 && !/^\d/.test(rawName)) {
        pendingNameLine = null;
        justParsedCandidate = pushParsedCandidate(candidates, {
          rawName,
          amountText,
          marker: "",
          currentCategory,
          currency,
          line,
        });
        continue;
      }
    }

    const nextLine = (allLines[lineIdx + 1] || "")
      .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
      .trim();
    const followedBySoloPrice = Boolean(nextLine && STANDALONE_PRICE_LINE.test(nextLine));

    if (
      !followedBySoloPrice &&
      justParsedCandidate &&
      candidates.length &&
      isContinuationFragment(line)
    ) {
      const last = candidates[candidates.length - 1]!;
      const addition = cleanName(line);
      if (addition && !last.name.toLowerCase().includes(addition.toLowerCase())) {
        const combined = `${last.name} ${addition}`.trim();
        if (combined.length <= 80 && addition.split(/\s+/).length <= 3 && !addition.includes(" ")) {
          last.name = combined;
        } else {
          last.description = last.description ? `${last.description} · ${addition}` : addition;
        }
      }
      pendingNameLine = null;
      continue;
    }

    // Keep track of a potential item name whose price may appear on the immediately following line
    const cleaned = cleanName(line);
    if (
      cleaned.length >= 2 &&
      cleaned.length <= 80 &&
      !/\d/.test(cleaned) &&
      /[\p{L}]/u.test(cleaned)
    ) {
      pendingNameLine = cleaned;
    } else {
      pendingNameLine = null;
    }
    justParsedCandidate = false;
  }
  return candidates;
}

export function extractSpreadsheetMenu(
  bytes: Uint8Array,
  defaultCurrency = "EGP",
): { candidates: MenuCandidate[]; sheetCount: number; text: string } {
  const isBinaryZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isBinaryOle = bytes.length >= 2 && bytes[0] === 0xd0 && bytes[1] === 0xcf;
  const workbook =
    isBinaryZip || isBinaryOle
      ? XLSX.read(bytes, { type: "array", codepage: 65001 })
      : XLSX.read(new TextDecoder("utf-8").decode(bytes), { type: "string" });
  const candidates: MenuCandidate[] = [];
  const rawLines: string[] = [];
  let rowIndex = 0;

  const sizeColDescriptors: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /^(?:s|small|sm|صغير|س|ص)$/iu, label: "Small" },
    { pattern: /^(?:m|med|medium|reg|regular|وسط|عادي|و)$/iu, label: "Medium" },
    { pattern: /^(?:l|lg|large|كبير|ك)$/iu, label: "Large" },
    { pattern: /^(?:single|1\s*shot|سينجل|سنجل)$/iu, label: "Single" },
    { pattern: /^(?:double|dbl|2\s*shot|دبل|دوبل)$/iu, label: "Double" },
    { pattern: /^(?:xl|extra\s*large|عائلي|جامبو)$/iu, label: "XL" },
  ];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: "" });
    if (!matrix.length) continue;

    // Detect header row in first 15 rows (handles branded title/banner rows in Excel sheets)
    let headerIdx = -1;
    let colMap = {
      name: -1,
      nameAr: -1,
      category: -1,
      categoryAr: -1,
      price: -1,
      currency: -1,
      description: -1,
      sizeCols: [] as Array<{ col: number; label: string }>,
    };
    for (let r = 0; r < Math.min(15, matrix.length); r++) {
      const cells = (matrix[r] || []).map((c) =>
        normalizeDigits(String(c ?? ""))
          .replace(/[أإآ]/g, "ا")
          .trim()
          .toLowerCase(),
      );
      const findCol = (patterns: RegExp[]) => {
        for (const p of patterns) {
          const idx = cells.findIndex((cell) => Boolean(cell) && p.test(cell));
          if (idx >= 0) return idx;
        }
        return -1;
      };

      const nameCol = findCol([
        /^(?:item|product|menu\s*item|dish|beverage|drink)?\s*name\s*\(en\)$/,
        /^الاسم\s*(?:ب)?الانجليز(?:ية|ي)?$/,
        /^(?:item|product|menu\s*item|dish|beverage|drink)?\s*name$/,
        /^(?:item|product|dish|title|menu\s*item)$/,
        /^اسم\s*(?:الصنف|المنتج|المشروب|الوجبة)$/,
        /^الاسم$/,
        /^(?:الصنف|المنتج)$/,
      ]);
      let nameArCol = findCol([
        /name[_\s]*ar/,
        /arabic\s*name/,
        /^ar$/,
        /بالعرب/,
        /اسم\s*عرب/,
        /الاسم\s*(?:بال)?عرب/,
      ]);
      if (nameArCol < 0) {
        const altArCol = findCol([/^(?:الصنف|المنتج)$/, /^اسم\s*(?:الصنف|المنتج)$/]);
        if (altArCol >= 0 && altArCol !== nameCol) nameArCol = altArCol;
      }
      const priceCol = findCol([
        /^(?:unit\s*)?price\b/,
        /^selling\s*price$/,
        /^cost$/,
        /^amount$/,
        /^rate$/,
        /^egp$/,
        /^(?:ال)?سعر(?:\s*(?:البيع|الوحدة|\(.*\)))?$/,
        /^(?:القيمة|التكلفة)$/,
      ]);
      const sizeCols: Array<{ col: number; label: string }> = [];
      cells.forEach((cell, cIdx) => {
        if (!cell) return;
        const cleanedCell = cell.replace(/^(?:price|سعر)\s*[:\-/]?\s*/i, "").trim();
        const desc = sizeColDescriptors.find((d) => d.pattern.test(cleanedCell));
        if (desc) sizeCols.push({ col: cIdx, label: desc.label });
      });

      if (nameCol >= 0 || priceCol >= 0 || sizeCols.length >= 2) {
        headerIdx = r;
        colMap = {
          name: nameCol >= 0 ? nameCol : nameArCol >= 0 ? nameArCol : 0,
          nameAr: nameArCol === nameCol ? -1 : nameArCol,
          category: findCol([
            /^cat/,
            /^section/,
            /^group/,
            /^dept/,
            /^department/,
            /^type$/,
            /^(?:ال)?فئة$/,
            /^(?:ال)?قسم$/,
            /^(?:ال)?تصنيف$/,
            /^(?:ال)?مجموعة$/,
          ]),
          categoryAr: findCol([
            /cat.*ar/,
            /section.*ar/,
            /(?:القسم|الفئة|التصنيف)\s*(?:بال)?عرب/,
          ]),
          price: priceCol,
          currency: findCol([/^curr/, /^العملة$/]),
          description: findCol([/^desc/, /^notes/, /^ingredients/, /^(?:ال)?وصف$/, /^ملاحظات$/]),
          sizeCols,
        };
        break;
      }
    }

    let currentCategory =
      sheetName && !/^sheet\d*$/i.test(sheetName) ? sheetName.trim() : "Uncategorized";
    const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;

    for (let r = startRow; r < matrix.length; r++) {
      const row = matrix[r] || [];
      const nonEmpty = row.map((c) => normalizeDigits(String(c ?? "")).trim()).filter(Boolean);
      if (!nonEmpty.length) continue;

      rowIndex++;
      // Single-cell category header row inside sheet
      if (
        nonEmpty.length === 1 &&
        headerIdx >= 0 &&
        colMap.price >= 0 &&
        !String(row[colMap.price] ?? "").trim() &&
        colMap.sizeCols.every((sc) => !String(row[sc.col] ?? "").trim())
      ) {
        const headingText = cleanName(nonEmpty[0]!);
        if (headingText && headingText.length <= 64) currentCategory = headingText;
        continue;
      }

      const rawName = cleanName(
        normalizeDigits(String(colMap.name >= 0 ? (row[colMap.name] ?? "") : (row[0] ?? ""))),
      );
      if (!rawName) continue;
      if (/^(?:total|subtotal|grand\s*total|vat|tax|service|إجمالي|الإجمالي|المجموع|ضريبة|خدمة)$/iu.test(rawName)) {
        continue;
      }

      const rawCat =
        colMap.category >= 0
          ? cleanName(normalizeDigits(String(row[colMap.category] ?? "")))
          : "";
      const category = rawCat || currentCategory || "Uncategorized";
      if (rawCat) currentCategory = rawCat;

      const nameAr =
        colMap.nameAr >= 0
          ? cleanName(normalizeDigits(String(row[colMap.nameAr] ?? ""))) || null
          : null;
      const categoryAr =
        colMap.categoryAr >= 0
          ? cleanName(normalizeDigits(String(row[colMap.categoryAr] ?? ""))) || null
          : null;
      const description =
        colMap.description >= 0
          ? cleanName(normalizeDigits(String(row[colMap.description] ?? ""))) || null
          : null;
      const rawCurrency =
        colMap.currency >= 0
          ? normalizeDigits(String(row[colMap.currency] ?? ""))
              .trim()
              .toUpperCase()
          : "";
      const currency = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : defaultCurrency;

      const warnings: string[] = [];
      let priceMinor: number | null = null;
      const variants: MenuCandidateVariant[] = [];

      // First try explicit size columns (S / M / L / Single / Double) if present & populated
      const parsedSizeEntries: Array<{ label: string; minor: number }> = [];
      for (const sc of colMap.sizeCols) {
        const cellVal = normalizeDigits(String(row[sc.col] ?? ""))
          .replace(/egp|l\.?e\.?|ج\.?\s*م\.?|جنيه/giu, "")
          .replace(/,/g, ".")
          .trim();
        if (!cellVal) continue;
        const m = toMinor(cellVal, currency);
        if (m !== null) parsedSizeEntries.push({ label: sc.label, minor: m });
      }

      let rawPriceStr = "";
      if (parsedSizeEntries.length >= 2) {
        const minMinor = Math.min(...parsedSizeEntries.map((s) => s.minor));
        priceMinor = minMinor;
        for (const s of parsedSizeEntries) {
          variants.push({ name: s.label, priceMinor: Math.max(0, s.minor - minMinor) });
        }
        rawPriceStr = parsedSizeEntries.map((s) => `${s.label}:${s.minor}`).join("/");
      } else {
        let priceCell = colMap.price >= 0 ? row[colMap.price] : parsedSizeEntries.length === 1 ? undefined : row[1];
        if (parsedSizeEntries.length === 1 && (priceCell === undefined || String(priceCell).trim() === "")) {
          priceMinor = parsedSizeEntries[0]!.minor;
          rawPriceStr = String(priceMinor);
        } else {
          if ((priceCell === undefined || String(priceCell).trim() === "") && row.length >= 2) {
            for (let c = 1; c < row.length; c++) {
              if (c === colMap.name || c === colMap.category || c === colMap.description) continue;
              const candidateCell = normalizeDigits(String(row[c] ?? "")).trim();
              if (/^\d+(?:[.,]\d{1,2})?(?:\s*(?:egp|le|ج\.?\s*م\.?|جنيه))?$/iu.test(candidateCell)) {
                priceCell = candidateCell;
                break;
              }
            }
          }
          rawPriceStr = normalizeDigits(String(priceCell ?? ""))
            .replace(/egp|l\.?e\.?|ج\.?\s*م\.?|جنيه/giu, "")
            .replace(/,/g, ".")
            .trim();

          if (rawPriceStr.includes("/")) {
            const parts = rawPriceStr
              .split("/")
              .map((p) => toMinor(p, currency))
              .filter((p): p is number => p !== null);
            if (parts.length >= 2) {
              const minMinor = Math.min(...parts);
              priceMinor = minMinor;
              parts.forEach((p, idx) =>
                variants.push({
                  name: parts.length === 2 ? (idx === 0 ? "Single" : "Double") : `Size ${idx + 1}`,
                  priceMinor: Math.max(0, p - minMinor),
                }),
              );
              warnings.push("multiple_prices_or_sizes_require_manual_review");
            }
          } else if (rawPriceStr) {
            priceMinor = toMinor(rawPriceStr, currency);
          }
        }
      }

      if (priceMinor === null) warnings.push("price_not_reliably_parsed");
      if (category === "Uncategorized") warnings.push("missing_category_check_section");
      const stable = createHash("sha256")
        .update(`${sheetName}\0${rowIndex}\0${category}\0${rawName}\0${rawPriceStr}`)
        .digest("hex")
        .slice(0, 32);
      const confidence = Math.max(0.2, Math.min(0.99, 0.96 - warnings.length * 0.16));
      rawLines.push(`${category} | ${rawName} | ${rawPriceStr} ${currency}`);
      candidates.push({
        id: stable,
        name: rawName,
        nameAr,
        category,
        categoryAr,
        description,
        priceMinor,
        currency,
        confidence,
        warnings,
        raw: `${sheetName}#${r + 1}: ${nonEmpty.join(" | ")}`.slice(0, 500),
        ...(variants.length ? { variants } : {}),
      });
    }
  }

  return { candidates, sheetCount: workbook.SheetNames.length, text: rawLines.join("\n") };
}

export function normalizedMenuName(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

async function runColumnAwarePdfOcr(
  bytes: Uint8Array,
  unreadablePages: number[],
): Promise<string[]> {
  if (!unreadablePages.length) return [];
  const dir = await mkdtemp(join(tmpdir(), "playpause-pdf-ocr-"));
  try {
    const pdfPath = join(dir, "menu.pdf");
    await (await import("node:fs/promises")).writeFile(pdfPath, bytes);
    const maxPage = Math.min(40, Math.max(...unreadablePages));
    const minPage = Math.max(1, Math.min(...unreadablePages));
    await execFileAsync(
      "gs",
      [
        "-dNOPAUSE",
        "-dBATCH",
        "-sDEVICE=png16m",
        "-r180",
        `-dFirstPage=${minPage}`,
        `-dLastPage=${maxPage}`,
        `-sOutputFile=${join(dir, "page-%03d.png")}`,
        pdfPath,
      ],
      { timeout: 60_000 },
    );

    const files = (await readdir(dir)).filter((name) => name.endsWith(".png")).sort();
    if (!files.length) return [];
    const pageTexts: string[] = [];
    for (const file of files) {
      const imgPath = join(dir, file);
      const pngHead = await readFile(imgPath);
      const width = pngHead.readUInt32BE(16);
      const height = pngHead.readUInt32BE(20);
      if (width < 100 || height < 100) continue;
      const { stdout } = await execFileAsync(
        "tesseract",
        [imgPath, "stdout", "-l", "eng", "--psm", "3"],
        { timeout: 30_000 },
      );
      const combined = (stdout || "").trim();
      if (combined) pageTexts.push(combined);
    }
    return pageTexts;
  } catch (err) {
    console.warn(
      "[menu-ocr] PDF OCR fallback unavailable:",
      err instanceof Error ? err.message : err,
    );
    return [];
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next === "\n" || next === "\r") {
      if (next === "\r" && raw[i + 1] === "\n") i++;
    } else if (next >= "0" && next <= "7") {
      let oct = next;
      for (let k = 0; k < 2 && i + 1 < raw.length && raw[i + 1]! >= "0" && raw[i + 1]! <= "7"; k++) {
        oct += raw[++i]!;
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += next;
    }
  }
  return out;
}

function decodePdfHexString(hex: string, cmap?: Map<string, string>): string {
  const clean = hex.replace(/\s+/g, "");
  if (!clean) return "";
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  if (cmap && cmap.size > 0) {
    let mapped = "";
    let matchedAny = false;
    for (const step of [4, 2]) {
      if (padded.length % step !== 0) continue;
      let tmp = "";
      let hits = 0;
      for (let i = 0; i < padded.length; i += step) {
        const key = padded.slice(i, i + step).toUpperCase();
        const val = cmap.get(key);
        if (val !== undefined) {
          tmp += val;
          hits++;
        } else {
          tmp += String.fromCharCode(parseInt(key, 16));
        }
      }
      if (hits > 0) {
        mapped = tmp;
        matchedAny = true;
        break;
      }
    }
    if (matchedAny) return mapped;
  }
  const bytes = Buffer.from(padded, "hex");
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
    }
    return out;
  }
  return bytes.toString("latin1");
}

function parseToUnicodeCMap(streamText: string, cmap: Map<string, string>) {
  if (!streamText.includes("beginbfchar") && !streamText.includes("beginbfrange")) return;
  const bfcharRegex = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = bfcharRegex.exec(streamText))) {
    const pairRegex = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let pm: RegExpExecArray | null;
    while ((pm = pairRegex.exec(m[1]!))) {
      const dstHex = pm[2]!;
      let dst = "";
      for (let i = 0; i + 3 < dstHex.length; i += 4) {
        dst += String.fromCharCode(parseInt(dstHex.slice(i, i + 4), 16));
      }
      if (!dst && dstHex.length === 2) dst = String.fromCharCode(parseInt(dstHex, 16));
      if (dst) cmap.set(pm[1]!.toUpperCase(), dst);
    }
  }
  const bfrangeRegex = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfrangeRegex.exec(streamText))) {
    const rangeRegex = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let rm: RegExpExecArray | null;
    while ((rm = rangeRegex.exec(m[1]!))) {
      const start = parseInt(rm[1]!, 16);
      const end = Math.min(start + 512, parseInt(rm[2]!, 16));
      let dest = parseInt(rm[3]!, 16);
      const padLen = rm[1]!.length;
      for (let code = start; code <= end; code++) {
        cmap.set(code.toString(16).toUpperCase().padStart(padLen, "0"), String.fromCharCode(dest++));
      }
    }
  }
}

function extractTextFromPdfContentStream(content: string, cmap: Map<string, string>): string {
  const lines: string[] = [];
  const btRegex = /BT([\s\S]*?)ET/g;
  let btMatch: RegExpExecArray | null;
  while ((btMatch = btRegex.exec(content))) {
    const block = btMatch[1]!;
    let currentLine = "";
    let i = 0;
    while (i < block.length) {
      const ch = block[i]!;
      if (ch === "(") {
        let depth = 1;
        let raw = "";
        i++;
        while (i < block.length && depth > 0) {
          const c = block[i]!;
          if (c === "\\" && i + 1 < block.length) {
            raw += c + block[i + 1]!;
            i += 2;
            continue;
          }
          if (c === "(") depth++;
          else if (c === ")") {
            depth--;
            if (depth === 0) {
              i++;
              break;
            }
          }
          raw += c;
          i++;
        }
        currentLine += decodePdfLiteralString(raw);
        continue;
      }
      if (ch === "<" && block[i + 1] !== "<") {
        const end = block.indexOf(">", i + 1);
        if (end > i) {
          currentLine += decodePdfHexString(block.slice(i + 1, end), cmap);
          i = end + 1;
          continue;
        }
      }
      if (
        (ch === "T" &&
          (block[i + 1] === "*" || block[i + 1] === "d" || block[i + 1] === "D")) ||
        ch === "'"
      ) {
        if (currentLine.trim()) {
          lines.push(currentLine.trim());
          currentLine = "";
        }
      }
      i++;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());
  }
  return lines.join("\n").trim();
}

function extractPdfPagesNative(bytes: Uint8Array): string[] {
  const buf = Buffer.from(bytes);
  const latin = buf.toString("latin1");
  if (!latin.includes("%PDF")) {
    throw new Error("Invalid PDF header.");
  }

  const pageMatches = latin.match(/\/Type\s*\/Page\b(?!s)/g);
  const declaredPageCount = Math.max(1, pageMatches ? pageMatches.length : 1);

  const decodedStreams: string[] = [];
  const cmap = new Map<string, string>();
  const streamMarker = Buffer.from("stream");
  const endStreamMarker = Buffer.from("endstream");

  let pos = 0;
  while (pos < buf.length) {
    const startIdx = buf.indexOf(streamMarker, pos);
    if (startIdx < 0) break;
    const prevByte = startIdx > 0 ? buf[startIdx - 1] : 0;
    if (prevByte === 0x64) {
      // Skip "endstream"
      pos = startIdx + streamMarker.length;
      continue;
    }
    let dataStart = startIdx + streamMarker.length;
    if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buf[dataStart] === 0x0a || buf[dataStart] === 0x0d) dataStart += 1;

    const endIdx = buf.indexOf(endStreamMarker, dataStart);
    if (endIdx < 0) break;
    let dataEnd = endIdx;
    if (dataEnd > dataStart && buf[dataEnd - 1] === 0x0a) dataEnd--;
    if (dataEnd > dataStart && buf[dataEnd - 1] === 0x0d) dataEnd--;

    const dictWindow = latin.slice(Math.max(0, startIdx - 400), startIdx);
    const isFlate = /\/FlateDecode\b/.test(dictWindow);
    const isImage = /\/Subtype\s*\/Image\b/.test(dictWindow);
    if (!isImage && dataEnd > dataStart) {
      const slice = buf.subarray(dataStart, dataEnd);
      let textStream = "";
      if (isFlate) {
        try {
          textStream = inflateSync(slice).toString("latin1");
        } catch {
          try {
            textStream = inflateRawSync(slice).toString("latin1");
          } catch {
            textStream = "";
          }
        }
      } else {
        textStream = slice.toString("latin1");
      }
      if (textStream) {
        parseToUnicodeCMap(textStream, cmap);
        if (textStream.includes("BT") && textStream.includes("ET")) {
          decodedStreams.push(textStream);
        }
      }
    }
    pos = endIdx + endStreamMarker.length;
  }

  const extractedStreams = decodedStreams
    .map((stream) => extractTextFromPdfContentStream(stream, cmap))
    .filter(Boolean);

  if (extractedStreams.length === 0) {
    return Array.from({ length: declaredPageCount }, () => "");
  }
  if (declaredPageCount === 1) {
    return [extractedStreams.join("\n")];
  }
  const pages: string[] = Array.from({ length: declaredPageCount }, () => "");
  extractedStreams.forEach((txt, idx) => {
    const bucket = Math.min(declaredPageCount - 1, Math.floor((idx * declaredPageCount) / extractedStreams.length));
    pages[bucket] = pages[bucket] ? `${pages[bucket]}\n${txt}` : txt;
  });
  return pages;
}

type GeminiExtractedItem = {
  category: string;
  categoryAr?: string | null;
  name: string;
  nameAr?: string | null;
  description?: string | null;
  price: number;
  variants?: Array<{ name: string; price: number }>;
};

const MENU_EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          category: { type: "string" },
          categoryAr: { type: "string" },
          name: { type: "string" },
          nameAr: { type: "string" },
          description: { type: "string" },
          price: { type: "number" },
          variants: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                price: { type: "number" },
              },
              required: ["name", "price"],
            },
          },
        },
        required: ["category", "name", "price"],
      },
    },
  },
  required: ["items"],
} as const;

function canonicalizeCategoryName(raw: string): string {
  const cleaned = cleanName(raw);
  if (!cleaned) return "Uncategorized";
  for (const [pattern, canonical] of OCR_HEADING_MAP) {
    if (pattern.test(cleaned)) return canonical;
  }
  return cleaned;
}

function buildCandidatesFromGemini(
  items: GeminiExtractedItem[],
  currency: string,
): MenuCandidate[] {
  const candidates: MenuCandidate[] = [];
  const categoryLabels = new Map<string, string>();
  const seenKeys = new Set<string>();

  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    if (!raw) continue;
    const name = cleanName(String(raw.name || ""));
    if (!name || name.length < 2) continue;
    if (BOILERPLATE_NOISE.test(name)) continue;

    const rawCat = canonicalizeCategoryName(String(raw.category || ""));
    const catNorm = normalizedMenuName(rawCat);
    const category = categoryLabels.get(catNorm) || rawCat;
    if (!categoryLabels.has(catNorm)) categoryLabels.set(catNorm, category);

    const nameAr = raw.nameAr ? cleanName(String(raw.nameAr)) || null : null;
    const categoryAr = raw.categoryAr ? cleanName(String(raw.categoryAr)) || null : null;
    const description = raw.description ? cleanName(String(raw.description)) || null : null;

    const warnings: string[] = [];
    let numericPrice = Number(raw.price);
    const rawVariants = Array.isArray(raw.variants) ? raw.variants : [];
    const parsedVariants: Array<{ name: string; minor: number }> = [];

    for (const v of rawVariants) {
      const vName = cleanName(String(v?.name || ""));
      const vPrice = Number(v?.price);
      if (!vName || !Number.isFinite(vPrice) || vPrice < 0) continue;
      const vMinor = toMinor(vPrice.toFixed(2).replace(/\.00$/, ""), currency);
      if (vMinor !== null) parsedVariants.push({ name: vName, minor: vMinor });
    }

    if ((!Number.isFinite(numericPrice) || numericPrice < 0) && parsedVariants.length > 0) {
      numericPrice = Math.min(...parsedVariants.map((v) => v.minor)) / 10 ** minorUnitDigits(currency);
    }

    let priceMinor: number | null = null;
    if (Number.isFinite(numericPrice) && numericPrice >= 0) {
      priceMinor = toMinor(numericPrice.toFixed(2).replace(/\.00$/, ""), currency);
    }

    if (priceMinor === null) warnings.push("price_not_reliably_parsed");
    if (category === "Uncategorized") warnings.push("missing_category_check_section");

    const variants: MenuCandidateVariant[] = [];
    if (parsedVariants.length >= 2 && priceMinor !== null) {
      const minMinor = Math.min(...parsedVariants.map((v) => v.minor));
      const baseMinor = Math.min(priceMinor, minMinor);
      // Only treat variants as absolute prices if all >= baseMinor
      const allAbsolute = parsedVariants.every((v) => v.minor >= baseMinor);
      if (allAbsolute) {
        priceMinor = baseMinor;
        for (const v of parsedVariants) {
          variants.push({ name: v.name, priceMinor: Math.max(0, v.minor - baseMinor) });
        }
      } else {
        for (const v of parsedVariants) {
          variants.push({ name: v.name, priceMinor: Math.max(0, v.minor) });
        }
      }
    }

    const dedupeKey = `${normalizedMenuName(category)}\0${normalizedMenuName(name)}\0${priceMinor ?? "null"}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const stable = createHash("sha256")
      .update(`${category}\0${name}\0${priceMinor ?? ""}\0${i}`)
      .digest("hex")
      .slice(0, 32);

    candidates.push({
      id: stable,
      name,
      nameAr,
      category,
      categoryAr,
      description,
      priceMinor,
      currency,
      confidence: warnings.length === 0 ? 0.96 : 0.78,
      warnings,
      raw: `${category} | ${name} | ${priceMinor ?? "?"} ${currency}`,
      ...(variants.length ? { variants } : {}),
    });
  }

  return candidates;
}

async function extractMenuWithGemini(
  bytes: Uint8Array,
  currency: string,
): Promise<{ candidates: MenuCandidate[]; text: string } | null> {
  if (!isGeminiConfigured()) return null;
  const apiKey = process.env.GEMINI_API_KEY!.trim();

  const maxDirectPdfBytes = 18 * 1024 * 1024;
  if (bytes.byteLength > maxDirectPdfBytes) {
    throw new Error(
      "This PDF is larger than 18 MiB for AI vision extraction. Compress the PDF or upload an Excel (.xlsx / .csv) menu.",
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
  const base64 = Buffer.from(bytes).toString("base64");

  const systemInstruction = [
    "You are a precise café and restaurant menu digitization engine.",
    "Extract EVERY menu item across ALL pages of the attached PDF with its exact section/category heading and exact numeric price.",
    "Rules:",
    "- Keep each item under its exact section/category heading printed on the menu (e.g., ESPRESSO, HOT DRINKS, MATCHA, SIGNATURE, SPARKLING, BUBBLE SODA, ICED COFFEE, FRAPPE DRINKS, MILK SHAKE, FRESH JUICE, SOFT DRINKS, WAFFLES, PANCAKES, CHEESECAKES, DESSERTS, CANDIES, or Arabic category names if written in Arabic).",
    "- Keep the exact spelling and capitalization of item names. If a menu lists Arabic names alongside English names, put the English name in `name` and the Arabic name in `nameAr`. If only Arabic is shown, put it in `name`.",
    "- If an item has multiple prices/sizes like '65/80 EGP' or '(S/D)', set `price` to the lowest/starting numeric price and include all sizes in `variants` with their full absolute numeric prices (e.g. [{name:'Single', price:65}, {name:'Double', price:80}]).",
    "- Convert Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) to standard digits.",
    "- Ignore cover pages, divider pages with no prices, thank-you pages, QR codes, VAT disclaimers, addresses, phone numbers, and decorative slogans.",
    "- For group-priced sections (like '40 EGP MENU' showing Cotton Candy 40, Popcorn 40, Ice-Cream 40), extract each priced item accurately with price 40 and mention flavor lists in `description`.",
    "- Strip currency symbols (EGP, L.E., ج.م, $, SAR, etc.) so `price` is a plain JSON number.",
  ].join("\n");

  const parseJsonItems = (raw: string): GeminiExtractedItem[] => {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    if (!cleaned) return [];
    const parsed = JSON.parse(cleaned) as { items?: GeminiExtractedItem[] } | GeminiExtractedItem[];
    if (Array.isArray(parsed)) return parsed;
    return Array.isArray(parsed?.items) ? parsed.items : [];
  };

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      let rawText = "";
      try {
        const interaction = await ai.interactions.create({
          model: "gemini-helium",
          store: false,
          system_instruction: systemInstruction,
          input: [
            { type: "document", mime_type: "application/pdf", data: base64 },
            {
              type: "text",
              text: `Extract all café menu items, their exact categories, descriptions, size variants, and numeric prices (currency: ${currency}) into JSON.`,
            },
          ],
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: MENU_EXTRACTION_SCHEMA,
          },
        });
        rawText = interaction.output_text?.trim() || "";
      } catch (interactionErr) {
        lastError = interactionErr;
        // Fallback to standard generateContent endpoint with inline PDF data.
        const gen = await ai.models.generateContent({
          model: "gemini-2.5-flash",
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType: "application/pdf", data: base64 } },
                {
                  text: `${systemInstruction}\n\nReturn ONLY a valid JSON object matching {"items":[{"category":"...","categoryAr":null,"name":"...","nameAr":null,"description":null,"price":0,"variants":[]}]}. Extract all café menu items, categories, variants, and numeric prices (currency: ${currency}).`,
                },
              ],
            },
          ],
          config: {
            responseMimeType: "application/json",
          },
        });
        rawText = (gen.text || "").trim();
      }

      if (!rawText) throw new Error("Empty extraction response from menu vision service.");
      const rawItems = parseJsonItems(rawText);
      const candidates = buildCandidatesFromGemini(rawItems, currency);
      if (!candidates.length) {
        return null;
      }
      const text = candidates
        .map((c) => `${c.category} | ${c.name} | ${c.priceMinor ?? ""} ${currency}`)
        .join("\n");
      return { candidates, text };
    } catch (err: any) {
      lastError = err;
      const status = Number(err?.status || err?.code || 0);
      if (attempt === 0 && (status === 429 || status >= 500 || !status)) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      break;
    }
  }

  console.warn(
    "[menu-vision] Gemini PDF extraction failed:",
    lastError instanceof Error ? lastError.message : lastError,
  );
  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to extract menu items from the PDF.");
}

export async function extractMenuDocument(
  bytes: Uint8Array,
  plainText: boolean,
  text?: string,
  currency = "EGP",
) {
  let source = "";
  let pageTexts: string[] = [];
  let ocrUsed = false;
  let ocrAvailable = true;
  let candidates: MenuCandidate[] | undefined;
  let textExtractor = "pdf-parse";
  let geminiError: string | null = null;

  if (plainText) {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    pageTexts = source.split("\f");
    textExtractor = "utf8-text";
  } else if (text?.trim()) {
    source = text;
    pageTexts = source.split("\f");
    textExtractor = "pre-extracted-text";
  } else {
    pageTexts = extractPdfPagesNative(bytes);
    source = pageTexts.join("\n\n");
    const emptyPages = pageTexts.flatMap((page, index) =>
      page.trim().length < 18 ? [index + 1] : [],
    );
    const genuinelyEmptyPages = pageTexts.flatMap((page, index) =>
      page.trim().length < 10 ? [index + 1] : [],
    );
    const nativeCandidates = source.trim() ? parseMenuText(source, currency) : [];
    const nativePricedCount = nativeCandidates.filter((c) => c.priceMinor !== null).length;
    const nativeMissingRatio =
      nativeCandidates.length > 0
        ? (nativeCandidates.length - nativePricedCount) / nativeCandidates.length
        : 1;
    const nativeUncatCount = nativeCandidates.filter(
      (c) => !c.category || c.category === "Uncategorized",
    ).length;
    const nativeUncatRatio =
      nativeCandidates.length > 0 ? nativeUncatCount / nativeCandidates.length : 1;
    const isSparseNative =
      nativeCandidates.length < Math.max(4, Math.min(20, pageTexts.length * 2));
    const needsVisionOcr =
      nativeCandidates.length === 0 ||
      genuinelyEmptyPages.length > 0 ||
      isSparseNative ||
      nativeMissingRatio > 0.25 ||
      nativeUncatRatio > 0.4;

    if (needsVisionOcr && pageTexts.length <= 40) {
      // 1) Primary: AI Vision extraction (handles Canva/scanned/multi-column Arabic & English PDFs).
      if (isGeminiConfigured()) {
        try {
          const vision = await extractMenuWithGemini(bytes, currency);
          const visionPricedCount = vision
            ? vision.candidates.filter((c) => c.priceMinor !== null).length
            : 0;
          if (
            vision &&
            vision.candidates.length > 0 &&
            (visionPricedCount >= nativePricedCount || vision.candidates.length > nativeCandidates.length)
          ) {
            candidates = vision.candidates;
            source = vision.text;
            ocrUsed = true;
            ocrAvailable = true;
            textExtractor = "gemini-vision-pdf";
            return {
              text: source,
              pageCount: pageTexts.length,
              unreadablePages: [],
              ocrUsed,
              ocrAvailable,
              textExtractor,
              candidates,
            };
          }
        } catch (err: any) {
          geminiError = err?.message || "AI PDF extraction failed.";
        }
      }

      // 2) Fallback: local Ghostscript + Tesseract OCR (when installed on the server).
      if (emptyPages.length > 0) {
        const ocrPages = await runColumnAwarePdfOcr(bytes, emptyPages);
        if (ocrPages.length) {
          ocrUsed = true;
          textExtractor = "pdf-ocr-gs-tesseract";
          emptyPages.forEach((pageNum, idx) => {
            if (ocrPages[idx]?.trim()) pageTexts[pageNum - 1] = ocrPages[idx]!;
          });
          source = pageTexts.join("\n\n");
        } else {
          ocrAvailable = false;
        }
      }
    }

    if (geminiError && !source.trim() && nativeCandidates.length === 0) {
      throw new Error(geminiError);
    }
  }

  const pages = pageTexts.length ? pageTexts : source.split("\f");
  if (pages.length > 40) throw new Error("PDF page count must be between 1 and 40.");
  return {
    text: pages.join("\n\n"),
    pageCount: pages.length,
    unreadablePages: pages.flatMap((page, index) => (page.trim().length < 18 ? [index + 1] : [])),
    ocrUsed,
    ocrAvailable,
    textExtractor,
    candidates,
  };
}
