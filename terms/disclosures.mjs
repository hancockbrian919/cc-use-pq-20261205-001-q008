import { canonical, choose, digest, hash, id, object, requireThat, time, utc, within, word } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';
import { prepareCosts, summarizeCosts } from './costs.mjs';

export function scopeOf(row) {
  const costs = JSON.parse(row.component);
  return { office: row.outlet, holder: row.subject, starts: utc(row.starts), ends: utc(row.ends),
    previous: row.predecessor, costs };
}

export function checkSeal(row) {
  const body = scopeOf(row);
  requireThat(hash(body) === row.seal && canonical(prepareCosts(body.costs)) === canonical(body.costs),
    'disclosure_integrity', '实际费用说明与冻结件不符');
  return body;
}

export function currentDisclosure(db, office, holder) {
  return db.get(`SELECT * FROM disclosure WHERE outlet=? AND subject=? AND published_at IS NOT NULL
    AND replaced_at IS NULL AND retired_at IS NULL`, office, holder);
}

export function startDisclosure(db, raw, ctx) {
  object(raw, ['kind', 'holder', 'starts', 'ends', 'previous', 'costs']);
  const role = db.operator(ctx.actor, ['preparer']);
  const subject = id(raw.holder);
  requireThat(db.get(`SELECT 1 FROM enrollment WHERE outlet=? AND holder=? AND decision='accepted'`, role.outlet, subject),
    'disclosure_subject', '办理点无此经核的签署人');
  const prior = currentDisclosure(db, role.outlet, subject);
  const last = prior ?? db.get(`SELECT * FROM disclosure WHERE outlet=? AND subject=? AND published_at IS NOT NULL
    ORDER BY rowid DESC LIMIT 1`, role.outlet, subject);
  requireThat(raw.previous === (last?.id ?? null), 'disclosure_lineage', '费用说明须指向本客户最近一次正式说明');
  const starts = time(raw.starts);
  const ends = time(raw.ends);
  requireThat(ctx.now <= starts && starts < ends && ends - starts <= 30 * 86_400_000,
    'disclosure_window', '费用说明的期限不合规');
  const costs = prepareCosts(raw.costs);
  const component = canonical(costs);
  const row = { id: ctx.id, subject, outlet: role.outlet, starts, ends, predecessor: last?.id ?? null, component };
  const seal = hash(scopeOf(row));
  db.put(`INSERT INTO disclosure (id,outlet,subject,predecessor,component,seal,starts,ends,created_at,preparer)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, row.id, row.outlet, subject, row.predecessor, component, seal, starts, ends, ctx.now, ctx.actor);
  return { disclosure: row.id, seal, summary: summarizeCosts(costs) };
}

export function reviewDisclosure(db, raw, ctx) {
  object(raw, ['kind', 'disclosure', 'seal', 'decision', 'note']);
  const row = lookup(db, 'disclosure', raw.disclosure);
  db.operator(ctx.actor, ['checker'], row.outlet);
  requireThat(row.review === null && ctx.actor !== row.preparer && row.seal === digest(raw.seal) && ctx.now < row.ends,
    'disclosure_review', '须独立审核有效的原费用说明');
  checkSeal(row);
  const decision = choose(raw.decision, ['approved', 'returned']);
  db.put('UPDATE disclosure SET checker=?,reviewed_at=?,review=?,review_note=? WHERE id=?',
    ctx.actor, ctx.now, decision, word(raw.note), row.id);
  return { disclosure: row.id, review: decision };
}

export function publishDisclosure(db, raw, ctx) {
  const row = lookup(db, 'disclosure', raw.disclosure);
  db.operator(ctx.actor, ['preparer'], row.outlet);
  requireThat(row.published_at === null && row.preparer === ctx.actor && row.review === 'approved' &&
    within(ctx.now, row.starts, row.ends), 'disclosure_publish', '该件没有独立批准或已不在可发布窗口');
  const current = currentDisclosure(db, row.outlet, row.subject);
  const last = current ?? db.get(`SELECT * FROM disclosure WHERE outlet=? AND subject=? AND published_at IS NOT NULL
    ORDER BY rowid DESC LIMIT 1`, row.outlet, row.subject);
  requireThat((last?.id ?? null) === row.predecessor, 'disclosure_lineage', '待发版本所依据的旧件已改变');
  checkSeal(row);
  if (current) db.put('UPDATE disclosure SET replaced_at=? WHERE id=?', ctx.now, current.id);
  db.put('UPDATE disclosure SET published_at=? WHERE id=?', ctx.now, row.id);
  return row;
}

export function usableDisclosure(db, row, now) {
  requireThat(row.published_at !== null && within(now, Math.max(row.starts, row.published_at), row.ends) &&
    row.replaced_at === null && row.retired_at === null, 'disclosure_inactive', '费用说明当前未生效或已停止使用');
  return checkSeal(row);
}

export function retireDisclosure(db, raw, ctx) {
  const row = lookup(db, 'disclosure', raw.disclosure);
  db.operator(ctx.actor, ['checker'], row.outlet);
  requireThat(row.published_at !== null && row.replaced_at === null && row.retired_at === null,
    'disclosure_inactive', '只有在册发布件可以停止');
  db.put('UPDATE disclosure SET retired_at=?,retirement=? WHERE id=?', ctx.now, word(raw.reason), row.id);
  return row;
}
