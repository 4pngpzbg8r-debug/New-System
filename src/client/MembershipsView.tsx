import { useMemo, useState, type FormEvent } from "react";
import {
  BadgeCheck,
  CircleUserRound,
  CreditCard,
  ImagePlus,
  Pencil,
  Printer,
  Save,
  Search,
  UserPlus,
  X,
} from "lucide-react";
import { api, formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from "./api.js";
import { brandAssets } from "./assets.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  SectionTitle,
  TableWrap,
  formatDate,
} from "./components.js";
import { openReceiptPrint } from "./receiptTemplates.js";
import type { ViewProps } from "./types.js";

const methods = ["cash", "instapay", "card", "other"];

export function MembershipCardPreview({
  childName,
  childAge,
  parentName,
  parentPhone,
  memberCode,
  photoUrl,
  planName,
  discountPercent,
  remainingUses,
  expiresAt,
  lang,
}: {
  childName: string;
  childAge?: string | number | null;
  parentName: string;
  parentPhone?: string | null;
  memberCode?: string | null;
  photoUrl?: string | null;
  planName?: string;
  discountPercent?: number;
  remainingUses?: string | null;
  expiresAt?: string | null;
  lang: string;
}) {
  return (
    <div className="pp-membership-card" dir="ltr">
      <div className="pp-card-head">
        <div className="pp-card-wordmark">
          <span>PLAY</span>
          <strong>PAUSE</strong>
          <small
            style={{
              display: "block",
              fontSize: ".62rem",
              letterSpacing: ".16em",
              color: "#fff",
              opacity: 0.9,
              marginTop: "3px",
            }}
          >
            MEMBERSHIP CARD
          </small>
        </div>
        <img
          className="pp-card-photo"
          src={photoUrl || brandAssets.logoSymbol}
          alt={childName || "Member"}
        />
      </div>

      <div className="pp-card-body">
        <h3>{childName || (lang === "ar" ? "اسم الطفل بالكامل" : "Child Full Name")}</h3>
        <div className="pp-card-meta">
          {childAge != null && String(childAge).trim() !== "" && (
            <span>
              {lang === "ar" ? "العمر:" : "Age:"} {childAge}
            </span>
          )}
          <span>
            {lang === "ar" ? "ولي الأمر:" : "Parent:"} {parentName || "—"}
          </span>
          {parentPhone && <span>{parentPhone}</span>}
        </div>
        <div className="pp-card-meta">
          <span>{planName || (lang === "ar" ? "خطة العضوية" : "Membership Plan")}</span>
          {discountPercent != null && (
            <span>
              {discountPercent}% {lang === "ar" ? "خصم" : "OFF"}
            </span>
          )}
          {expiresAt && (
            <span>
              {lang === "ar" ? "ينتهي:" : "Exp:"} {new Date(expiresAt).toLocaleDateString()}
            </span>
          )}
        </div>
      </div>

      <div className="pp-card-footer">
        <span className="pp-card-code">{memberCode || "PP-AUTO"}</span>
        <span className="pp-card-credits-pill">
          {remainingUses ? remainingUses : "ACTIVE MEMBER"}
        </span>
      </div>
    </div>
  );
}

