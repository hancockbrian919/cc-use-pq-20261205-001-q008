import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appoint, at, book, confirm, pass, receive, use } from '../samples/workflow.mjs';
import { prepared, reject, verify } from './support.mjs';

function usedCase(desk, owner, sheet) {
  const meeting = appoint(desk, 'case-room', owner, sheet, 4);
  const receipt = receive(desk, meeting, 5);
  const agreed = confirm(desk, meeting, receipt, 6);
  const handoff = pass(desk, 'pass', agreed, 7);
  use(desk, 'used', handoff, 8);
  return { meeting, receipt, agreed, handoff };
}

test('只用独立可信检查点恢复真实归档，失败后仍能正常恢复', (t) => {
  const { desk, dir, owner, sheet } = prepared(t);
  const { handoff } = usedCase(desk, owner, sheet);
  const anchor = desk.checkpoint();
  const data = desk.export(anchor);
  const file = join(dir, 'backup.json');
  const target = book(join(dir, 'restored.sqlite'));
  const changed = structuredClone(data);
  changed.tables.use_record[0].purpose = 'assistance-desk';
  writeFileSync(file, JSON.stringify(changed));
  const corrupt = target.execute(['restore', 'auditor', file, '-'], anchor);
  assert.equal(corrupt.exit, 1);
  assert.equal(corrupt.value.code, 'archive_anchor');
  writeFileSync(file, JSON.stringify(data));
  const denied = target.execute(['restore', 'west-checker', file, '-'], anchor);
  assert.equal(denied.value.code, 'operator_scope');
  const restored = target.restore(file, anchor);
  assert.equal(restored.restored, true);
  assert.equal(restored.sequence, anchor.sequence);
  assert.equal(restored.hash, anchor.hash);
  assert.deepEqual(target.checkpoint(), anchor);
  assert.deepEqual(verify(target, handoff, 8), verify(desk, handoff, 8));
  assert.equal(target.execute(['restore', 'auditor', file, '-'], anchor).value.code, 'restore_target');
  reject(target, 'pass_use', 'duplicate', 'west-receiver', 9,
    { kind: 'use-pass', purpose: 'file-review', pass: handoff.pass, seal: handoff.seal });
});

test('旧锚可核流水前缀，但无法替代新的完整状态归档', (t) => {
  const { desk, owner, sheet } = prepared(t);
  const before = desk.checkpoint();
  const { handoff } = usedCase(desk, owner, sheet);
  const after = desk.checkpoint();
  assert.notEqual(before.state, after.state);
  assert.equal(desk.audit({ sequence: before.sequence, hash: before.hash }).sequence, after.sequence);
  const cannot = desk.execute(['export', 'auditor', '-'], before);
  assert.equal(cannot.value.code, 'archive_anchor');
  const changed = { sequence: before.sequence, hash: '0'.repeat(64) };
  assert.equal(desk.execute(['audit', 'auditor', '-'], changed).value.code, 'anchor');
  assert.equal(desk.export(after).tables.handoff[0].seal, handoff.seal);
  assert.equal(desk.export(after).tables.journal.length, after.sequence);
});

test('审计能发现未确认领取资料的异常以及去掉流水回证', (t) => {
  const { desk, path, owner, sheet } = prepared(t);
  const appointment = appoint(desk, 'also-read', owner, sheet, 4);
  const receipt = receive(desk, appointment, 5);
  const anchor = desk.checkpoint();
  assert.equal(desk.audit().decisions, 0);
  const raw = new DatabaseSync(path);
  t.after(() => raw.close());
  raw.prepare('UPDATE receipt SET view_hash=? WHERE id=?').run('0'.repeat(64), receipt.receipt);
  assert.equal(desk.execute(['audit', 'auditor']).value.code, 'receipt_history');
  raw.prepare('UPDATE receipt SET view_hash=? WHERE id=?').run(receipt.viewed, receipt.receipt);
  assert.deepEqual(desk.checkpoint(), anchor);
  const row = raw.prepare('SELECT output FROM journal WHERE request=?').get(receipt.receipt);
  raw.prepare('UPDATE journal SET output=? WHERE request=?').run('{}', receipt.receipt);
  assert.equal(desk.execute(['audit', 'auditor']).value.code, 'journal');
  raw.prepare('UPDATE journal SET output=? WHERE request=?').run(row.output, receipt.receipt);
  assert.equal(desk.audit().healthy, true);
});

const command = fileURLToPath(new URL('../app/desk.mjs', import.meta.url));

function useInProcess(path, request, credential, minute, handoff) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', command, path,
    'submit', credential, at(minute), request, '-']);
  return new Promise((resolve, reject) => {
    let output = '';
    let errors = '';
    child.stdout.setEncoding('utf8').on('data', (part) => { output += part; });
    child.stderr.setEncoding('utf8').on('data', (part) => { errors += part; });
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', (exit) => {
      try {
        resolve({ exit, body: JSON.parse(exit === 0 ? output : errors) });
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(JSON.stringify({ kind: 'use-pass', pass: handoff.pass, seal: handoff.seal, purpose: 'file-review' }));
  });
}

test('两个窗口的进程竞争同一交接件只记一次实际兑现', async (t) => {
  const { desk, path, owner, sheet } = prepared(t);
  const meeting = appoint(desk, 'compete', owner, sheet, 4);
  const result = confirm(desk, meeting, receive(desk, meeting, 5), 6);
  const packet = pass(desk, 'pass', result, 7);
  const before = desk.audit();
  const attempts = await Promise.all([
    useInProcess(path, 'left', 'west-receiver', 8, packet),
    useInProcess(path, 'right', 'west-relief', 8, packet),
  ]);
  assert.deepEqual(attempts.map(({ exit }) => exit).sort(), [0, 1]);
  assert.equal(attempts.find((row) => row.exit === 1).body.code, 'pass_use');
  assert.equal(verify(desk, packet, 8).state, 'used');
  const used = desk.read('inbox', { office: 'west' }, 8).items;
  assert.equal(used.length, 1);
  assert.equal(used[0].pass, packet.pass);
  assert.equal(desk.audit().sequence, before.sequence + 1);
});
