import { canonical, choose, id, object, requireThat, time, utc, within, word } from '../core/input.mjs';
import { keyDigest, nonce, verifyProof } from '../core/proof.mjs';
import { lookup } from '../core/db.mjs';

const day = 86_400_000;

function previous(db, holder) {
  return db.get(`SELECT * FROM enrollment WHERE holder=? AND decision='accepted'
    ORDER BY decided_at DESC,rowid DESC LIMIT 1`, holder);
}

function enrollmentMaterial(db, row) {
  return { desk: db.desk(), invitation: row.id, holder: row.holder, office: row.outlet, key: row.fingerprint,
    challenge: row.nonce, starts: utc(row.starts), ends: utc(row.ends), expires: utc(row.expires),
    previous: row.predecessor };
}

export function proposeIdentity(db, raw, ctx) {
  object(raw, ['kind', 'holder', 'office', 'publicKey', 'starts', 'ends', 'previous']);
  db.operator(ctx.actor, ['registrar']);
  const holder = id(raw.holder);
  const outlet = lookup(db, 'outlet', raw.office);
  requireThat(!db.get('SELECT 1 FROM operator WHERE id=?', holder), 'holder_operator', '签署人代号须区别于网点操作员');
  const prior = previous(db, holder);
  requireThat(raw.previous === (prior?.id ?? null) && (!prior || prior.outlet === outlet.id),
    'identity_lineage', '同一签署人须承接原办理点和最后的凭据');
  requireThat(!db.get('SELECT 1 FROM enrollment WHERE holder=? AND decision IS NULL AND expires>?', holder, ctx.now),
    'identity_pending', '尚有一份未办完的身份申请');
  const fingerprint = keyDigest(raw.publicKey);
  requireThat(!db.get('SELECT 1 FROM enrollment WHERE fingerprint=?', fingerprint), 'identity_key', '此公钥已登记');
  const starts = time(raw.starts);
  const ends = time(raw.ends);
  requireThat(ctx.now <= starts && starts < ends && ends - starts <= 90 * day && starts <= ctx.now + day,
    'identity_window', '任期超出允许的期限');
  const row = { id: ctx.id, holder, outlet: outlet.id, fingerprint, starts, ends,
    nonce: nonce(), expires: Math.min(ends, ctx.now + day), predecessor: prior?.id ?? null };
  db.put(`INSERT INTO enrollment (id,holder,outlet,public_key,fingerprint,nonce,starts,ends,expires,registrar,predecessor)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, row.id, holder, outlet.id, raw.publicKey, fingerprint, row.nonce,
  starts, ends, row.expires, ctx.actor, row.predecessor);
  return enrollmentMaterial(db, row);
}

function actionable(db, invitation, now) {
  const row = lookup(db, 'enrollment', invitation);
  requireThat(row.decision === null && now < row.expires, 'identity_closed', '身份申请超期或已经处置');
  return row;
}

export function proveIdentity(db, raw, ctx) {
  object(raw, ['kind', 'invitation', 'proof']);
  const row = actionable(db, raw.invitation, ctx.now);
  requireThat(ctx.actor === row.holder && row.proof === null, 'identity_owner', '只有受邀本人能提交一次证明');
  verifyProof(raw.proof, 'enroll', enrollmentMaterial(db, row), row.public_key);
  db.put('UPDATE enrollment SET proof=?,proof_at=? WHERE id=?', canonical(raw.proof), ctx.now, row.id);
  return { invitation: row.id, verified: true };
}

export function decideIdentity(db, raw, ctx) {
  object(raw, ['kind', 'invitation', 'decision', 'note']);
  db.operator(ctx.actor, ['supervisor']);
  const row = actionable(db, raw.invitation, ctx.now);
  const decision = choose(raw.decision, ['accepted', 'returned']);
  const note = word(raw.note);
  requireThat(row.registrar !== ctx.actor, 'identity_independence', '须由独立人员处理身份申请');
  if (decision === 'accepted') {
    requireThat(row.proof !== null && ctx.now < row.ends, 'identity_proof', '须有仍可核的实际持有证明');
    const former = previous(db, row.holder);
    requireThat((former?.id ?? null) === row.predecessor && (!former || former.closed_at !== null || former.ends <= ctx.now),
      'identity_active', '原凭据仍能办理或凭据链发生变化');
    if (former?.closed_at === null) {
      db.put(`UPDATE enrollment SET closed_at=?,closure='planned',closer=?,close_note=? WHERE id=?`,
        former.ends, ctx.actor, '原任期结束', former.id);
    }
  }
  db.put('UPDATE enrollment SET decision=?,accepted_at=?,supervisor=?,decision_note=?,decided_at=? WHERE id=?',
    decision, decision === 'accepted' ? ctx.now : null, ctx.actor, note, ctx.now, row.id);
  return { credential: decision === 'accepted' ? row.id : null, decision };
}

export function activeIdentity(db, credential, office, holder, now) {
  const row = lookup(db, 'enrollment', credential);
  requireThat(row.holder === holder && row.outlet === office && row.decision === 'accepted' && row.closed_at === null &&
    within(now, Math.max(row.starts, row.accepted_at ?? row.ends), row.ends), 'identity_inactive', '此人当前没有本办理点的签署权');
  return row;
}

export function closeIdentity(db, raw, ctx) {
  db.operator(ctx.actor, ['supervisor']);
  const row = lookup(db, 'enrollment', raw.credential);
  const mode = choose(raw.mode, ['planned', 'suspect']);
  requireThat(row.decision === 'accepted' && (row.closed_at === null || (row.closure === 'planned' && mode === 'suspect')),
    'identity_closed', '凭据不具备所请求的处置条件');
  db.put('UPDATE enrollment SET closed_at=?,closure=?,closer=?,close_note=? WHERE id=?',
    row.closed_at ?? ctx.now, mode, ctx.actor, word(raw.note), row.id);
  return row;
}

export function originalIdentity(db, row) {
  requireThat(row.decision === 'accepted' && row.proof && row.registrar !== row.supervisor &&
    row.proof_at <= row.accepted_at && row.accepted_at === row.decided_at && row.accepted_at < row.expires &&
    keyDigest(row.public_key) === row.fingerprint, 'identity_history', '已验收的历史身份依据不一致');
  return verifyProof(JSON.parse(row.proof), 'enroll', enrollmentMaterial(db, row), row.public_key);
}