export function MembershipsView({
  user,
  data,
  lang,
  text,
  refresh,
  notify,
  globalSearch = "",
}: ViewProps) {
  const enabled = Boolean(data.memberships.enabled);
  const manager = user.role === "management";
  const currency = data.bootstrap?.pricing?.currency || "EGP";
  const [filter, setFilter] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerNotes, setCustomerNotes] = useState("");

  // Plan management
  const [planName, setPlanName] = useState("");
  const [planDescription, setPlanDescription] = useState("");
  const [planPrice, setPlanPrice] = useState("");
  const [planCurrency, setPlanCurrency] = useState(currency);
  const [validity, setValidity] = useState("30");
  const [discount, setDiscount] = useState("0");
  const [covered, setCovered] = useState("1");
  const [usage, setUsage] = useState("");
  const [editing, setEditing] = useState<any>(null);

  // Enrollment + Official Card Builder state
  const [memberCustomer, setMemberCustomer] = useState("");
  const [parentName, setParentName] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const [childName, setChildName] = useState("");
  const [childAge, setChildAge] = useState("");
  const [memberCode, setMemberCode] = useState("");
  const [photoKey, setPhotoKey] = useState<string | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [memberPlan, setMemberPlan] = useState("");
  const [previousMembership, setPreviousMembership] = useState("");
  const [method, setMethod] = useState("cash");

  // Inspect / edit existing member card
  const [selectedMember, setSelectedMember] = useState<any>(null);
  const [editChildName, setEditChildName] = useState("");
  const [editChildAge, setEditChildAge] = useState("");
  const [editParentName, setEditParentName] = useState("");
  const [editParentPhone, setEditParentPhone] = useState("");
  const [confirmStatusId, setConfirmStatusId] = useState<{ id: string; next: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const effectiveFilter = (filter || globalSearch).trim().toLowerCase();
  const customers = useMemo(
    () =>
      data.customers.filter((x: any) =>
        `${x.name} ${x.phone || ""} ${x.email || ""}`.toLowerCase().includes(effectiveFilter),
      ),
    [data.customers, effectiveFilter],
  );
  const plans = data.memberships.plans || [];
  const memberships = data.memberships.memberships || [];

  const filteredMembers = useMemo(
    () =>
      memberships.filter((m: any) =>
        `${m.memberCode || ""} ${m.childName || ""} ${m.customerName || ""} ${m.parentPhone || ""} ${m.planName || ""} ${m.status || ""}`
          .toLowerCase()
          .includes(effectiveFilter),
      ),
    [memberships, effectiveFilter],
  );

  const run = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try {
      const result = await fn();
      notify(success, "success");
      await refresh();
      return result;
    } catch (error: any) {
      notify(error.message || "The server did not confirm this operation.", "error");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const uploadMembershipPhoto = async (file: File) => {
    const body = new FormData();
    body.append("kind", "membership");
    body.append("file", file);
    setBusy(true);
    try {
      const result = await api<any>("/api/public/uploads/images", { method: "POST", body });
      setPhotoKey(String(result.imageKey));
      setPhotoPreviewUrl(String(result.imageUrl));
      notify(lang === "ar" ? "تم رفع صورة العضو." : "Member photo uploaded.", "success");
    } catch (error: any) {
      notify(error.message || "Photo upload failed.", "error");
    } finally {
      setBusy(false);
    }
  };

  const addCustomer = async (event: FormEvent) => {
    event.preventDefault();
    const result = await run(
      () =>
        api("/api/public/customers", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            name: customerName,
            phone: customerPhone || null,
            email: customerEmail || null,
            notes: customerNotes || null,
          }),
        }),
      lang === "ar" ? "تم حفظ العميل." : "Customer saved.",
    );
    if (result) {
      setCustomerName("");
      setCustomerPhone("");
      setCustomerEmail("");
      setCustomerNotes("");
    }
  };

  const submitPlan = async (event: FormEvent) => {
    event.preventDefault();
    let priceMinor: number;
    try {
      priceMinor = moneyMinor(planPrice || "0", planCurrency);
    } catch (error: any) {
      return notify(error.message, "error");
    }
    const payload = {
      name: planName,
      description: planDescription || null,
      priceMinor,
      currency: planCurrency,
      validityDays: Number(validity),
      discountPercent: Number(discount),
      coveredChildren: Number(covered),
      usageLimit: usage ? Number(usage) : null,
      active: true,
    };
    const result = await run(
      () =>
        api("/api/public/membership-plans", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify(payload),
        }),
      lang === "ar" ? "تم إنشاء الخطة." : "Membership plan created.",
    );
    if (result) {
      setPlanName("");
      setPlanDescription("");
      setPlanPrice("");
      setDiscount("0");
      setCovered("1");
      setUsage("");
    }
  };

  const editPlan = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    let priceMinor: number;
    try {
      priceMinor = moneyMinor(editing.price, editing.currency);
    } catch (error: any) {
      return notify(error.message, "error");
    }
    const plan = {
      name: editing.name,
      description: editing.description || null,
      priceMinor,
      currency: editing.currency,
      validityDays: Number(editing.validityDays),
      discountPercent: Number(editing.discountPercent),
      coveredChildren: Number(editing.coveredChildren),
      usageLimit: editing.usageLimit === "" ? null : Number(editing.usageLimit),
      active: Boolean(editing.active),
    };
    const result = await run(
      () =>
        api(`/api/public/membership-plans/${editing.id}`, {
          method: "PUT",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ expectedVersion: editing.version, plan }),
        }),
      lang === "ar" ? "تم تحديث الخطة." : "Plan updated.",
    );
    if (result) setEditing(null);
  };

  const togglePlan = async (plan: any) => {
    const body = {
      name: plan.name,
      description: plan.description,
      priceMinor: plan.priceMinor,
      currency: plan.currency,
      validityDays: plan.validityDays,
      discountPercent: plan.discountPercent,
      coveredChildren: plan.coveredChildren || 1,
      usageLimit: plan.usageLimit,
      active: !plan.active,
    };
    await run(
      () =>
        api(`/api/public/membership-plans/${plan.id}`, {
          method: "PUT",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ expectedVersion: plan.version, plan: body }),
        }),
      lang === "ar" ? "تم تحديث حالة الخطة." : "Plan status updated.",
    );
  };

  const enroll = async (event: FormEvent) => {
    event.preventDefault();
    if (!memberPlan)
      return notify(lang === "ar" ? "اختر خطة عضوية نشطة." : "Choose an active plan.", "error");
    if (!memberCustomer && !parentName.trim()) {
      return notify(
        lang === "ar"
          ? "اختر ولي أمر أو أدخل اسمه ورقم هاتفه."
          : "Choose an existing parent/customer or enter Parent Name.",
        "error",
      );
    }
    const result = await run(
      () =>
        api<any>("/api/public/memberships", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            ...(memberCustomer
              ? { customerId: memberCustomer }
              : { parentName: parentName.trim(), parentPhone: parentPhone.trim() || null }),
            childName: childName.trim() || parentName.trim() || null,
            childAge: childAge.trim() ? Number(childAge) : null,
            memberCode: memberCode.trim() ? memberCode.trim().toUpperCase() : null,
            photoKey,
            planId: memberPlan,
            previousMembershipId: previousMembership || null,
            paymentMethod: method,
          }),
        }),
      lang === "ar"
        ? "تم إصدار بطاقة العضوية وحفظ الدفع بنجاح."
        : "Membership card issued and payment recorded.",
    );
    if (result?.membership) {
      setSelectedMember(result.membership);
      setPreviousMembership("");
      setChildName("");
      setChildAge("");
      setParentName("");
      setParentPhone("");
      setMemberCode("");
      setPhotoKey(null);
      setPhotoPreviewUrl(null);
    }
  };

  const selectMemberForCard = (member: any) => {
    setSelectedMember(member);
    setEditChildName(member.childName || member.customerName || "");
    setEditChildAge(member.childAge != null ? String(member.childAge) : "");
    setEditParentName(member.parentName || member.customerName || "");
    setEditParentPhone(member.parentPhone || "");
  };

  const saveMemberCard = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedMember) return;
    const result = await run(
      () =>
        api<any>(`/api/public/memberships/${selectedMember.id}`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            expectedVersion: selectedMember.version,
            childName: editChildName.trim(),
            childAge: editChildAge.trim() ? Number(editChildAge) : null,
            parentName: editParentName.trim() || undefined,
            parentPhone: editParentPhone.trim() || null,
          }),
        }),
      lang === "ar" ? "تم تحديث بيانات البطاقة." : "Membership card updated.",
    );
    if (result?.membership) setSelectedMember(result.membership);
  };

  const updateStatus = async (member: any, next: string) => {
    if (
      ["cancelled", "suspended"].includes(next) &&
      (confirmStatusId?.id !== member.id || confirmStatusId?.next !== next)
    ) {
      setConfirmStatusId({ id: member.id, next });
      return;
    }
    setConfirmStatusId(null);
    await run(
      () =>
        api(`/api/public/memberships/${member.id}/status`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ status: next, expectedVersion: member.version }),
        }),
      lang === "ar" ? "تم تحديث حالة العضوية." : "Membership status updated.",
    );
  };

  const printCard = (member: any) => {
    const markup = `<style>
      .pp-print-card{width:340px;min-height:200px;border-radius:18px;border:2px solid #1c3299;padding:18px;background:linear-gradient(125deg,#1c3299 0 34%,#f3ead5 34% 46%,#fff 46% 100%);color:#0d1b4c;display:flex;flex-direction:column;justify-content:space-between;font-family:Inter,Arial,sans-serif;margin:12px auto}
      .pp-print-card .brand{color:#fff;font-weight:900;font-size:22px;line-height:1}.pp-print-card .box{background:rgba(255,255,255,.94);padding:10px;border-radius:10px;margin-top:12px}
      .pp-print-card .foot{display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-weight:800;font-size:12px}
      .pp-print-card .pill{background:#0d1b4c;color:#fff;padding:5px 12px;border-radius:9px}
    </style><div class="pp-print-card"><div class="brand">PLAY<br>PAUSE<br><small style="font-size:9px;letter-spacing:2px">MEMBERSHIP</small></div><div class="box"><strong>${member.childName || member.customerName}</strong><div style="font-size:12px;color:#334155">${member.parentName || member.customerName} ${member.parentPhone ? "· " + member.parentPhone : ""}</div><div style="font-size:12px">${member.planName}</div></div><div class="foot"><span>${member.memberCode || ""}</span><span class="pill">${member.usageLimit ? `${member.usesCount}/${member.usageLimit}` : "ACTIVE"}</span></div></div>`;
    const ok = openReceiptPrint(markup, `PLAYPAUSE Card · ${member.memberCode || ""}`);
    notify(
      ok
        ? lang === "ar"
          ? "تم تجهيز الطباعة."
          : "Print ready."
        : lang === "ar"
          ? "تعذر فتح نافذة الطباعة."
          : "Could not open print dialog.",
      ok ? "info" : "warning",
    );
  };

  const selectedCustomerObj = data.customers.find((c: any) => c.id === memberCustomer);
  const selectedPlanObj = plans.find((p: any) => p.id === memberPlan);

  return (
    <div className="view-stack">
      <PageHeader
        title={text("memberships")}
        subtitle={
          lang === "ar"
            ? "إصدار بطاقات العضوية الرسمية بالبحث السريع والرمز الفريد وحفظ السجلات."
            : "Official membership card designer, child profiles, unique searchable PP-XXXXXX codes, and flexible plans."
        }
        action={
          <Badge kind={enabled ? "success" : "warning"}>
            {enabled ? text("active") : text("inactive")}
          </Badge>
        }
      />

      {!enabled && (
        <Alert kind="warning">
          {lang === "ar"
            ? "نظام العضوية متوقف حالياً. التذاكر العادية مستمرة دون خصم عضوية وتبقى السجلات السابقة محفوظة."
            : "Membership sales and benefits are off. Ordinary tickets continue; no membership discount is applied and historical records remain available."}
        </Alert>
      )}

      {/* Official Membership Card Designer + Enrollment (available to Management & Kids Cashiers when enabled) */}
      {enabled && (
        <Card className="form-card">
          <SectionTitle>
            <CreditCard size={18} />
            {lang === "ar"
              ? "مصمم بطاقة العضوية الرسمية وإصدارها"
              : "Official Membership Card Designer & Enrollment"}
          </SectionTitle>
          <div className="kids-top-split" style={{ alignItems: "center" }}>
            <form className="form-grid" onSubmit={enroll}>
              <Field label={lang === "ar" ? "اسم الطفل بالكامل" : "Child Full Name"}>
                <Input
                  value={childName}
                  onChange={(e) => setChildName(e.target.value)}
                  maxLength={191}
                  placeholder={lang === "ar" ? "مثال: عمر أحمد" : "e.g. Omar Ahmed"}
                  required
                />
              </Field>
              <Field label={lang === "ar" ? "عمر الطفل (اختياري)" : "Child Age (optional)"}>
                <Input
                  type="number"
                  min="0"
                  max="120"
                  value={childAge}
                  onChange={(e) => setChildAge(e.target.value)}
                  placeholder="5"
                />
              </Field>
              <Field
                label={
                  lang === "ar"
                    ? "اختيار ولي أمر مسجل (أو أدخل جديداً)"
                    : "Existing Parent (or enter new below)"
                }
              >
                <Select
                  value={memberCustomer}
                  onChange={(e) => {
                    setMemberCustomer(e.target.value);
                    setPreviousMembership("");
                  }}
                >
                  <option value="">
                    {lang === "ar" ? "ولي أمر جديد أدناه…" : "Enter new parent details below…"}
                  </option>
                  {data.customers.map((x: any) => (
                    <option key={x.id} value={x.id}>
                      {x.name} {x.phone ? `· ${x.phone}` : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              {!memberCustomer && (
                <>
                  <Field label={lang === "ar" ? "اسم ولي الأمر" : "Parent Full Name"}>
                    <Input
                      value={parentName}
                      onChange={(e) => setParentName(e.target.value)}
                      maxLength={191}
                      required
                    />
                  </Field>
                  <Field label={lang === "ar" ? "هاتف ولي الأمر" : "Parent Phone"}>
                    <Input
                      type="tel"
                      value={parentPhone}
                      onChange={(e) => setParentPhone(e.target.value)}
                      maxLength={40}
                      placeholder="010..."
                    />
                  </Field>
                </>
              )}
              <Field label={text("plan")}>
                <Select value={memberPlan} onChange={(e) => setMemberPlan(e.target.value)} required>
                  <option value="">
                    {lang === "ar" ? "اختر خطة نشطة" : "Choose an active plan"}
                  </option>
                  {plans
                    .filter((x: any) => x.active)
                    .map((x: any) => (
                      <option key={x.id} value={x.id}>
                        {x.name} · {formatMoney(x.priceMinor, x.currency, lang)} · {x.validityDays}d
                      </option>
                    ))}
                </Select>
              </Field>
              <Field
                label={
                  lang === "ar"
                    ? "كود العضوية (اتركه فارغاً للتوليد التلقائي PP-XXXXXX)"
                    : "Member Code (leave blank for auto PP-XXXXXX)"
                }
              >
                <Input
                  value={memberCode}
                  onChange={(e) => setMemberCode(e.target.value.toUpperCase())}
                  maxLength={24}
                  placeholder="PP-XXXXXX"
                />
              </Field>
              <Field
                label={
                  lang === "ar" ? "صورة الطفل للبطاقة (اختياري)" : "Child Card Photo (optional)"
                }
              >
                <div className="inline-actions">
                  <Input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadMembershipPhoto(f);
                    }}
                  />
                  {photoKey && (
                    <Badge kind="success">
                      <ImagePlus size={12} /> {lang === "ar" ? "تم الرفع" : "Uploaded"}
                    </Badge>
                  )}
                </div>
              </Field>
              {memberCustomer && (
                <Field label={text("renewal")}>
                  <Select
                    value={previousMembership}
                    onChange={(e) => setPreviousMembership(e.target.value)}
                  >
                    <option value="">{lang === "ar" ? "عضوية جديدة" : "New membership"}</option>
                    {memberships
                      .filter((x: any) => x.customerId === memberCustomer)
                      .map((x: any) => (
                        <option key={x.id} value={x.id}>
                          {x.planName} · {formatDate(x.expiresAt, lang)} · {x.status}
                        </option>
                      ))}
                  </Select>
                </Field>
              )}
              <Field label={text("paymentMethod")}>
                <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                  {methods.map((x) => (
                    <option key={x} value={x}>
                      {text(x)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button type="submit" loading={busy} disabled={!plans.some((x: any) => x.active)}>
                <UserPlus size={15} /> {text("enrollMember")}
              </Button>
            </form>

            {/* Live Card Preview */}
            <div className="stack" style={{ justifyItems: "center" }}>
              <small className="subtle-note">
                {lang === "ar"
                  ? "معاينة حية لبطاقة العضوية الرسمية"
                  : "Live Official Membership Card Preview"}
              </small>
              <MembershipCardPreview
                childName={childName || selectedCustomerObj?.name || ""}
                childAge={childAge}
                parentName={selectedCustomerObj?.name || parentName}
                parentPhone={selectedCustomerObj?.phone || parentPhone}
                memberCode={memberCode || "PP-AUTO"}
                photoUrl={photoPreviewUrl}
                planName={selectedPlanObj?.name}
                discountPercent={selectedPlanObj?.discountPercent}
                remainingUses={
                  selectedPlanObj?.usageLimit
                    ? `0 / ${selectedPlanObj.usageLimit} USES`
                    : selectedPlanObj
                      ? "UNLIMITED"
                      : "PREVIEW"
                }
                lang={lang}
              />
            </div>
          </div>
        </Card>
      )}

      {/* Manager Plan Creation + Existing Plans */}
      {manager && enabled && (
        <Card className="form-card">
          <SectionTitle>
            <BadgeCheck size={17} />
            {text("createPlan")}
          </SectionTitle>
          <form className="form-grid" onSubmit={submitPlan}>
            <Field label={text("plan")}>
              <Input
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                maxLength={191}
                required
              />
            </Field>
            <Field label={text("description")}>
              <Input
                value={planDescription}
                onChange={(e) => setPlanDescription(e.target.value)}
                maxLength={1000}
              />
            </Field>
            <Field label={`${text("price")} (${planCurrency})`}>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={planPrice}
                onChange={(e) => setPlanPrice(e.target.value)}
                required
              />
            </Field>
            <Field label={text("currency")}>
              <Input
                value={planCurrency}
                onChange={(e) => setPlanCurrency(e.target.value.toUpperCase())}
                pattern="[A-Z]{3}"
                maxLength={3}
                required
              />
            </Field>
            <Field label={text("validityDays")}>
              <Input
                type="number"
                min="1"
                max="3650"
                value={validity}
                onChange={(e) => setValidity(e.target.value)}
                required
              />
            </Field>
            <Field label={text("discountPercent")}>
              <Input
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                required
              />
            </Field>
            <Field label={text("coveredChildren")}>
              <Input
                type="number"
                min="1"
                max="20"
                value={covered}
                onChange={(e) => setCovered(e.target.value)}
                required
              />
            </Field>
            <Field label={text("usageLimit")}>
              <Input
                type="number"
                min="1"
                max="100000"
                value={usage}
                onChange={(e) => setUsage(e.target.value)}
              />
            </Field>
            <Button type="submit" loading={busy}>
              {text("createPlan")}
            </Button>
          </form>
        </Card>
      )}

      {manager && (
        <Card>
          <SectionTitle>{lang === "ar" ? "خطط العضوية" : "Membership plans"}</SectionTitle>
          {plans.length === 0 ? (
            <EmptyState title={lang === "ar" ? "لا توجد خطط" : "No membership plans"} />
          ) : (
            <div className="plan-grid">
              {plans.map((plan: any) => (
                <article
                  key={plan.id}
                  className={`plan-card ${plan.active ? "" : "plan-disabled"}`}
                >
                  <div className="plan-card-head">
                    <b>{plan.name}</b>
                    <Badge kind={plan.active ? "success" : "neutral"}>
                      {plan.active ? text("active") : text("inactive")}
                    </Badge>
                  </div>
                  <p>{plan.description || "—"}</p>
                  <strong className="plan-price">
                    {formatMoney(plan.priceMinor, plan.currency, lang)}
                  </strong>
                  <div className="plan-facts">
                    <span>
                      {text("validityDays")}: {plan.validityDays}
                    </span>
                    <span>
                      {text("discountPercent")}: {plan.discountPercent}%
                    </span>
                    <span>
                      {text("coveredChildren")}: {plan.coveredChildren}
                    </span>
                    <span>
                      {text("usageLimit")}: {plan.usageLimit ?? "∞"}
                    </span>
                  </div>
                  <div className="plan-actions">
                    <Button
                      kind="secondary"
                      onClick={() =>
                        setEditing({
                          ...plan,
                          price: moneyMajorString(plan.priceMinor, plan.currency),
                        })
                      }
                    >
                      {text("edit")}
                    </Button>
                    <Button kind="quiet" disabled={!enabled} onClick={() => void togglePlan(plan)}>
                      {text(plan.active ? "deactivate" : "activate")}
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </Card>
      )}

      {editing && (
        <Card className="edit-plan-card">
          <SectionTitle
            extra={
              <Button kind="quiet" onClick={() => setEditing(null)}>
                {text("cancel")}
              </Button>
            }
          >
            {text("edit")} · {editing.name}
          </SectionTitle>
          <form className="form-grid" onSubmit={editPlan}>
            <Field label={text("plan")}>
              <Input
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                maxLength={191}
                required
              />
            </Field>
            <Field label={text("description")}>
              <Input
                value={editing.description || ""}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                maxLength={1000}
              />
            </Field>
            <Field label={`${text("price")} (${editing.currency})`}>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={editing.price}
                onChange={(e) => setEditing({ ...editing, price: e.target.value })}
              />
            </Field>
            <Field label={text("currency")}>
              <Input
                value={editing.currency}
                onChange={(e) => setEditing({ ...editing, currency: e.target.value.toUpperCase() })}
                maxLength={3}
                pattern="[A-Z]{3}"
              />
            </Field>
            <Field label={text("validityDays")}>
              <Input
                type="number"
                min="1"
                max="3650"
                value={editing.validityDays}
                onChange={(e) => setEditing({ ...editing, validityDays: e.target.value })}
              />
            </Field>
            <Field label={text("discountPercent")}>
              <Input
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={editing.discountPercent}
                onChange={(e) => setEditing({ ...editing, discountPercent: e.target.value })}
              />
            </Field>
            <Field label={text("coveredChildren")}>
              <Input
                type="number"
                min="1"
                max="20"
                value={editing.coveredChildren}
                onChange={(e) => setEditing({ ...editing, coveredChildren: e.target.value })}
              />
            </Field>
            <Field label={text("usageLimit")}>
              <Input
                type="number"
                min="1"
                max="100000"
                value={editing.usageLimit ?? ""}
                onChange={(e) => setEditing({ ...editing, usageLimit: e.target.value })}
              />
            </Field>
            <Button type="submit" loading={busy}>
              {text("save")}
            </Button>
          </form>
        </Card>
      )}

      {/* Selected Member Official Card Modal */}
      {selectedMember && (
        <div className="modal-backdrop">
          <section
            className="modal-card"
            style={{ width: "min(780px, 100%)" }}
            role="dialog"
            aria-modal="true"
          >
            <div className="modal-heading">
              <h2>
                {lang === "ar" ? "بطاقة العضوية الرسمية" : "Official Membership Card"} ·{" "}
                {selectedMember.memberCode || "—"}
              </h2>
              <Button kind="quiet" onClick={() => setSelectedMember(null)}>
                <X size={16} />
              </Button>
            </div>
            <div className="kids-top-split" style={{ alignItems: "center" }}>
              <MembershipCardPreview
                childName={editChildName || selectedMember.childName || selectedMember.customerName}
                childAge={editChildAge || selectedMember.childAge}
                parentName={
                  editParentName || selectedMember.parentName || selectedMember.customerName
                }
                parentPhone={editParentPhone || selectedMember.parentPhone}
                memberCode={selectedMember.memberCode}
                photoUrl={selectedMember.photoUrl}
                planName={selectedMember.planName}
                discountPercent={selectedMember.planSnapshot?.discountPercent}
                remainingUses={
                  selectedMember.usageLimit != null
                    ? `${selectedMember.usesCount}/${selectedMember.usageLimit}`
                    : "ACTIVE"
                }
                expiresAt={selectedMember.expiresAt}
                lang={lang}
              />
              <form className="stack" onSubmit={saveMemberCard}>
                <Field label={lang === "ar" ? "اسم الطفل" : "Child Name"}>
                  <Input
                    value={editChildName}
                    onChange={(e) => setEditChildName(e.target.value)}
                    required
                  />
                </Field>
                <Field label={lang === "ar" ? "عمر الطفل" : "Child Age"}>
                  <Input
                    type="number"
                    min="0"
                    max="120"
                    value={editChildAge}
                    onChange={(e) => setEditChildAge(e.target.value)}
                  />
                </Field>
                <Field label={lang === "ar" ? "اسم ولي الأمر" : "Parent Name"}>
                  <Input
                    value={editParentName}
                    onChange={(e) => setEditParentName(e.target.value)}
                    required
                  />
                </Field>
                <Field label={lang === "ar" ? "هاتف ولي الأمر" : "Parent Phone"}>
                  <Input
                    value={editParentPhone}
                    onChange={(e) => setEditParentPhone(e.target.value)}
                  />
                </Field>
                <div className="inline-actions">
                  <Button type="submit" loading={busy}>
                    <Save size={15} />
                    {text("save")}
                  </Button>
                  <Button type="button" kind="secondary" onClick={() => printCard(selectedMember)}>
                    <Printer size={15} />
                    {text("print")}
                  </Button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}

      {/* Searchable Memberships Directory + Customers */}
      <Card className="form-card">
        <div className="table-heading">
          <SectionTitle>
            <CircleUserRound size={17} />
            {lang === "ar"
              ? "دليل العملاء والبطاقات (البحث بالكود / الطفل / الهاتف)"
              : "Customers & Membership Directory (Search Code / Child / Phone)"}
          </SectionTitle>
          <label className="search-control">
            <Search size={16} />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={
                lang === "ar"
                  ? "ابحث بكود PP-XXXXXX أو الاسم أو الهاتف…"
                  : "Search PP-XXXXXX, child, parent, phone…"
              }
            />
          </label>
        </div>

        <form className="customer-create" onSubmit={addCustomer}>
          <Field label={text("name")}>
            <Input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              maxLength={191}
              required
            />
          </Field>
          <Field label={text("phone")}>
            <Input
              type="tel"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              maxLength={40}
            />
          </Field>
          <Field label="Email">
            <Input
              type="email"
              value={customerEmail}
              onChange={(e) => setCustomerEmail(e.target.value)}
              maxLength={254}
            />
          </Field>
          <Field label={text("notes")}>
            <Input
              value={customerNotes}
              onChange={(e) => setCustomerNotes(e.target.value)}
              maxLength={1000}
            />
          </Field>
          <Button type="submit" loading={busy}>
            <UserPlus size={15} />
            {lang === "ar" ? "إضافة عميل" : "Add customer"}
          </Button>
        </form>

        <div className="membership-summary">
          <Badge kind="info">
            {customers.length} {lang === "ar" ? "عميل" : "customers"}
          </Badge>
          <Badge kind="success">
            {
              memberships.filter(
                (x: any) => x.status === "active" && new Date(x.expiresAt).getTime() > Date.now(),
              ).length
            }{" "}
            {lang === "ar" ? "عضوية سارية" : "currently eligible"}
          </Badge>
          <Badge kind="neutral">
            {memberships.length} {lang === "ar" ? "بطاقة مسجلة" : "cards"}
          </Badge>
        </div>

        {filteredMembers.length === 0 ? (
          <EmptyState
            title={lang === "ar" ? "لا توجد عضويات مطابقة" : "No matching memberships"}
            detail={
              lang === "ar"
                ? "ابحث بكود العضوية أو اسم الطفل أو رقم ولي الأمر."
                : "Search by PP code, child name, parent, or phone."
            }
          />
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <th>{lang === "ar" ? "الكود" : "Code"}</th>
                <th>{lang === "ar" ? "الطفل" : "Child"}</th>
                <th>{lang === "ar" ? "ولي الأمر" : "Parent / Phone"}</th>
                <th>{text("plan")}</th>
                <th>{lang === "ar" ? "انتهاء" : "Expires"}</th>
                <th>{text("status")}</th>
                <th>{text("usageLimit")}</th>
                <th>{text("action")}</th>
              </tr>
            </thead>
            <tbody>
              {filteredMembers.map((m: any) => {
                const expired = new Date(m.expiresAt).getTime() <= Date.now();
                return (
                  <tr key={m.id}>
                    <td>
                      <Badge kind="info">{m.memberCode || "—"}</Badge>
                    </td>
                    <td>
                      <div className="inline-actions" style={{ gap: "6px" }}>
                        {m.photoUrl && (
                          <img
                            src={m.photoUrl}
                            alt=""
                            style={{
                              width: "28px",
                              height: "28px",
                              borderRadius: "50%",
                              objectFit: "cover",
                            }}
                          />
                        )}
                        <strong>{m.childName || m.customerName}</strong>
                        {m.childAge != null && <small>({m.childAge}y)</small>}
                      </div>
                    </td>
                    <td>
                      {m.parentName || m.customerName}
                      {m.parentPhone ? ` · ${m.parentPhone}` : ""}
                    </td>
                    <td>{m.planName}</td>
                    <td>{formatDate(m.expiresAt, lang)}</td>
                    <td>
                      <Badge
                        kind={expired ? "warning" : m.status === "active" ? "success" : "neutral"}
                      >
                        {expired ? (lang === "ar" ? "منتهية" : "expired") : m.status}
                      </Badge>
                    </td>
                    <td>
                      {m.usesCount} / {m.usageLimit ?? "∞"}
                    </td>
                    <td>
                      <div className="inline-actions">
                        <Button kind="quiet" onClick={() => selectMemberForCard(m)}>
                          <Pencil size={13} />
                          {lang === "ar" ? "البطاقة" : "Card"}
                        </Button>
                        <Button kind="quiet" onClick={() => printCard(m)}>
                          <Printer size={13} />
                        </Button>
                        {manager &&
                          enabled &&
                          (confirmStatusId?.id === m.id ? (
                            <>
                              <Button
                                kind="danger"
                                disabled={busy}
                                onClick={() => void updateStatus(m, confirmStatusId!.next)}
                              >
                                {lang === "ar" ? "تأكيد" : "Confirm"}
                              </Button>
                              <Button kind="quiet" onClick={() => setConfirmStatusId(null)}>
                                {text("cancel")}
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                kind="quiet"
                                disabled={busy}
                                onClick={() =>
                                  void updateStatus(
                                    m,
                                    m.status === "suspended" ? "active" : "suspended",
                                  )
                                }
                              >
                                {m.status === "suspended" ? text("activate") : text("deactivate")}
                              </Button>
                              {m.status !== "cancelled" && (
                                <Button
                                  kind="danger"
                                  disabled={busy}
                                  onClick={() => void updateStatus(m, "cancelled")}
                                >
                                  {lang === "ar" ? "إلغاء" : "Cancel"}
                                </Button>
                              )}
                            </>
                          ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
