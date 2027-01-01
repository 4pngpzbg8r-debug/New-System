// Lightweight Gemini API key check shared by PDF menu import and café insights.
// Keeps `process.env` reads inside function scope per runtime guidelines.

const PLACEHOLDER_KEYS = new Set([
  "MY_GEMINI_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "YOUR_API_KEY",
  "GEMINI_API_KEY",
  "REPLACE_ME",
]);

export function isGeminiConfigured(): boolean {
  const key = process.env["GEMINI_API_KEY"]?.trim() || "";
  if (!key || key.length < 20) return false;
  if (PLACEHOLDER_KEYS.has(key.toUpperCase())) return false;
  return true;
}
