import { id, object, page, requireThat, scopedRow, utc } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';
import { passState, verifyPassPacket } from './passes.mjs';

function permitted(db, actor, outlet) {
  const row = db.operator(actor, ['auditor', 'checker', 'receiver']);
  requireThat(row.role === 'auditor' || row.outlet === outlet, 'operator_scope', '没有此交接范围的权限');
  return row;
}

function handoffStatus(row, at) {
  const liveState = passState(row, row.used ? { id: row.used } : null, at);
  if (!row.resolution) return liveState;
  return row.resolution === 'removed' ? 'removed' : 'replaced';
}

export function pendingPasses(db, raw, ctx) {
  object(raw, ['office'], ['after', 'limit']);
  const office = lookup(db, 'outlet', raw.office);
  permitted(db, ctx.actor, office.id);
  const { after, limit } = page(raw);
  const rows = db.all(`SELECT p.id,p.seal,p.expires,s.disclosure FROM handoff p JOIN decision d ON d.id=p.decision
    JOIN session s ON s.id=d.session LEFT JOIN use_record u ON p.id=u.handoff
    WHERE p.outlet=? AND p.id>? AND p.voided_at IS NULL AND u.id IS NULL AND p.issued_at<=? AND p.expires>?
    ORDER BY p.id LIMIT ?`, office.id, after, ctx.now, ctx.now, limit + 1);
  return scopedRow(rows, limit, (row) => ({
    pass: row.id, seal: row.seal, disclosure: row.disclosure, expires: utc(row.expires),
  }));
}

export function fileHistory(db, raw, ctx) {
  object(raw, ['office', 'holder'], ['after', 'limit']);
  const site = lookup(db, 'outlet', raw.office);
  const actor = permitted(db, ctx.actor, site.id);
  const holder = id(raw.holder);
  const { after, limit } = page(raw);
  const rows = db.all(`SELECT p.*,d.restricted_at,s.disclosure,u.id AS used,u.at AS used_at,u.purpose,
    r.resolution,r.successor,r.at AS response_at FROM handoff p
    JOIN decision d ON p.decision=d.id JOIN session s ON s.id=d.session
    JOIN disclosure q ON q.id=s.disclosure LEFT JOIN use_record u ON u.handoff=p.id
    LEFT JOIN response r ON r.used=u.id WHERE p.outlet=? AND q.subject=? AND p.id>?
    AND (?<>'receiver' OR u.officer=? OR u.id IS NULL) ORDER BY p.id LIMIT ?`,
  site.id, holder, after, actor.role, ctx.actor, limit + 1);
  const items = scopedRow(rows, limit, (row) => {
    const proof = verifyPassPacket(db, row);
    return { pass: row.id, decision: row.decision, disclosure: row.disclosure, seal: row.seal,
      status: handoffStatus(row, ctx.now), evidence: proof.scene.evidence, issued: utc(row.issued_at),
      reason: row.void_reason, usage: row.used ? { use: row.used, at: utc(row.used_at), purpose: row.purpose } : null,
      response: row.resolution ? { resolution: row.resolution, successor: row.successor, at: utc(row.response_at) } : null };
  });
  return { office: site.id, holder, ...items };
}
