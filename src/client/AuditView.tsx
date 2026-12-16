import { useState } from "react";
import { PenLine, Search } from "lucide-react";
import {
  Badge,
  Card,
  EmptyState,
  Input,
  PageHeader,
  SectionTitle,
  TableWrap,
  formatDate,
} from "./components.js";
import type { ViewProps } from "./types.js";

function summarizeChange(val: unknown): string {
  if (val == null || val === "") return "—";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean")
    return String(val);
  try {
    const entries = Object.entries(val as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null && v !== "")
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
    return entries.length ? entries.join(" · ") : "—";
  } catch {
    return "—";
  }
}

export function AuditView({ data, lang, text, globalSearch = "" }: ViewProps) {
  const [localQuery, setLocalQuery] = useState("");
  const q = (localQuery || globalSearch).trim().toLowerCase();
  const entries = (data.audit || []).filter(
    (entry: any) =>
      !q ||
      `${entry.actorName || ""} ${entry.actorEmail || ""} ${entry.action || ""} ${entry.entity || ""} ${entry.entityId || ""} ${summarizeChange(entry.before)} ${summarizeChange(entry.after)}`
        .toLowerCase()
        .includes(q),
  );

  return (
    <div className="view-stack">
      <PageHeader
        title={text("auditLog")}
        subtitle={text("auditSummary")}
        action={
          <Badge kind="info">
            {entries.length} · {lang === "ar" ? "أحدث السجلات" : "latest records"}
          </Badge>
        }
      />
      <Card>
        <SectionTitle
          extra={
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 220 }}>
              <Search size={15} style={{ color: "var(--muted)" }} />
              <Input
                value={localQuery}
                onChange={(e) => setLocalQuery(e.target.value)}
                placeholder={
                  lang === "ar"
                    ? "بحث في السجل أو الموظف أو الإجراء…"
                    : "Search actor, action, entity…"
                }
              />
            </div>
          }
        >
          <PenLine size={17} />
          {text("auditLog")}
        </SectionTitle>
        {entries.length === 0 ? (
          <EmptyState title={text("auditEmpty")} />
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <th>{text("createdAt")}</th>
                <th>{text("actor")}</th>
                <th>{text("action")}</th>
                <th>{text("entity")}</th>
                <th>{text("before")}</th>
                <th>{text("after")}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry: any) => (
                <tr key={entry.id}>
                  <td>{formatDate(entry.createdAt, lang)}</td>
                  <td>{entry.actorName || entry.actorEmail || entry.actorId}</td>
                  <td>
                    <Badge kind="neutral">{entry.action}</Badge>
                  </td>
                  <td>
                    <span>{entry.entity}</span>
                    {entry.entityId ? (
                      <small className="audit-entity-id">{entry.entityId}</small>
                    ) : null}
                  </td>
                  <td>
                    <small className="subtle-note">{summarizeChange(entry.before)}</small>
                  </td>
                  <td>
                    <small className="subtle-note">{summarizeChange(entry.after)}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
