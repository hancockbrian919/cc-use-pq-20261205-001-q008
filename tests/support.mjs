import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { book, enroll, issue, registry } from '../samples/workflow.mjs';

export function environment(t, initialize = true) {
  const dir = mkdtempSync(join(tmpdir(), 'county-test-'));
  const path = join(dir, 'desk.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const desk = book(path);
  if (initialize) desk.put('init', 'registrar', 0, registry());
  return { desk, dir, path };
}

export function prepared(t, options = {}) {
  const work = environment(t);
  const owner = enroll(work.desk, 'store-owner', 1, options.identity);
  const sheet = issue(work.desk, 'initial', owner, 3, options.disclosure);
  return { ...work, owner, sheet };
}

export function reject(desk, code, request, actor, minute, input) {
  const result = desk.submit(request, actor, minute, input);
  assert.equal(result.exit, 1, JSON.stringify(result));
  assert.equal(result.value.code, code, JSON.stringify(result));
  return result.value;
}

export function refuse(desk, code, view, actor, minute, input) {
  const result = desk.query(view, input, minute, actor);
  assert.equal(result.exit, 1, JSON.stringify(result));
  assert.equal(result.value.code, code, JSON.stringify(result));
  return result.value;
}

export function verify(desk, packet, minute, actor = 'auditor') {
  return desk.read('verify-pass', { packet }, minute, actor);
}
