import { canonical, choose, id, object, requireThat, time, utc, within, word } from '../core/input.mjs';
import { nonce, verifyProof } from '../core/proof.mjs';
import { lookup } from '../core/db.mjs';
import { activeIdentity } from '../identity/credentials.mjs';
import { usableDisclosure } from '../terms/disclosures.mjs';

export function appointment(db, row, sheet, key) {
  return { desk: db.desk(), session: row.id, holder: key.holder, office: sheet.outlet, officer: row.officer,
    credential: key.id, disclosure: sheet.id, seal: sheet.seal, challenge: row.nonce, until: utc(row.deadline) };
}

export function arrange(db, raw, ctx) {
  object(raw, ['kind', 'disclosure', 'credential', 'until']);
  const sheet = lookup(db, 'disclosure', raw.disclosure);
  db.operator(ctx.actor, ['explainer'], sheet.outlet);
  usableDisclosure(db, sheet, ctx.now);
  const key = activeIdentity(db, raw.credential, sheet.outlet, sheet.subject, ctx.now);
  const until = time(raw.until);
  requireThat(ctx.now < until && until <= Math.min(sheet.ends, key.ends, ctx.now + 30 * 60_000),
    'session_window', '说明会话期限超出凭据或说明的有效范围');
  requireThat(!db.get(`SELECT 1 FROM session s WHERE s.disclosure=? AND s.credential=?
    AND s.closed_at IS NULL AND ?<s.deadline`, sheet.id, key.id, ctx.now),
  'session_overlap', '同一身份已有在途说明');
  const row = { id: ctx.id, disclosure: sheet.id, credential: key.id, officer: ctx.actor,
    nonce: nonce(), created_at: ctx.now, deadline: until };
  db.put(`INSERT INTO session (id,disclosure,credential,officer,nonce,created_at,deadline)
    VALUES (?,?,?,?,?,?,?)`, row.id, row.disclosure, row.credential, row.officer, row.nonce, ctx.now, until);
  return appointment(db, row, sheet, key);
}

export function currentSession(db, value, ctx, state) {
  const row = lookup(db, 'session', value);
  requireThat(row.closed_at === null && within(ctx.now, row.created_at, row.deadline) &&
    (state === 'opened' ? row.opened_at !== null : row.opened_at === null),
  'session_inactive', '会话没有相应的现行办理权');
  const sheet = lookup(db, 'disclosure', row.disclosure);
  usableDisclosure(db, sheet, ctx.now);
  const key = activeIdentity(db, row.credential, sheet.outlet, ctx.actor, ctx.now);
  requireThat(key.holder === sheet.subject, 'session_scope', '此凭据未对应该材料本人');
  return { row, sheet, key };
}

export function openSession(db, raw, ctx) {
  object(raw, ['kind', 'session', 'proof']);
  const { row, sheet, key } = currentSession(db, raw.session, ctx, 'arranged');
  const evidence = verifyProof(raw.proof, 'open', appointment(db, row, sheet, key), key.public_key);
  db.put('UPDATE session SET opened_at=?,opening=? WHERE id=?', ctx.now, canonical(raw.proof), row.id);
  return { session: row.id, opened: utc(ctx.now), evidence };
}

export function closeAppointment(db, raw, ctx) {
  object(raw, ['kind', 'session', 'note']);
  const row = lookup(db, 'session', raw.session);
  const sheet = lookup(db, 'disclosure', row.disclosure);
  db.operator(ctx.actor, ['explainer'], sheet.outlet);
  requireThat(row.officer === ctx.actor && row.closed_at === null && ctx.now < row.deadline,
    'session_inactive', '只有原经办人能够关闭在途会话');
  db.put('UPDATE session SET closed_at=?,closing=? WHERE id=?', ctx.now, word(raw.note), row.id);
  return { session: row.id, closed: true };
}

export function blockSessions(db, scope, value, now, reason) {
  const column = scope === 'sheet' ? 'disclosure' : 'credential';
  const rows = db.all(`SELECT id FROM session WHERE ${column}=? AND closed_at IS NULL AND deadline>? ORDER BY id`,
    id(value), now);
  db.put(`UPDATE session SET closed_at=?,closing=? WHERE ${column}=? AND closed_at IS NULL AND deadline>?`,
    now, reason, value, now);
  return rows.map(({ id: key }) => key);
}
