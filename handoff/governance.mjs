import { id, object, page, requireThat, scopedRow, utc } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';
import { passState } from './passes.mjs';

const operations = `SELECT p.*,u.id AS used,u.at AS used_at,r.id AS response,d.at AS signed_at,
  s.disclosure,s.credential,q.subject,e.closure FROM handoff p
  JOIN decision d ON d.id=p.decision JOIN session s ON s.id=d.session
  JOIN disclosure q ON q.id=s.disclosure JOIN enrollment e ON e.id=s.credential
  LEFT JOIN use_record u ON u.handoff=p.id LEFT JOIN response r ON r.used=u.id`;

function removeExpired(db, ctx, available) {
  const changed = [];
  for (const row of available) {
    const result = db.put(`UPDATE session SET closed_at=deadline,closing='到期'
      WHERE id=? AND closed_at IS NULL AND deadline<=?`, row.id, ctx.now);
    if (result.changes) changed.push(row.id);
  }
  return changed;
}

export function reconcileMeetings(db, raw, ctx) {
  object(raw, ['kind'], ['after', 'limit']);
  const operator = db.operator(ctx.actor, ['checker']);
  const { after, limit } = page(raw);
  const items = db.all(`SELECT s.id FROM session s JOIN disclosure d ON d.id=s.disclosure
    WHERE d.outlet=? AND s.id>? AND s.deadline<=? AND s.closed_at IS NULL ORDER BY s.id LIMIT ?`,
  operator.outlet, after, ctx.now, limit + 1);
  const closed = removeExpired(db, ctx, items.slice(0, limit));
  return { office: operator.outlet, closed, next: items.length > limit ? items[limit - 1].id : null };
}

export function incidentScope(db, raw, ctx) {
  object(raw, ['office'], ['credential', 'disclosure', 'after', 'limit']);
  const office = lookup(db, 'outlet', raw.office);
  const operator = db.operator(ctx.actor, ['checker', 'auditor']);
  requireThat(operator.role === 'auditor' || operator.outlet === office.id, 'operator_scope', '无该办理点处置查验权');
  const credential = raw.credential === undefined ? null : id(raw.credential);
  const sheet = raw.disclosure === undefined ? null : id(raw.disclosure);
  if (credential) {
    requireThat(lookup(db, 'enrollment', credential).outlet === office.id, 'operator_scope', '凭据不在该办理点');
  }
  if (sheet) {
    requireThat(lookup(db, 'disclosure', sheet).outlet === office.id, 'operator_scope', '说明不在该办理点');
  }
  const { after, limit } = page(raw);
  const rows = db.all(operations + ` WHERE p.outlet=? AND p.id>? AND p.voided_at IS NOT NULL
    AND (? IS NULL OR s.credential=?) AND (? IS NULL OR s.disclosure=?) ORDER BY p.id LIMIT ?`,
  office.id, after, credential, credential, sheet, sheet, limit + 1);
  return { office: office.id, ...scopedRow(rows, limit, (row) => ({
    pass: row.id, disclosure: row.disclosure, credential: row.credential, signed: utc(row.signed_at),
    ceased: utc(row.voided_at), reason: row.void_reason, use: row.used,
    state: row.response ? 'handled' : passState(row, row.used ? { id: row.used } : null, ctx.now),
  })) };
}
