import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, appoint, confirm, enroll, keyPair, openInput, previewInput, receive, receiveInput, decideInput, signed } from '../samples/workflow.mjs';
import { prepared, refuse, reject } from './support.mjs';

test('说明会话只能由符合网点范围的真实签署人应答', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const other = enroll(desk, 'other-owner', 4, { office: 'east' });
  const draft = { kind: 'arrange', disclosure: sheet.disclosure, credential: owner.credential, until: at(25) };
  reject(desk, 'operator_scope', 'meeting', 'east-explainer', 5, draft);
  reject(desk, 'identity_inactive', 'meeting', 'west-explainer', 5, { ...draft, credential: other.credential });
  reject(desk, 'session_window', 'meeting', 'west-explainer', 5, { ...draft, until: at(40) });
  const session = appoint(desk, 'first-meeting', owner,  sheet, 5, 25);
  reject(desk, 'session_overlap', 'other-meeting', 'west-explainer', 5, draft);
  reject(desk, 'identity_inactive', 'open', 'other-owner', 5, openInput(session));
  const input = openInput(session);
  reject(desk, 'proof_fields', 'open', owner.holder, 6, { ...input,
    proof: signed(owner.key, 'open', { ...input.proof.material, officer: 'east-explainer' }) });
  const most = desk.put('open', owner.holder, 6, input);
  assert.match(most.evidence, /^[a-f0-9]{64}$/);
  assert.equal(desk.read('meeting', { session: session.session }, 6).stage, 'opened');
  const evidence = desk.read('meeting-custody', { session: session.session }, 6);
  assert.equal(evidence.challengeProof, most.evidence);
  assert.equal(evidence.receipt, null);
});

test('两种查阅形式可核原始费用，领取证不能替换实际看过的内容', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const session = appoint(desk, 'meeting', owner, sheet, 4);
  refuse(desk, 'session_inactive', 'preview', owner.holder, 4, previewInput(session));
  desk.put('open', owner.holder, 4, openInput(session));
  const standard = previewInput(session);
  const spoken = previewInput(session, 'read-aloud');
  const fake = { ...spoken, proof: signed(keyPair(), 'preview', spoken.proof.material) };
  refuse(desk, 'signature', 'preview', owner.holder, 4, fake);
  refuse(desk, 'proof_fields', 'preview', owner.holder, 4, { ...spoken, format: 'standard' });
  const a = desk.read('preview', standard, 5, owner.holder);
  const b = desk.read('preview', spoken, 5, owner.holder);
  assert.notEqual(a.viewed, b.viewed);
  assert.deepEqual(a.contents.summary, b.contents.summary);
  assert.ok(b.contents.spoken.includes('交付费 0.20 元'));
  assert.ok(b.contents.spoken.includes('合计 1010.20 元'));
  const misplaced = receiveInput(session, 'receive', a, 'read-aloud');
  reject(desk, 'receipt_contents', 'receive', owner.holder, 5, misplaced);
  const real = receiveInput(session, 'receive', b, 'read-aloud');
  const saved = desk.submit('receive', owner.holder, 5, real);
  assert.equal(saved.value.result.viewed, b.viewed);
  assert.equal(desk.submit('receive', owner.holder, 5, real).value.repeated, true);
  reject(desk, 'receipt_exists', 'receive-new', owner.holder, 5, receiveInput(session, 'receive-new', b, 'read-aloud'));
  const archived = desk.read('receipt', { receipt: 'receive' }, 5, 'west-explainer');
  assert.equal(archived.proof, saved.value.result.proof);
  assert.equal(desk.read('meeting', { session: 'meeting' }, 5).stage, 'received');
});

