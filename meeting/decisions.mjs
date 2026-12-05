import { canonical, choose, object, requireThat, utc, within } from '../core/input.mjs';
import { verifyProof } from '../core/proof.mjs';
import { lookup } from '../core/db.mjs';
import { originalIdentity } from '../identity/credentials.mjs';
import { checkSeal } from '../terms/disclosures.mjs';
import { appointment, currentSession } from './sessions.mjs';
import { originalReceipt } from './receipts.mjs';

export function decisionMaterial(db, session, sheet, key, receipt, id, verdict) {
  return { ...appointment(db, session, sheet, key), request: id,
    receipt: receipt.id, viewed: receipt.view_hash, verdict,
    acknowledgement: 'disclosure-only' };
}

export function decide(db, raw, ctx) {
  object(raw, ['kind', 'session', 'receipt', 'verdict', 'proof']);
  const { row, sheet, key } = currentSession(db, raw.session, ctx, 'opened');
  const receipt = lookup(db, 'receipt', raw.receipt);
  requireThat(receipt.session === row.id, 'decision_scope', '须引用本会话的实际领取回证');
  const verdict = choose(raw.verdict, ['confirmed', 'declined']);
  const expected = decisionMaterial(db, row, sheet, key, receipt, ctx.id, verdict);
  const proof = verifyProof(raw.proof, 'decide', expected, key.public_key);
  db.put(`INSERT INTO decision (id,session,receipt,at,verdict,proof) VALUES (?,?,?,?,?,?)`,
    ctx.id, row.id, receipt.id, ctx.now, verdict, canonical(raw.proof));
  db.put('UPDATE session SET closed_at=?,closing=? WHERE id=?', ctx.now, verdict, row.id);
  return { decision: ctx.id, session: row.id, verdict, proof };
}

export function verifyDecision(db, decision) {
  const row = lookup(db, 'session', decision.session);
  const sheet = lookup(db, 'disclosure', row.disclosure);
  const key = lookup(db, 'enrollment', row.credential);
  const receipt = lookup(db, 'receipt', decision.receipt);
  requireThat(row.opened_at !== null && sheet.published_at !== null && key.accepted_at !== null &&
    sheet.outlet === key.outlet && sheet.subject === key.holder &&
    within(row.opened_at, Math.max(row.created_at, key.starts, key.accepted_at, sheet.published_at), row.deadline) &&
    within(decision.at, receipt.at, Math.min(row.deadline, sheet.ends, key.ends)) &&
    (key.closed_at === null || decision.at <= key.closed_at) &&
    (sheet.replaced_at === null || decision.at <= sheet.replaced_at) &&
    (sheet.retired_at === null || decision.at <= sheet.retired_at) &&
    row.closed_at === decision.at && row.closing === decision.verdict,
  'decision_history', '原签署与说明、授权或会话时间不符');
  checkSeal(sheet);
  originalIdentity(db, key);
  verifyProof(JSON.parse(row.opening), 'open', appointment(db, row, sheet, key), key.public_key);
  const delivered = originalReceipt(db, row, sheet, key, receipt);
  const expected = decisionMaterial(db, row, sheet, key, receipt, decision.id, decision.verdict);
  const evidence = verifyProof(JSON.parse(decision.proof), 'decide', expected, key.public_key);
  return { row, sheet, key, receipt, evidence, delivered };
}

export function decisionView(db, raw, ctx) {
  object(raw, ['decision']);
  const operator = db.operator(ctx.actor, ['auditor', 'checker', 'receiver', 'explainer']);
  const decision = lookup(db, 'decision', raw.decision);
  const scene = verifyDecision(db, decision);
  requireThat(operator.role === 'auditor' || operator.outlet === scene.sheet.outlet,
    'operator_scope', '没有此签署决定的核验权限');
  return { decision: decision.id, disclosure: scene.sheet.id, credential: scene.key.id, at: utc(decision.at),
    receipt: scene.receipt.id, verdict: decision.verdict, evidence: scene.evidence, authentic: true,
    restricted: decision.restricted_at !== null, reason: decision.reason };
}
