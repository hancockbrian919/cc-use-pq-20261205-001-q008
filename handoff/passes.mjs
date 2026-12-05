import { canonical, digest, hash, id, object, requireThat, time, utc, within } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';
import { verifyDecision } from '../meeting/decisions.mjs';
import { usableDisclosure } from '../terms/disclosures.mjs';

export function preparePass(db, raw, ctx) {
  object(raw, ['kind', 'decision', 'until']);
  const decision = lookup(db, 'decision', raw.decision);
  const scene = verifyDecision(db, decision);
  db.operator(ctx.actor, ['checker'], scene.sheet.outlet);
  requireThat(ctx.actor !== scene.row.officer && decision.verdict === 'confirmed' && decision.restricted_at === null,
    'pass_decision', '必须有独立且可用的本人确认');
  usableDisclosure(db, scene.sheet, ctx.now);
  requireThat(scene.key.closure !== 'suspect' && !db.get('SELECT 1 FROM handoff WHERE decision=?', decision.id),
    'pass_decision', '该确认已交接或来源存疑');
  const until = time(raw.until);
  requireThat(ctx.now < until && until <= Math.min(scene.sheet.ends, ctx.now + 24 * 3_600_000),
    'pass_window', '交接到期时间超出允许范围');
  const body = manifest(db, ctx.id, ctx.now, until, decision, scene);
  const seal = hash(body);
  db.put(`INSERT INTO handoff (id,decision,outlet,officer,issued_at,expires,packet,seal) VALUES (?,?,?,?,?,?,?,?)`,
    ctx.id, decision.id, scene.sheet.outlet, ctx.actor, ctx.now, until, canonical(body), seal);
  return { pass: ctx.id, seal, body };
}

function manifest(db, id, issue, until, decision, scene) {
  return { desk: db.desk(), pass: id, office: scene.sheet.outlet, disclosure: scene.sheet.id, terms: scene.sheet.seal,
    decision: decision.id, key: scene.key.fingerprint, evidence: scene.evidence, receipt: scene.receipt.id,
    viewed: scene.receipt.view_hash, issued: utc(issue), expires: utc(until), use: 'case-review' };
}

export function passState(row, use, now) {
  if (row.voided_at !== null) return use ? 'needs-followup' : 'void';
  if (use) return 'used';
  if (!within(now, row.issued_at, row.expires)) return 'expired';
  return 'available';
}

export function verifyPassPacket(db, row) {
  const decision = lookup(db, 'decision', row.decision);
  const scene = verifyDecision(db, decision);
  const body = manifest(db, row.id, row.issued_at, row.expires, decision, scene);
  requireThat(row.outlet === scene.sheet.outlet && decision.verdict === 'confirmed' && decision.at <= row.issued_at &&
    row.expires <= scene.sheet.ends && hash(body) === row.seal && canonical(body) === row.packet,
  'pass_history', '交接包与历史确认不匹配');
  return { row, decision, scene, body };
}

export function packetView(db, raw, ctx) {
  object(raw, ['pass']);
  const row = lookup(db, 'handoff', raw.pass);
  const actor = db.operator(ctx.actor, ['auditor', 'checker', 'receiver']);
  requireThat(actor.role === 'auditor' || actor.outlet === row.outlet, 'operator_scope', '没有该交接包的权限');
  const found = verifyPassPacket(db, row);
  const use = db.get('SELECT * FROM use_record WHERE handoff=?', row.id);
  const response = use ? db.get('SELECT resolution FROM response WHERE used=?', use.id) : null;
  return { pass: row.id, seal: row.seal, body: found.body,
    state: response?.resolution ?? passState(row, use, ctx.now), reason: row.void_reason };
}

export function verifyPacket(db, raw, ctx) {
  object(raw, ['packet']);
  const packet = object(raw.packet, ['pass', 'seal', 'body']);
  const existing = packetView(db, { pass: id(packet.pass) }, ctx);
  requireThat(digest(packet.seal) === existing.seal && canonical(packet.body) === canonical(existing.body),
    'pass_packet', '提交的交接包不是原签发材料');
  return { pass: existing.pass, authentic: true, state: existing.state, reason: existing.reason };
}