test('说明领取不会生成确认，拒绝与签署确认是明确不同的动作', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const first = appoint(desk, 'first', owner, sheet, 4);
  const read = receive(desk, first, 5);
  reject(desk, 'missing', 'pass-premature', 'west-checker', 5,
    { kind: 'prepare-pass', decision: read.receipt, until: at(12) });
  const signNo = decideInput(first, 'outcome-first', read, 'declined');
  reject(desk, 'proof_fields', 'outcome-first', owner.holder, 5, { ...signNo, verdict: 'confirmed' });
  const result = desk.put('outcome-first', owner.holder, 5, signNo);
  assert.equal(result.verdict, 'declined');
  reject(desk, 'pass_decision', 'try-pass', 'west-checker', 5,
    { kind: 'prepare-pass', decision: result.decision, until: at(12) });
  assert.equal(desk.read('decision', { decision: result.decision }, 6).authentic, true);
  const second = appoint(desk, 'second', owner, sheet, 7);
  const secondRead = receive(desk, second, 8);
  reject(desk, 'decision_scope', 'decision-second', owner.holder, 8, decideInput(second, 'decision-second', read, 'confirmed'));
  const yes = confirm(desk, second, secondRead, 8);
  assert.equal(yes.verdict, 'confirmed');
  reject(desk, 'session_inactive', 'repeat-new', owner.holder, 8, decideInput(second, 'repeat-new', secondRead, 'confirmed'));
  assert.equal(desk.audit().decisions, 2);
});

test('期限端点与明确关闭可解释，无效时不产生继续写入的流水', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const first = appoint(desk, 'session-a', owner, sheet, 4, 12);
  const read = receive(desk, first, 5);
  const prior = desk.audit();
  reject(desk, 'session_inactive', 'expired-decision', owner.holder, 12,
    decideInput(first, 'expired-decision', read, 'confirmed'));
  refuse(desk, 'session_inactive', 'preview', owner.holder, 12, previewInput(first));
  assert.equal(desk.audit().sequence, prior.sequence);
  const expired = desk.read('meeting', { session: first.session }, 12);
  assert.equal(expired.stage, 'expired');
  assert.equal(expired.receipt, read.receipt);
  const processed = desk.put('close-expired', 'west-checker', 12, { kind: 'reconcile', limit: 1 });
  assert.deepEqual(processed.closed, [first.session]);
  assert.equal(desk.read('meeting', { session: first.session }, 12).stage, 'closed');
  const next = appoint(desk, 'session-b', owner, sheet, 12, 17);
  reject(desk, 'operator_scope', 'close-next', 'east-explainer', 12,
    { kind: 'close-meeting', session: next.session, note: '另约' });
  desk.put('close-next', 'west-explainer', 13, { kind: 'close-meeting', session: next.session, note: '另约' });
  const page = desk.read('queue', { office: 'west', holder: owner.holder, limit: 1 }, 13, 'west-explainer');
  assert.equal(page.items[0].session, first.session);
  assert.equal(page.next, first.session);
  assert.equal(desk.read('queue', { office: 'west', after: page.next }, 13).items[0].stage, 'closed');
  refuse(desk, 'desk_clock', 'queue', 'auditor', 12, { office: 'west' });
});

test('评审可在撤回后证明已经领取的确切格式，客户不能再次查看', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const meeting = appoint(desk, 'meeting', owner, sheet, 5);
  const receipt = receive(desk, meeting, 6, 'read-aloud');
  const details = desk.read('meeting-custody', { session: meeting.session }, 6);
  assert.equal(details.receipt.receipt, receipt.receipt);
  const result = desk.put('stop', 'west-checker', 7,
    { kind: 'retire-disclosure', disclosure: sheet.disclosure, reason: '现版本停用' });
  assert.deepEqual(result.halted, [meeting.session]);
  assert.deepEqual(result.passes, []);
  refuse(desk, 'session_inactive', 'preview', owner.holder, 7, previewInput(meeting, 'read-aloud'));
  refuse(desk, 'operator_scope', 'receipt', 'east-explainer', 7, { receipt: receipt.receipt });
  const proof = desk.read('meeting-custody', { session: meeting.session }, 7);
  assert.equal(proof.receipt.proof, details.receipt.proof);
  assert.equal(proof.decision, null);
  assert.equal(desk.audit().healthy, true);
});
