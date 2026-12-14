import { ScrollText } from 'lucide-react';
import { Badge, Card, EmptyState, PageHeader, SectionTitle, TableWrap, formatDate } from './components.js';
import type { ViewProps } from './types.js';

export function AuditView({ data, lang, text, globalSearch = '' }: ViewProps) {
  const q = globalSearch.trim().toLowerCase();
  const entries = (data.audit || []).filter((entry: any) =>
    !q || `${entry.actorName || ''} ${entry.actorEmail || ''} ${entry.action || ''} ${entry.entity || ''} ${entry.entityId || ''}`.toLowerCase().includes(q),
  );
  return <div className="view-stack">
    <PageHeader title={text('auditLog')} subtitle={text('auditSummary')} action={<Badge kind="info">{entries.length} · {lang === 'ar' ? 'أحدث السجلات' : 'latest records'}</Badge>}/>
    <Card>
      <SectionTitle><ScrollText size={17}/>{text('auditLog')}</SectionTitle>
      {entries.length === 0 ? <EmptyState title={text('auditEmpty')}/> : <TableWrap>
        <thead><tr><th>{text('createdAt')}</th><th>{text('actor')}</th><th>{text('action')}</th><th>{text('entity')}</th></tr></thead>
        <tbody>{entries.map((entry: any) => <tr key={entry.id}>
          <td>{formatDate(entry.createdAt, lang)}</td>
          <td>{entry.actorName || entry.actorEmail || entry.actorId}</td>
          <td><Badge kind="neutral">{entry.action}</Badge></td>
          <td><span>{entry.entity}</span>{entry.entityId ? <small className="audit-entity-id">{entry.entityId}</small> : null}</td>
        </tr>)}</tbody>
      </TableWrap>}
    </Card>
  </div>;
}

