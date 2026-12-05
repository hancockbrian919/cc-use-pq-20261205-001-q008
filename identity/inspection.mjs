import { id, object, requireThat, utc } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';
import { originalIdentity } from './credentials.mjs';

export function inspectCredential(db, raw, ctx) {
  object(raw, ['credential']);
  db.operator(ctx.actor, ['auditor', 'supervisor']);
  const row = lookup(db, 'enrollment', raw.credential);
  const evidence = originalIdentity(db, row);
  if (row.predecessor) {
    const prior = lookup(db, 'enrollment', row.predecessor);
    requireThat(prior.holder === row.holder && prior.outlet === row.outlet &&
      prior.closed_at !== null && prior.closed_at <= row.accepted_at, 'identity_history', '原凭据无法承接');
  }
  return { credential: row.id, holder: row.holder, office: row.outlet, evidence, key: row.fingerprint,
    predecessor: row.predecessor, verified: true, accepted: utc(row.accepted_at),
    closes: row.closed_at === null ? null : utc(row.closed_at), closure: row.closure };
}

export function credentialList(db, raw, ctx) {
  object(raw, ['holder']);
  db.operator(ctx.actor, ['registrar', 'supervisor', 'auditor']);
  const rows = db.all('SELECT * FROM enrollment WHERE holder=? ORDER BY rowid', id(raw.holder));
  return rows.map((row) => ({
    credential: row.id, office: row.outlet, stage: row.decision ?? 'proposed',
    proofFiled: row.proof !== null, starts: utc(row.starts), ends: utc(row.ends),
    closed: row.closure, predecessor: row.predecessor,
  }));
}
