import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, appoint, confirm, costs, enroll, issue, openInput, pass, receive, use } from '../samples/workflow.mjs';
import { prepared, refuse, reject, verify } from './support.mjs';

function confirmed(desk, name, owner, sheet, minute) {
  const session = appoint(desk, name, owner, sheet, minute);
  return confirm(desk, session, receive(desk, session, minute + 1), minute + 2);
}
const consumption = (packet, purpose = 'file-review') =>
  ({ kind: 'use-pass', pass: packet.pass, seal: packet.seal, purpose });

test('交接件由独立经办人发出，可查真实性且只能真正兑现一次', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const decision = confirmed(desk, 'meeting', owner, sheet, 4);
  const create = { kind: 'prepare-pass', decision: decision.decision, until: at(20) };
  reject(desk, 'operator_scope', 'pass', 'west-explainer', 7, create);
  reject(desk, 'pass_window', 'pass', 'west-checker', 7, { ...create, until: at(101) });
  const one = desk.put('pass', 'west-checker', 7, create);
  assert.equal(verify(desk, one, 7).state, 'available');
  assert.equal(one.body.use, 'case-review');
  assert.equal(one.body.receipt, 'receipt-meeting');
  assert.equal(one.body.terms, sheet.seal);
  assert.equal(JSON.stringify(one).includes('本金'), false);
  const tampered = structuredClone(one);
  tampered.body.evidence = '0'.repeat(64);
  refuse(desk, 'pass_packet', 'verify-pass', 'auditor', 7, { packet: tampered });
  refuse(desk, 'operator_scope', 'pass', 'east-receiver', 7, { pass: 'pass' });
  reject(desk, 'pass_decision', 'second-pass', 'west-checker', 7, create);
  const list = desk.read('pending-passes', { office: 'west' }, 7, 'west-receiver');
  assert.deepEqual(list.items.map((row) => row.pass), ['pass']);
  reject(desk, 'operator_scope', 'use', 'east-receiver', 8, consumption(one));
  const first = desk.submit('use', 'west-receiver', 8, consumption(one));
  assert.equal(first.value.result.use, 'use');
  assert.equal(desk.submit('use', 'west-receiver', 8, consumption(one)).value.repeated, true);
  reject(desk, 'pass_use', 'use-again', 'west-relief', 8, consumption(one));
  assert.equal(verify(desk, one, 8).state, 'used');
  assert.equal(desk.read('pending-passes', { office: 'west' }, 8).items.length, 0);
});

test('发布新版区分在途会话、已用和未用交接，同名旁路不受影响', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const other = enroll(desk, 'another', 4, { office: 'east' });
  const otherSheet = issue(desk, 'elsewhere', other, 4);
  const otherDecision = confirmed(desk, 'east-meeting', other, otherSheet, 4);
  const independent = pass(desk, 'elsewhere-pass', otherDecision, 6, 'east');
  const a = confirmed(desk, 'meeting-a', owner, sheet, 7);
  const pa = pass(desk, 'pass-a', a, 9);
  use(desk, 'use-a', pa, 9);
  const b = confirmed(desk, 'meeting-b', owner, sheet, 9);
  const pb = pass(desk, 'pass-b', b, 11);
  const pending = appoint(desk, 'pending', owner, sheet, 11, 22);
  const two = issue(desk, 'next', owner, 12, { previous: sheet.disclosure, costs: costs(51) });
  assert.deepEqual(two.changed.halted, [pending.session]);
  assert.deepEqual(two.changed.passes, ['pass-a', 'pass-b']);
  assert.deepEqual(two.changed.followup, ['use-a']);
  assert.equal(verify(desk, pa, 12).state, 'needs-followup');
  assert.equal(verify(desk, pb, 12).state, 'void');
  assert.equal(verify(desk, independent, 12).state, 'available');
  reject(desk, 'session_inactive', 'open-old', owner.holder, 12, openInput(pending));
  reject(desk, 'pass_use', 'cannot-use-b', 'west-receiver', 12, consumption(pb));
  assert.deepEqual(desk.read('incident-scope', { office: 'west', disclosure: sheet.disclosure }, 12).items
    .map(({ pass, state }) => [pass, state]), [['pass-a', 'needs-followup'], ['pass-b', 'void']]);
  assert.equal(desk.audit().passes, 3);
});

test('旧件已用的跟进必须绑定原经办人、实际新件与同一用途', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const decision = confirmed(desk, 'meeting', owner, sheet, 4);
  const first = pass(desk, 'first-pass', decision, 6);
  use(desk, 'use-first', first, 7);
  const second = issue(desk, 'next', owner, 8, { previous: sheet.disclosure });
  const valid = confirmed(desk, 'second', owner, second, 9);
  const replacement = pass(desk, 'replacement', valid, 11);
  const response = { kind: 'handle-use', use: 'use-first', resolution: 'replaced', successor: 'use-next',
    note: '更正后重新办理交接' };
  reject(desk, 'use_response', 'done', 'west-relief', 11, response);
  reject(desk, 'missing', 'done', 'west-receiver', 11, response);
  use(desk, 'use-wrong-purpose', replacement, 12, 'west', 'assistance-desk');
  reject(desk, 'use_successor', 'done', 'west-receiver', 12, { ...response, successor: 'use-wrong-purpose' });
  const right = pass(desk, 'right-purpose', confirmed(desk, 'third', owner, second, 13), 15);
  use(desk, 'use-next', right, 15);
  const outcome = desk.put('done', 'west-receiver', 16, response);
  assert.equal(outcome.successor, 'use-next');
  reject(desk, 'use_response', 'done-again', 'west-receiver', 16, response);
  const items = desk.read('file-history', { office: 'west', holder: owner.holder }, 16, 'west-receiver').items;
  const old = items.find((row) => row.pass === 'first-pass');
  assert.equal(old.status, 'replaced');
  assert.equal(old.response.successor, 'use-next');
  assert.equal(verify(desk, first, 16).state, 'replaced');
  assert.equal(desk.audit().healthy, true);
});

test('正常退休保持已成立的确认，来源存疑只追溯有关凭据', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const agreed = confirmed(desk, 'meeting', owner, sheet, 4);
  const waiting = appoint(desk, 'waiting', owner, sheet, 7, 20);
  const stop = { kind: 'stop-credential', credential: owner.credential, mode: 'planned', note: '原凭据正常退休' };
  const planned = desk.put('planned', 'supervisor', 8, stop);
  assert.deepEqual(planned.halted, [waiting.session]);
  assert.deepEqual(planned.decisions, []);
  const allowed = pass(desk, 'accepted-old', agreed, 8);
  use(desk, 'already-used', allowed, 8);
  const nextKey = enroll(desk, 'new-key', 9, { holder: owner.holder, previous: owner.credential });
  const replacement = confirmed(desk, 'second-meeting', nextKey, sheet, 9);
  const passSafe = pass(desk, 'new-pass', replacement, 11);
  const flagged = desk.put('suspect', 'supervisor', 12, { ...stop, mode: 'suspect', note: '后来发现原凭据来源待核' });
  assert.deepEqual(flagged.passes, [allowed.pass]);
  assert.deepEqual(flagged.followup, ['already-used']);
  assert.equal(verify(desk, passSafe, 12).state, 'available');
  assert.equal(desk.read('decision', { decision: agreed.decision }, 12).restricted, true);
  assert.equal(desk.read('credential', { credential: owner.credential }, 12).closes, at(8));
  assert.equal(desk.audit().healthy, true);
});
