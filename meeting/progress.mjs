import { id, object, page, requireThat, scopedRow, utc } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';

function decisionStage(row, at) {
  if (row.verdict) return row.restricted_at === null ? row.verdict : 'restricted';
  if (row.closed_at !== null) return 'closed';
  if (at >= row.deadline) return 'expired';
  if (row.receipt_id !== null) return 'received';
  return row.opened_at !== null ? 'opened' : 'offered';
}

const SELECT = `SELECT s.*,d.subject,d.outlet,d.seal,r.id AS receipt_id,r.at AS received_at,
  x.id AS decision_id,x.verdict,x.restricted_at, p.id AS pass_id,u.id AS use_id
  FROM session s JOIN disclosure d ON d.id=s.disclosure LEFT JOIN receipt r ON r.session=s.id
  LEFT JOIN decision x ON x.session=s.id LEFT JOIN handoff p ON p.decision=x.id
  LEFT JOIN use_record u ON u.handoff=p.id`;

function detail(row, at) {
  return { session: row.id, disclosure: row.disclosure, credential: row.credential,
    officer: row.officer, stage: decisionStage(row, at), seal: row.seal,
    until: utc(row.deadline), opened: row.opened_at === null ? null : utc(row.opened_at),
    received: row.received_at === null ? null : utc(row.received_at),
    receipt: row.receipt_id, decision: row.decision_id, pass: row.pass_id, use: row.use_id,
  };
}

export function meetingProgress(db, raw, ctx) {
  object(raw, ['session']);
  const role = db.operator(ctx.actor, ['explainer', 'checker', 'auditor']);
  const key = lookup(db, 'session', raw.session);
  const row = db.get(SELECT + ' WHERE s.id=?', key.id);
  requireThat(role.role === 'auditor' || (row.outlet === role.outlet &&
    (role.role !== 'explainer' || row.officer === ctx.actor)), 'operator_scope', '没有此会话的查看范围');
  return detail(row, ctx.now);
}

export function officeQueue(db, raw, ctx) {
  object(raw, ['office'], ['holder', 'after', 'limit']);
  const role = db.operator(ctx.actor, ['explainer', 'checker', 'auditor']);
  const office = lookup(db, 'outlet', raw.office);
  requireThat(role.role === 'auditor' || role.outlet === office.id, 'operator_scope', '没有此办理点的查看范围');
  const { after, limit } = page(raw);
  const holder = raw.holder === undefined ? null : id(raw.holder);
  const rows = db.all(SELECT + ` WHERE d.outlet=? AND s.id>? AND (? IS NULL OR d.subject=?)
    AND (?<>'explainer' OR s.officer=?) ORDER BY s.id LIMIT ?`, office.id, after, holder, holder,
  role.role, ctx.actor, limit + 1);
  return scopedRow(rows, limit, (row) => detail(row, ctx.now));
}
