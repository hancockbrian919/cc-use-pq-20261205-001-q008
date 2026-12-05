import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appoint, book, confirm, costs, enroll, issue, pass, receive, registry, use } from './workflow.mjs';

const location = mkdtempSync(join(tmpdir(), 'county-disclosure-'));
try {
  const desk = book(join(location, 'desk.sqlite'));
  desk.put('init', 'registrar', 0, registry());
  const owner = enroll(desk, 'river-store');
  const first = issue(desk, 'first', owner, 3);
  const meeting = appoint(desk, 'meeting', owner, first, 4);
  const read = receive(desk, meeting, 5, 'read-aloud');
  const agreement = confirm(desk, meeting, read, 6);
  const packet = pass(desk, 'pass-one', agreement, 7);
  use(desk, 'used-one', packet, 8);
  const change = issue(desk, 'second', owner, 9, { previous: first.disclosure, costs: costs(30) });
  assert.deepEqual(change.changed.followup, ['used-one']);
  assert.equal(desk.read('verify-pass', { packet }, 9).authentic, true);
  assert.equal(desk.read('inbox', { office: 'west' }, 9, 'west-receiver').items[0].followup, true);
  const again = appoint(desk, 'another-meeting', owner, change, 10);
  const counted = confirm(desk, again, receive(desk, again, 11), 12);
  const replacement = pass(desk, 'pass-two', counted, 13);
  use(desk, 'used-two', replacement, 14);
  const resolved = desk.put('resolve-old', 'west-receiver', 15, { kind: 'handle-use',
    use: 'used-one', resolution: 'replaced', successor: 'used-two', note: '登记已替换的复核依据' });
  const anchor = desk.checkpoint();
  const path = join(location, 'archive.json');
  writeFileSync(path, JSON.stringify(desk.export(anchor)));
  const restored = book(join(location, 'restored.sqlite'));
  const result = restored.restore(path, anchor);
  assert.equal(result.healthy, true);
  assert.equal(restored.read('verify-pass', { packet }, 15).state, 'replaced');
  assert.equal(restored.read('inbox', { office: 'west' }, 15, 'west-receiver').items[0].followup, false);
  console.log(JSON.stringify({ historical: true, stopped: change.changed.followup.length,
    resolution: resolved.resolution, restored: result.restored, events: result.sequence, passes: result.passes }));
} finally {
  rmSync(location, { force: true, recursive: true });
}
