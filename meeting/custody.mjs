import { object, requireThat, utc, within } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';
import { verifyProof } from '../core/proof.mjs';
import { originalIdentity } from '../identity/credentials.mjs';
import { checkSeal } from '../terms/disclosures.mjs';
import { appointment } from './sessions.mjs';
import { originalReceipt } from './receipts.mjs';
import { verifyDecision } from './decisions.mjs';

export function verifyMeeting(db, row) {
  const sheet = lookup(db, 'disclosure', row.disclosure);
  const key = lookup(db, 'enrollment', row.credential);
  checkSeal(sheet);
  originalIdentity(db, key);
  const clerk = db.operator(row.officer, ['explainer'], sheet.outlet);
  requireThat(key.holder === sheet.subject && key.outlet === sheet.outlet && sheet.published_at !== null &&
    within(row.created_at, Math.max(sheet.published_at, sheet.starts, key.accepted_at, key.starts), key.ends) &&
    row.created_at < row.deadline && row.deadline <= Math.min(sheet.ends, key.ends, row.created_at + 30 * 60_000),
  'meeting_history', '发起时的签署人、材料或时效不一致');
  let opened = null;
  if (row.opened_at !== null) {
    requireThat(row.opening !== null && within(row.opened_at, row.created_at, row.deadline) &&
      (row.closed_at === null || row.opened_at <= row.closed_at) &&
      (sheet.replaced_at === null || row.opened_at <= sheet.replaced_at) &&
      (sheet.retired_at === null || row.opened_at <= sheet.retired_at) &&
      (key.closed_at === null || row.opened_at <= key.closed_at),
    'meeting_history', '现场应答的原有效期不一致');
    opened = verifyProof(JSON.parse(row.opening), 'open', appointment(db, row, sheet, key), key.public_key);
  } else {
    requireThat(row.opening === null, 'meeting_history', '没有应答事件却存在应答材料');
  }
  const review = db.get('SELECT * FROM receipt WHERE session=?', row.id);
  if (review) {
    requireThat(opened && (sheet.replaced_at === null || review.at <= sheet.replaced_at) &&
      (sheet.retired_at === null || review.at <= sheet.retired_at) && (key.closed_at === null || review.at <= key.closed_at),
    'meeting_history', '领取发生时的有效资格不一致');
  }
  const delivered = review ? originalReceipt(db, row, sheet, key, review) : null;
  const decision = db.get('SELECT * FROM decision WHERE session=?', row.id);
  const approved = decision ? verifyDecision(db, decision).evidence : null;
  return { sheet, key, clerk, review, decision, opened, delivered, approved };
}

export function meetingCustody(db, raw, ctx) {
  object(raw, ['session']);
  db.operator(ctx.actor, ['auditor']);
  const row = lookup(db, 'session', raw.session);
  const evidence = verifyMeeting(db, row);
  return { session: row.id, office: evidence.sheet.outlet, prepared: utc(row.created_at), due: utc(row.deadline),
    officer: evidence.clerk.id, identity: evidence.key.fingerprint,
    disclosure: evidence.sheet.id, seal: evidence.sheet.seal, challengeProof: evidence.opened,
    receipt: evidence.review ? { receipt: evidence.review.id, at: utc(evidence.review.at), proof: evidence.delivered } : null,
    decision: evidence.decision ? { decision: evidence.decision.id, at: utc(evidence.decision.at),
      verdict: evidence.decision.verdict, proof: evidence.approved } : null };
}
