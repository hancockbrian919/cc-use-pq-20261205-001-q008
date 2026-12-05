import { object } from '../core/input.mjs';
import { closeIdentity } from '../identity/credentials.mjs';
import { publishDisclosure, retireDisclosure } from '../terms/disclosures.mjs';
import { blockSessions } from '../meeting/sessions.mjs';

function stopConsequences(db, scope, value, ctx, reason) {
  const column = scope === 'sheet' ? 'disclosure' : 'credential';
  const decisions = db.all(`SELECT d.id FROM decision d JOIN session s ON s.id=d.session
    WHERE s.${column}=? AND d.restricted_at IS NULL ORDER BY d.id`, value);
  const passes = [];
  const followup = [];
  for (const decision of decisions) {
    db.put('UPDATE decision SET restricted_at=?,reason=? WHERE id=?', ctx.now, reason, decision.id);
    const pass = db.get('SELECT id FROM handoff WHERE decision=? AND voided_at IS NULL', decision.id);
    if (!pass) continue;
    db.put('UPDATE handoff SET voided_at=?,void_reason=? WHERE id=?', ctx.now, reason, pass.id);
    passes.push(pass.id);
    const used = db.get('SELECT id FROM use_record WHERE handoff=?', pass.id);
    if (used) followup.push(used.id);
  }
  return { decisions: decisions.map((row) => row.id), passes, followup };
}

function stopSheet(db, sheet, ctx, why) {
  return { halted: blockSessions(db, 'sheet', sheet, ctx.now, why), ...stopConsequences(db, 'sheet', sheet, ctx, why) };
}

export function issueSheet(db, raw, ctx) {
  object(raw, ['kind', 'disclosure']);
  const row = publishDisclosure(db, raw, ctx);
  const changed = row.predecessor ? stopSheet(db, row.predecessor, ctx, '已发布后续费用说明') : null;
  return { disclosure: row.id, seal: row.seal, previous: row.predecessor, changed };
}

export function stopPublication(db, raw, ctx) {
  object(raw, ['kind', 'disclosure', 'reason']);
  const row = retireDisclosure(db, raw, ctx);
  return { disclosure: row.id, ...stopSheet(db, row.id, ctx, '费用说明停止使用') };
}

export function stopCredential(db, raw, ctx) {
  object(raw, ['kind', 'credential', 'mode', 'note']);
  const record = closeIdentity(db, raw, ctx);
  const halted = blockSessions(db, 'identity', record.id, ctx.now, '签署凭据停止新办理');
  const affected = raw.mode === 'suspect' ? stopConsequences(db, 'identity', record.id, ctx, '签署凭据来源存疑') :
    { decisions: [], passes: [], followup: [] };
  return { credential: record.id, mode: raw.mode, halted, ...affected };
}
