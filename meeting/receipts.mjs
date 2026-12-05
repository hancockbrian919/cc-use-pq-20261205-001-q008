import { canonical, choose, digest, object, requireThat, utc } from '../core/input.mjs';
import { verifyProof } from '../core/proof.mjs';
import { lookup } from '../core/db.mjs';
import { viewCosts } from '../terms/costs.mjs';
import { appointment, currentSession } from './sessions.mjs';

export function deliveryMaterial(db, row, sheet, key, request, format, viewHash) {
  return { ...appointment(db, row, sheet, key), request, format, viewed: viewHash };
}

export function preview(db, raw, ctx) {
  object(raw, ['session', 'format', 'proof']);
  const { row, sheet, key } = currentSession(db, raw.session, ctx, 'opened');
  const format = choose(raw.format, ['standard', 'read-aloud']);
  verifyProof(raw.proof, 'preview', { ...appointment(db, row, sheet, key), format }, key.public_key);
  const { view, digest: viewed } = viewCosts(JSON.parse(sheet.component), format);
  return { session: row.id, disclosure: sheet.id, seal: sheet.seal, viewed, contents: view };
}

export function signReceipt(db, raw, ctx) {
  object(raw, ['kind', 'session', 'format', 'viewed', 'proof']);
  const { row, sheet, key } = currentSession(db, raw.session, ctx, 'opened');
  requireThat(!db.get('SELECT 1 FROM receipt WHERE session=?', row.id), 'receipt_exists', '该会话已收一份领取回证');
  const { digest: viewed } = viewCosts(JSON.parse(sheet.component), raw.format);
  requireThat(viewed === digest(raw.viewed), 'receipt_contents', '领取的内容与本次说明不符');
  const expected = deliveryMaterial(db, row, sheet, key, ctx.id, raw.format, viewed);
  const proof = verifyProof(raw.proof, 'received', expected, key.public_key);
  db.put('INSERT INTO receipt VALUES (?,?,?,?,?,?)', ctx.id, row.id, ctx.now, canonical(raw.proof), raw.format, viewed);
  return { receipt: ctx.id, viewed, at: utc(ctx.now), proof };
}

export function originalReceipt(db, row, sheet, key, receipt) {
  const { digest } = viewCosts(JSON.parse(sheet.component), receipt.format);
  requireThat(receipt.session === row.id && row.opened_at !== null && row.opened_at <= receipt.at &&
    receipt.at < row.deadline && (row.closed_at === null || receipt.at <= row.closed_at) &&
    receipt.view_hash === digest, 'receipt_history', '领取回证的时间或内容与原会话不符');
  const expected = deliveryMaterial(db, row, sheet, key, receipt.id, receipt.format, digest);
  return verifyProof(JSON.parse(receipt.proof), 'received', expected, key.public_key);
}

export function receiptView(db, raw, ctx) {
  object(raw, ['receipt']);
  const receipt = lookup(db, 'receipt', raw.receipt);
  const row = lookup(db, 'session', receipt.session);
  const sheet = lookup(db, 'disclosure', row.disclosure);
  const key = lookup(db, 'enrollment', row.credential);
  const actor = db.operator(ctx.actor, ['auditor', 'explainer']);
  requireThat(actor.role === 'auditor' || actor.id === row.officer, 'operator_scope', '没有此说明会话的回证权限');
  return { receipt: receipt.id, session: row.id, disclosure: sheet.id, viewed: receipt.view_hash,
    at: utc(receipt.at), proof: originalReceipt(db, row, sheet, key, receipt) };
}
