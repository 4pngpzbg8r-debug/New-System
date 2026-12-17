import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import * as XLSX from "xlsx";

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

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: "" });
    if (!matrix.length) continue;

    // Detect header row in first 5 rows
    let headerIdx = -1;
    let colMap = {
      name: -1,
      nameAr: -1,
      category: -1,
      categoryAr: -1,
      price: -1,
      currency: -1,
      description: -1,
    };
    for (let r = 0; r < Math.min(5, matrix.length); r++) {
      const cells = (matrix[r] || []).map((c) =>
        String(c ?? "")
          .trim()
          .toLowerCase(),
      );
      const findCol = (patterns: RegExp[]) =>
        cells.findIndex((cell) => patterns.some((p) => p.test(cell)));
      const nameCol = findCol([
        /^(?:item|product|menu\s*item|dish)?\s*name$/,
        /^name\s*\(en\)$/,
        /^الاسم$/,
        /^اسم\s*الصنف$/,
      ]);
      const priceCol = findCol([/^price/, /^cost$/, /^amount$/, /^egp$/, /^السعر$/]);
      if (nameCol >= 0 || priceCol >= 0) {
        headerIdx = r;
        colMap = {
          name: nameCol >= 0 ? nameCol : 0,
          nameAr: findCol([/name[_\s]*ar/, /arabic/, /بالعرب/, /اسم\s*عرب/]),
          category: findCol([/^cat/, /^section/, /^group/, /^الفئة$/, /^القسم$/]),
          categoryAr: findCol([/cat.*ar/, /section.*ar/, /القسم\s*عرب/]),
          price: priceCol,
          currency: findCol([/^curr/, /^العملة$/]),
          description: findCol([/^desc/, /^notes/, /^الوصف$/, /^ملاحظات$/]),
        };
        break;
      }
    }

    let currentCategory =
      sheetName && !/^sheet\d*$/i.test(sheetName) ? sheetName.trim() : "Uncategorized";
    const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;

    for (let r = startRow; r < matrix.length; r++) {
      const row = matrix[r] || [];
      const nonEmpty = row.map((c) => String(c ?? "").trim()).filter(Boolean);
      if (!nonEmpty.length) continue;

      rowIndex++;
      // Single-cell category header row inside sheet
      if (
        nonEmpty.length === 1 &&
        headerIdx >= 0 &&
        colMap.price >= 0 &&
        !String(row[colMap.price] ?? "").trim()
      ) {
        const headingText = cleanName(nonEmpty[0]!);
        if (headingText && headingText.length <= 64) currentCategory = headingText;
        continue;
      }

      const rawName = cleanName(
        String(colMap.name >= 0 ? (row[colMap.name] ?? "") : (row[0] ?? "")),
      );
      if (!rawName) continue;

      const rawCat = colMap.category >= 0 ? cleanName(String(row[colMap.category] ?? "")) : "";
      const category = rawCat || currentCategory || "Uncategorized";
      if (rawCat) currentCategory = rawCat;

      const nameAr =
        colMap.nameAr >= 0 ? cleanName(String(row[colMap.nameAr] ?? "")) || null : null;
      const categoryAr =
        colMap.categoryAr >= 0 ? cleanName(String(row[colMap.categoryAr] ?? "")) || null : null;
      const description =
        colMap.description >= 0 ? cleanName(String(row[colMap.description] ?? "")) || null : null;
      const rawCurrency =
        colMap.currency >= 0
          ? String(row[colMap.currency] ?? "")
              .trim()
              .toUpperCase()
          : "";
      const currency = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : defaultCurrency;

      let priceCell = colMap.price >= 0 ? row[colMap.price] : row[1];
      if ((priceCell === undefined || priceCell === "") && row.length >= 2) {
        for (let c = 1; c < row.length; c++) {
          if (
            c !== colMap.name &&
            c !== colMap.category &&
            c !== colMap.description &&
            /^\d+(?:[.,]\d{1,2})?(?:\s*(?:egp|le|ج\.م))?$/i.test(String(row[c] ?? "").trim())
          ) {
            priceCell = row[c];
            break;
          }
        }
      }

      const rawPriceStr = String(priceCell ?? "")
        .replace(/egp|l\.?e\.?|ج\.?\s*م\.?|جنيه/giu, "")
        .replace(/,/g, ".")
        .trim();
      const warnings: string[] = [];
      let priceMinor: number | null = null;
      const variants: MenuCandidateVariant[] = [];

      if (rawPriceStr.includes("/")) {
        const parts = rawPriceStr
          .split("/")
          .map((p) => toMinor(p, currency))
          .filter((p): p is number => p !== null);
        if (parts.length >= 2) {
          priceMinor = parts[0]!;
          parts.forEach((p, idx) =>
            variants.push({
              name: parts.length === 2 ? (idx === 0 ? "Single" : "Double") : `Size ${idx + 1}`,
              priceMinor: Math.max(0, p - priceMinor!),
            }),
          );
          warnings.push("multiple_prices_or_sizes_require_manual_review");
        }
      } else if (rawPriceStr) {
        priceMinor = toMinor(rawPriceStr, currency);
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

export async function extractMenuDocument(bytes: Uint8Array, plainText: boolean, text?: string) {
  let source = "";
  let pageTexts: string[] = [];
  let ocrUsed = false;
  let ocrAvailable = true;

  if (plainText) {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    pageTexts = source.split("\f");
  } else if (text?.trim()) {
    source = text;
    pageTexts = source.split("\f");
  } else {
    if (typeof globalThis.DOMMatrix === "undefined") {
      const { default: DOMMatrixShim } = await import("@thednp/dommatrix");
      Object.defineProperty(globalThis, "DOMMatrix", {
        value: DOMMatrixShim,
        configurable: true,
        writable: true,
      });
    }
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: bytes.slice() });
    try {
      const result = await parser.getText();
      pageTexts = result.pages.map((page) => page.text);
      source = pageTexts.join("\n\n");
    } finally {
      await parser.destroy();
    }
    const emptyPages = pageTexts.flatMap((page, index) =>
      page.trim().length < 18 ? [index + 1] : [],
    );
    if (emptyPages.length > 0 && emptyPages.length <= 40) {
      const ocrPages = await runColumnAwarePdfOcr(bytes, emptyPages);
      if (ocrPages.length) {
        ocrUsed = true;
        emptyPages.forEach((pageNum, idx) => {
          if (ocrPages[idx]?.trim()) pageTexts[pageNum - 1] = ocrPages[idx]!;
        });
        source = pageTexts.join("\n\n");
      } else {
        ocrAvailable = false;
      }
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
    textExtractor: plainText
      ? "utf8-text"
      : text?.trim()
        ? "pre-extracted-text"
        : ocrUsed
          ? "pdf-ocr-gs-tesseract"
          : "pdf-parse",
  };
}
