import { choose, digest, object, page, requireThat, scopedRow, utc, word } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';
import { passState, verifyPassPacket } from './passes.mjs';

export function takePass(db, raw, ctx) {
  object(raw, ['kind', 'pass', 'seal', 'purpose']);
  const pass = lookup(db, 'handoff', raw.pass);
  db.operator(ctx.actor, ['receiver'], pass.outlet);
  const use = db.get('SELECT * FROM use_record WHERE handoff=?', pass.id);
  requireThat(passState(pass, use, ctx.now) === 'available' && digest(raw.seal) === pass.seal,
    'pass_use', '此交接包不可兑现或不匹配');
  verifyPassPacket(db, pass);
  const purpose = choose(raw.purpose, ['file-review', 'assistance-desk']);
  db.put('INSERT INTO use_record VALUES (?,?,?,?,?)', ctx.id, pass.id, ctx.actor, ctx.now, purpose);
  return { use: ctx.id, pass: pass.id, purpose, received: utc(ctx.now) };
}

function directSuccessor(db, former, next, at) {
  const source = verifyPassPacket(db, former);
  const replacement = verifyPassPacket(db, next);
  return replacement.scene.sheet.predecessor === source.scene.sheet.id &&
    source.scene.sheet.subject === replacement.scene.sheet.subject &&
    source.scene.sheet.outlet === replacement.scene.sheet.outlet && next.voided_at === null &&
    replacement.scene.sheet.retired_at === null && replacement.scene.sheet.replaced_at === null &&
    at < replacement.scene.sheet.ends;
}

export function handleUsed(db, raw, ctx) {
  object(raw, ['kind', 'use', 'resolution', 'successor', 'note']);
  const used = lookup(db, 'use_record', raw.use);
  const pass = lookup(db, 'handoff', used.handoff);
  db.operator(ctx.actor, ['receiver'], pass.outlet);
  requireThat(ctx.actor === used.officer && pass.voided_at !== null && !db.get('SELECT 1 FROM response WHERE used=?', used.id),
    'use_response', '只有原经办人能处理待跟进的实际使用');
  const resolution = choose(raw.resolution, ['removed', 'replaced']);
  if (resolution === 'replaced') {
    const next = lookup(db, 'use_record', raw.successor);
    requireThat(next.officer === ctx.actor && next.purpose === used.purpose &&
      directSuccessor(db, pass, lookup(db, 'handoff', next.handoff), ctx.now),
    'use_successor', '须先以同一用途实际收录适用的直属后续交接件');
  } else {
    requireThat(raw.successor === null, 'use_successor', '撤除不应指定替用件');
  }
  db.put('INSERT INTO response VALUES (?,?,?,?,?,?,?)', ctx.id, used.id, ctx.actor, ctx.now,
    resolution, raw.successor, word(raw.note));
  return { use: used.id, resolution, successor: raw.successor };
}

export function inbox(db, raw, ctx) {
  object(raw, ['office'], ['after', 'limit']);
  const actor = db.operator(ctx.actor, ['receiver', 'auditor']);
  const office = lookup(db, 'outlet', raw.office);
  requireThat(actor.role === 'auditor' || actor.outlet === office.id, 'operator_scope', '没有此网点的使用处置权限');
  const { after, limit } = page(raw);
  const rows = db.all(`SELECT u.*,p.voided_at,p.void_reason,r.resolution,r.successor,r.at AS handled_at FROM use_record u
    JOIN handoff p ON p.id=u.handoff LEFT JOIN response r ON r.used=u.id
    WHERE p.outlet=? AND u.id>? AND (?='auditor' OR u.officer=?) ORDER BY u.id LIMIT ?`,
  office.id, after, actor.role, ctx.actor, limit + 1);
  return scopedRow(rows, limit, (row) => ({ use: row.id, pass: row.handoff, used: utc(row.at), purpose: row.purpose,
    followup: row.voided_at !== null && row.resolution === null, reason: row.void_reason,
    response: row.resolution === null ? null : { resolution: row.resolution, successor: row.successor, at: utc(row.handled_at) },
  }));
}
