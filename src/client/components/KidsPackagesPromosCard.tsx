import { useState } from "react";
import { Gift, Package, Plus, Trash2 } from "lucide-react";
import { formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from "../api.js";
import { Badge, Button, Card, Field, Input, SectionTitle } from "../components.js";
import type { Language } from "../i18n.js";

export interface CustomPackageDraft {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  priceMinor: number;
  includedChildren: number;
  includedMinutes: number;
  extraHourMinor: number;
  extraHalfHourMinor: number;
  weekdays: number[];
  startDate?: string;
  endDate?: string;
}

export interface FreeTimePromoDraft {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  requiredPaidMinutes: number;
  freeMinutes: number;
  restOfDayClosingTime?: string;
  weekdays: number[];
  startDate?: string;
  endDate?: string;
}

const DAYS_AR = ["أحد", "اثن", "ثلا", "أرب", "خمي", "جمع", "سبت"];
const DAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function KidsPackagesPromosCard({
  lang,
  currency,
  customPackages,
  freeTimePromotions,
  onChangePackages,
  onChangeFreeTimePromos,
  notify,
}: {
  lang: Language;
  currency: string;
  customPackages: CustomPackageDraft[];
  freeTimePromotions: FreeTimePromoDraft[];
  onChangePackages: (next: CustomPackageDraft[]) => void;
  onChangeFreeTimePromos: (next: FreeTimePromoDraft[]) => void;
  notify: (msg: string, kind?: "success" | "error" | "info") => void;
}) {
  const isAr = lang === "ar";
  const fmt = (minor: number) => formatMoney(minor, currency, lang);

  // Add package form
  const [pkgName, setPkgName] = useState("");
  const [pkgPrice, setPkgPrice] = useState("200");
  const [pkgChildren, setPkgChildren] = useState("2");
  const [pkgMinutes, setPkgMinutes] = useState("120");
  const [pkgExtraHour, setPkgExtraHour] = useState("80");
  const [pkgExtraHalf, setPkgExtraHalf] = useState("45");

  // Add conditional free-time promo form
  const [ftName, setFtName] = useState("");
  const [ftPaidMins, setFtPaidMins] = useState("120");
  const [ftFreeMins, setFtFreeMins] = useState("60");
  const [ftClosing, setFtClosing] = useState("");
  const [ftPriority, setFtPriority] = useState("10");
  const [ftDays, setFtDays] = useState<number[]>([]);

  const addPackage = () => {
    if (!pkgName.trim()) {
      notify(isAr ? "أدخل اسم الباقة." : "Enter a package name.", "error");
      return;
    }
    try {
      const next: CustomPackageDraft = {
        id: globalThis.crypto?.randomUUID?.() || idempotencyKey(),
        name: pkgName.trim(),
        enabled: true,
        priceMinor: moneyMinor(pkgPrice, currency),
        includedChildren: Math.max(1, Math.min(20, Number(pkgChildren) || 1)),
        includedMinutes: Math.max(30, Math.min(1440, Number(pkgMinutes) || 60)),
        extraHourMinor: moneyMinor(pkgExtraHour || "0", currency),
        extraHalfHourMinor: moneyMinor(pkgExtraHalf || "0", currency),
        weekdays: [],
      };
      onChangePackages([...customPackages, next]);
      setPkgName("");
      notify(
        isAr
          ? "تمت إضافة الباقة — اضغط حفظ الإعدادات لتفعيلها على الخادم."
          : "Package added — click Save configuration to persist it.",
        "info",
      );
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : "Invalid package values", "error");
    }
  };

  const addFreeTimePromo = () => {
    if (!ftName.trim()) {
      notify(isAr ? "أدخل اسم العرض المجاني." : "Enter a promotion name.", "error");
      return;
    }
    const next: FreeTimePromoDraft = {
      id: globalThis.crypto?.randomUUID?.() || idempotencyKey(),
      name: ftName.trim(),
      enabled: false, // Optional by default — never auto-enabled
      priority: Math.max(0, Math.min(10000, Number(ftPriority) || 10)),
      requiredPaidMinutes: Math.max(30, Math.min(1440, Number(ftPaidMins) || 120)),
      freeMinutes: Math.max(0, Math.min(1440, Number(ftFreeMins) || 60)),
      restOfDayClosingTime: ftClosing.trim() || undefined,
      weekdays: ftDays,
    };
    onChangeFreeTimePromos([...freeTimePromotions, next]);
    setFtName("");
    setFtDays([]);
    notify(
      isAr
        ? "تمت إضافة عرض الفترة المجانية (مُعطّل افتراضياً). فعّله واضغط حفظ عند الحاجة."
        : "Conditional free-time promo added (disabled by default). Enable and save when ready.",
      "info",
    );
  };

  const toggleDay = (day: number) => {
    setFtDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  };

  return (
    <div className="stack" style={{ gap: 14, marginTop: 14 }}>
      {/* Custom Packages */}
      <Card className="stack">
        <SectionTitle extra={<Package size={17} />}>
          {isAr ? "باقات مخصصة (Custom Packages)" : "Custom Packages"}
        </SectionTitle>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {isAr
            ? "باقات تسعير مستقلة (مثل باقة الإخوة أو العائلة) بمدة مشمولة وأسعار إضافية خاصة لا تتعارض مع التسعير العادي."
            : "Standalone pricing packages (e.g., Siblings, Family) with their own included duration and overtime rates."}
        </p>
        {customPackages.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            {customPackages.map((pkg) => (
              <div
                key={pkg.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 12,
                  padding: 10,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "grid", gap: 3 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong>{pkg.name}</strong>
                    <Badge kind={pkg.enabled ? "success" : "neutral"}>
                      {pkg.enabled ? (isAr ? "مفعّلة" : "Active") : isAr ? "موقوفة" : "Paused"}
                    </Badge>
                  </div>
                  <small className="pp-tabular muted">
                    {fmt(pkg.priceMinor)} · {pkg.includedChildren}{" "}
                    {isAr ? "طفل" : "child(ren)"} · {pkg.includedMinutes}{" "}
                    {isAr ? "دقيقة" : "min"} · +{fmt(pkg.extraHourMinor)}/h · +
                    {fmt(pkg.extraHalfHourMinor)}/30m
                  </small>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <Button
                    type="button"
                    kind="secondary"
                    onClick={() =>
                      onChangePackages(
                        customPackages.map((p) =>
                          p.id === pkg.id ? { ...p, enabled: !p.enabled } : p,
                        ),
                      )
                    }
                  >
                    {pkg.enabled ? (isAr ? "إيقاف" : "Disable") : isAr ? "تفعيل" : "Enable"}
                  </Button>
                  <Button
                    type="button"
                    kind="danger"
                    onClick={() =>
                      onChangePackages(customPackages.filter((p) => p.id !== pkg.id))
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="form-grid">
          <Field label={isAr ? "اسم الباقة" : "Package name"}>
            <Input
              value={pkgName}
              onChange={(e) => setPkgName(e.target.value)}
              placeholder={isAr ? "باقة الإخوة (طفلان / ساعتان)" : "Siblings Package (2 kids / 2h)"}
            />
          </Field>
          <Field label={isAr ? `سعر الباقة (${currency})` : `Price (${currency})`}>
            <Input value={pkgPrice} onChange={(e) => setPkgPrice(e.target.value)} />
          </Field>
          <Field label={isAr ? "عدد الأطفال" : "Included children"}>
            <Input
              type="number"
              min="1"
              max="20"
              value={pkgChildren}
              onChange={(e) => setPkgChildren(e.target.value)}
            />
          </Field>
          <Field label={isAr ? "المدة المشمولة (دقيقة)" : "Included minutes"}>
            <Input
              type="number"
              min="30"
              step="30"
              value={pkgMinutes}
              onChange={(e) => setPkgMinutes(e.target.value)}
            />
          </Field>
          <Field label={isAr ? "سعر الساعة الإضافية" : "Extra hour price"}>
            <Input
              value={pkgExtraHour || moneyMajorString(0, currency)}
              onChange={(e) => setPkgExtraHour(e.target.value)}
            />
          </Field>
          <Field label={isAr ? "سعر نصف الساعة الإضافية" : "Extra 30m price"}>
            <Input
              value={pkgExtraHalf || moneyMajorString(0, currency)}
              onChange={(e) => setPkgExtraHalf(e.target.value)}
            />
          </Field>
        </div>
        <div>
          <Button type="button" kind="secondary" onClick={addPackage}>
            <Plus size={14} /> {isAr ? "إضافة باقة مخصصة" : "Add custom package"}
          </Button>
        </div>
      </Card>

      {/* Conditional Free-Time Promotions */}
      <Card className="stack">
        <SectionTitle extra={<Gift size={17} />}>
          {isAr
            ? "فترات مجانية مشروطة (Free Time Promotions)"
            : "Conditional Free-Time Promotions"}
        </SectionTitle>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {isAr
            ? "اختيارية ومعطّلة افتراضياً: مثال — ادفع ساعتين واحصل على الساعة الثالثة مجاناً أو باقي اليوم حتى الإغلاق."
            : "Optional & disabled by default: e.g., pay 2 hours and unlock the 3rd hour free or rest of the day."}
        </p>
        {freeTimePromotions.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            {freeTimePromotions.map((ft) => (
              <div
                key={ft.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 12,
                  padding: 10,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "grid", gap: 3 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong>{ft.name}</strong>
                    <Badge kind={ft.enabled ? "success" : "neutral"}>
                      {ft.enabled ? (isAr ? "مفعّل" : "Active") : isAr ? "موقوف" : "Off"}
                    </Badge>
                  </div>
                  <small className="pp-tabular muted">
                    {isAr
                      ? `مدفوع ${ft.requiredPaidMinutes} د → مجاني ${ft.freeMinutes} د`
                      : `Pay ${ft.requiredPaidMinutes}m → Free ${ft.freeMinutes}m`}
                    {ft.restOfDayClosingTime
                      ? isAr
                        ? ` · حتى ${ft.restOfDayClosingTime}`
                        : ` · until ${ft.restOfDayClosingTime}`
                      : ""}
                    {ft.weekdays.length > 0
                      ? ` · ${ft.weekdays.map((d) => (isAr ? DAYS_AR[d] : DAYS_EN[d])).join(", ")}`
                      : ""}
                  </small>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <Button
                    type="button"
                    kind="secondary"
                    onClick={() =>
                      onChangeFreeTimePromos(
                        freeTimePromotions.map((f) =>
                          f.id === ft.id ? { ...f, enabled: !f.enabled } : f,
                        ),
                      )
                    }
                  >
                    {ft.enabled ? (isAr ? "إيقاف" : "Disable") : isAr ? "تفعيل" : "Enable"}
                  </Button>
                  <Button
                    type="button"
                    kind="danger"
                    onClick={() =>
                      onChangeFreeTimePromos(freeTimePromotions.filter((f) => f.id !== ft.id))
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="form-grid">
          <Field label={isAr ? "اسم العرض المجاني" : "Promotion name"}>
            <Input
              value={ftName}
              onChange={(e) => setFtName(e.target.value)}
              placeholder={isAr ? "ادفع ساعتين والثالثة مجاناً" : "Pay 2h, get 3rd hour free"}
            />
          </Field>
          <Field label={isAr ? "المدة المدفوعة المطلوبة (د)" : "Required paid minutes"}>
            <Input
              type="number"
              min="30"
              step="30"
              value={ftPaidMins}
              onChange={(e) => setFtPaidMins(e.target.value)}
            />
          </Field>
          <Field label={isAr ? "المدة المجانية المضافة (د)" : "Free minutes unlocked"}>
            <Input
              type="number"
              min="0"
              step="30"
              value={ftFreeMins}
              onChange={(e) => setFtFreeMins(e.target.value)}
            />
          </Field>
          <Field label={isAr ? "أو حتى وقت الإغلاق (اختياري)" : "Or until closing (optional)"}>
            <Input
              type="time"
              value={ftClosing}
              onChange={(e) => setFtClosing(e.target.value)}
            />
          </Field>
          <Field label={isAr ? "الأولوية" : "Priority"}>
            <Input
              type="number"
              min="0"
              max="10000"
              value={ftPriority}
              onChange={(e) => setFtPriority(e.target.value)}
            />
          </Field>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(isAr ? DAYS_AR : DAYS_EN).map((lbl, idx) => (
            <button
              key={lbl}
              type="button"
              className={`pp-filter-pill${ftDays.includes(idx) ? " is-active" : ""}`}
              onClick={() => toggleDay(idx)}
            >
              {lbl}
            </button>
          ))}
        </div>
        <div>
          <Button type="button" kind="secondary" onClick={addFreeTimePromo}>
            <Plus size={14} /> {isAr ? "إضافة عرض فترة مجانية" : "Add free-time promotion"}
          </Button>
        </div>
      </Card>
    </div>
  );
}
