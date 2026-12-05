import { id, object, page, requireThat, scopedRow, utc, within } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';
import { checkSeal } from './disclosures.mjs';
import { summarizeCosts } from './costs.mjs';

function phase(row, now) {
  if (row.retired_at !== null) return 'retired';
  if (row.replaced_at !== null) return 'replaced';
  if (row.published_at !== null) return within(now, row.starts, row.ends) ? 'current' : 'expired';
  return now < row.ends ? row.review ?? 'proposed' : 'elapsed';
}

function scoped(db, ctx, office) {
  const actor = db.operator(ctx.actor, ['preparer', 'checker', 'auditor']);
  requireThat(actor.role === 'auditor' || actor.outlet === office, 'operator_scope', '没有该网点的费用说明权限');
}

export function disclosureView(db, raw, ctx) {
  object(raw, ['disclosure']);
  const entry = lookup(db, 'disclosure', raw.disclosure);
  scoped(db, ctx, entry.outlet);
  const body = checkSeal(entry);
  return { disclosure: entry.id, seal: entry.seal, body, summary: summarizeCosts(body.costs),
    review: entry.review, checker: entry.checker, stage: phase(entry, ctx.now),
    published: entry.published_at === null ? null : utc(entry.published_at) };
}

export function disclosureHistory(db, raw, ctx) {
  object(raw, ['office', 'holder'], ['after', 'limit']);
  const office = lookup(db, 'outlet', raw.office);
  scoped(db, ctx, office.id);
  const { after, limit } = page(raw);
  const rows = db.all(`SELECT * FROM disclosure WHERE outlet=? AND subject=? AND id>? ORDER BY id LIMIT ?`,
    office.id, id(raw.holder), after, limit + 1);
  return scopedRow(rows, limit, (row) => ({
    disclosure: row.id, previous: row.predecessor, seal: row.seal, stage: phase(row, ctx.now), ends: utc(row.ends),
    published: row.published_at === null ? null : utc(row.published_at), review: row.review,
  }));
}
