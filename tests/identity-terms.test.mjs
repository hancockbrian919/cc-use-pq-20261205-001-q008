import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, costs, draft, enroll, issue, keyPair, registry, signed } from '../samples/workflow.mjs';
import { environment, prepared, refuse, reject } from './support.mjs';

function proposal(key, fields = {}) {
  return { kind: 'propose-identity', holder: 'owner', office: 'west', publicKey: key.publicKey,
    starts: at(1), ends: at(60), previous: null, ...fields };
}

function approval(id, state = 'accepted') {
  return { kind: 'decide-identity', invitation: id, decision: state, note: '据合成持有证核对' };
}

test('注册校验角色完整性，失败回滚后同号可以正常建账', (t) => {
  const { desk } = environment(t, false);
  const setup = registry();
  reject(desk, 'registry_roles', 'init', 'auditor', 0, setup);
  const thin = { ...setup, operators: setup.operators.filter((row) => row.id !== 'east-receiver') };
  reject(desk, 'registry_roles', 'init', 'registrar', 0, thin);
  const ill = { ...setup, operators: setup.operators.map((row) => row.id === 'supervisor' ? { ...row, outlet: 'west' } : row) };
  reject(desk, 'outlet_roles', 'init', 'registrar', 0, ill);
  const answer = desk.submit('init', 'registrar', 0, setup);
  assert.equal(answer.exit, 0);
  assert.equal(answer.value.result.outlets, 2);
  assert.equal(answer.value.sequence, 1);
  assert.equal(desk.submit('init', 'registrar', 0, setup).value.repeated, true);
  reject(desk, 'request_conflict', 'init', 'registrar', 0, { ...setup, desk: 'changed' });
  assert.equal(desk.audit().identities, 0);
});

test('登记必须有本人原范围持有证明和独立人员确认', (t) => {
  const { desk } = environment(t);
  const key = keyPair();
  const input = proposal(key);
  reject(desk, 'operator_scope', 'apply', 'west-preparer', 1, input);
  const challenge = desk.put('apply', 'registrar', 1, input);
  assert.equal(challenge.office, 'west');
  assert.equal(challenge.holder, 'owner');
  assert.equal(challenge.expires, at(60));
  reject(desk, 'identity_proof', 'approved', 'supervisor', 1, approval(challenge.invitation));
  const proof = { kind: 'prove-identity', invitation: challenge.invitation, proof: signed(key, 'enroll', challenge) };
  reject(desk, 'proof_fields', 'proof', 'owner', 1, { ...proof,
    proof: signed(key, 'enroll', { ...challenge, office: 'east' }) });
  reject(desk, 'signature', 'proof', 'owner', 1, { ...proof, proof: signed(keyPair(), 'enroll', challenge) });
  reject(desk, 'identity_owner', 'proof', 'west-preparer', 1, proof);
  assert.equal(desk.put('proof', 'owner', 1, proof).verified, true);
  reject(desk, 'operator_scope', 'approved', 'registrar', 2, approval('apply'));
  assert.equal(desk.put('approved', 'supervisor', 2, approval('apply')).credential, 'apply');
  const archived = desk.read('credential', { credential: 'apply' }, 2);
  assert.equal(archived.verified, true);
  assert.equal(archived.accepted, at(2));
  assert.equal(archived.key, challenge.key);
});

test('一个公钥不能充当他人凭证，已退回的申请不提供任何签署权', (t) => {
  const { desk } = environment(t);
  const key = keyPair();
  desk.put('applied', 'registrar', 1, proposal(key));
  reject(desk, 'identity_key', 'another', 'registrar', 1, proposal(key, { holder: 'other' }));
  reject(desk, 'identity_pending', 'another', 'registrar', 1, proposal(keyPair()));
  reject(desk, 'holder_operator', 'another', 'registrar', 1, proposal(keyPair(), { holder: 'west-receiver' }));
  const returned = desk.put('returned', 'supervisor', 1, approval('applied', 'returned'));
  assert.equal(returned.credential, null);
  const cannot = { kind: 'start-disclosure', holder: 'owner', starts: at(2), ends: at(70), previous: null, costs: costs() };
  reject(desk, 'disclosure_subject', 'no-subject', 'west-preparer', 2, cannot);
  const actual = enroll(desk, 'second', 2, { holder: 'owner' });
  const rows = desk.read('credentials', { holder: 'owner' }, 2);
  assert.deepEqual(rows.map((row) => [row.credential, row.stage]), [['applied', 'returned'], [actual.credential, 'accepted']]);
  refuse(desk, 'operator_scope', 'credentials', 'west-preparer', 2, { holder: 'owner' });
  assert.equal(desk.audit().identities, 1);
});

test('续凭据须承接已验证同一办理点，提前验收不能同时启用两代', (t) => {
  const { desk } = environment(t);
  const old = enroll(desk, 'owner', 1, { ends: 20 });
  const newer = keyPair();
  const input = proposal(newer, { starts: at(3), ends: at(100), previous: old.credential });
  reject(desk, 'identity_lineage', 'update', 'registrar', 3, { ...input, office: 'east' });
  reject(desk, 'identity_lineage', 'update', 'registrar', 3, { ...input, previous: null });
  const challenge = desk.put('update', 'registrar', 3, input);
  desk.put('new-proof', 'owner', 3, { kind: 'prove-identity', invitation: challenge.invitation,
    proof: signed(newer, 'enroll', challenge) });
  reject(desk, 'identity_active', 'decide', 'supervisor', 19, approval('update'));
  desk.put('decide', 'supervisor', 20, approval('update'));
  const history = desk.read('credentials', { holder: 'owner' }, 20);
  assert.deepEqual(history.map(({ credential, closed, predecessor }) => [credential, closed, predecessor]),
    [[old.credential, 'planned', null], ['update', null, old.credential]]);
  assert.equal(desk.read('credential', { credential: old.credential }, 20).closes, at(20));
  assert.equal(desk.audit().identities, 2);
});

test('费用明细逐项对账，可保留明确的零费用与不同付款时点', (t) => {
  const { desk } = environment(t);
  const owner = enroll(desk, 'owner');
  const request = { kind: 'start-disclosure', holder: owner.holder, starts: at(3), ends: at(80), previous: null, costs: costs() };
  const unknown = structuredClone(request);
  unknown.costs.payments[0].charges[0].id = 'not-declared';
  reject(desk, 'unknown_fee', 'draft', 'west-preparer', 3, unknown);
  const wrong = structuredClone(request);
  wrong.costs.payments[0].charges[0].cents = 10;
  reject(desk, 'fee_total', 'draft', 'west-preparer', 3, wrong);
  const short = structuredClone(request);
  short.costs.payments[1].principalCents--;
  reject(desk, 'principal_total', 'draft', 'west-preparer', 3, short);
  const same = structuredClone(request);
  same.costs.charges.push({ ...same.costs.charges[0] });
  reject(desk, 'duplicate', 'draft', 'west-preparer', 3, same);
  const dayZero = structuredClone(request);
  dayZero.costs.payments[0].principalCents = 1;
  dayZero.costs.payments[1].principalCents -= 1;
  reject(desk, 'first_day', 'draft', 'west-preparer', 3, dayZero);
  request.costs.charges.push({ id: 'no-service', kind: 'service', label: '服务费', cents: 0 });
  const drafted = desk.put('draft', 'west-preparer', 3, request);
  assert.deepEqual(drafted.summary, { chargesCents: 1020, periodDays: 30, principalCents: 100000,
    totalCents: 101020, upfrontCents: 20 });
  const item = desk.read('disclosure', { disclosure: 'draft' }, 3);
  assert.equal(item.body.costs.charges.find((fee) => fee.kind === 'service').cents, 0);
  assert.equal(item.stage, 'proposed');
});

test('新费用封存须独立审核和发布，过时分支不会取代已发版本', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const left = draft(desk, 'left', owner, 4, { previous: sheet.disclosure, costs: costs(50) });
  const right = draft(desk, 'right', owner, 4, { previous: sheet.disclosure, costs: costs(30) });
  const check = (drafted) => ({ kind: 'review-disclosure', disclosure: drafted.disclosure,
    seal: drafted.seal, decision: 'approved', note: '复核此特定版本' });
  reject(desk, 'operator_scope', 'self-check', 'west-preparer', 4, check(left));
  reject(desk, 'operator_scope', 'east-check', 'east-checker', 4, check(left));
  reject(desk, 'disclosure_review', 'check-left', 'west-checker', 4, { ...check(left), seal: right.seal });
  reject(desk, 'disclosure_publish', 'too-soon', 'west-preparer', 4, { kind: 'publish-disclosure', disclosure: 'left' });
  desk.put('check-left', 'west-checker', 4, check(left));
  desk.put('check-right', 'west-checker', 4, check(right));
  desk.put('publish-left', 'west-preparer', 5, { kind: 'publish-disclosure', disclosure: 'left' });
  reject(desk, 'disclosure_lineage', 'publish-right', 'west-preparer', 5, { kind: 'publish-disclosure', disclosure: 'right' });
  const changes = desk.read('compare-disclosures', { previous: sheet.disclosure, next: 'left' }, 5, 'west-checker');
  assert.equal(changes.amounts.totalDelta, 30);
  assert.equal(changes.schedule[0].nextTotal, 50);
  assert.equal(changes.previousSeal, sheet.seal);
  const versions = desk.read('disclosures', { office: 'west', holder: owner.holder, limit: 2 }, 5, 'west-checker');
  assert.deepEqual(versions.items.map(({ stage }) => stage), ['replaced', 'current']);
  assert.equal(versions.next, 'left');
  refuse(desk, 'operator_scope', 'disclosure', 'east-checker', 5, { disclosure: 'left' });
});

test('检查点审计只向审计员开放且有效时间明确到秒', (t) => {
  const { desk, owner } = prepared(t);
  const a = desk.read('disclosures', { office: 'west', holder: owner.holder }, 4);
  assert.equal(a.items[0].published, at(3));
  const result = desk.execute(['audit', 'west-checker']);
  assert.equal(result.value.code, 'operator_scope');
  const checkpoint = desk.checkpoint();
  assert.equal(checkpoint.sequence, 7);
  assert.match(checkpoint.state, /^[a-f0-9]{64}$/);
  const events = desk.execute(['events', 'auditor', '4', '3']).value;
  assert.deepEqual(events.map((row) => row.action), ['start-disclosure', 'review-disclosure', 'publish-disclosure']);
  assert.equal(events[2].at, at(3));
  assert.equal(JSON.stringify(events).includes('期限内利息'), false);
});
