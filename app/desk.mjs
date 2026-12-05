import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { Ledger } from '../core/db.mjs';
import { id, object, requireThat, time, integer } from '../core/input.mjs';
import { initialize } from '../core/registry.mjs';
import { append, events, head, replay } from '../core/journal.mjs';
import { audit } from '../core/audit.mjs';
import { incidentScope, reconcileMeetings } from '../handoff/governance.mjs';
import { meetingCustody } from '../meeting/custody.mjs';
import { archiveBytes, backup, checkpoint, restore } from '../core/recovery.mjs';
import { pendingPasses, fileHistory } from '../handoff/files.mjs';
import { compareDisclosures } from '../terms/comparison.mjs';
import { decideIdentity, proposeIdentity, proveIdentity } from '../identity/credentials.mjs';
import { credentialList, inspectCredential } from '../identity/inspection.mjs';
import { reviewDisclosure, startDisclosure } from '../terms/disclosures.mjs';
import { disclosureHistory, disclosureView } from '../terms/catalog.mjs';
import { arrange, closeAppointment, openSession } from '../meeting/sessions.mjs';
import { preview, receiptView, signReceipt } from '../meeting/receipts.mjs';
import { decide, decisionView } from '../meeting/decisions.mjs';
import { meetingProgress, officeQueue } from '../meeting/progress.mjs';
import { packetView, preparePass, verifyPacket } from '../handoff/passes.mjs';
import { handleUsed, inbox, takePass } from '../handoff/usage.mjs';
import { issueSheet, stopCredential, stopPublication } from '../handoff/changes.mjs';

const actions = new Map([
  ['initialize', initialize], ['propose-identity', proposeIdentity], ['prove-identity', proveIdentity],
  ['decide-identity', decideIdentity], ['stop-credential', stopCredential],
  ['start-disclosure', startDisclosure], ['review-disclosure', reviewDisclosure], ['publish-disclosure', issueSheet],
  ['retire-disclosure', stopPublication], ['arrange', arrange], ['open', openSession],
  ['close-meeting', closeAppointment], ['receive', signReceipt], ['decide', decide], ['prepare-pass', preparePass],
  ['use-pass', takePass], ['handle-use', handleUsed], ['reconcile', reconcileMeetings],
]);

const views = new Map([
  ['credential', inspectCredential], ['credentials', credentialList], ['disclosure', disclosureView], ['disclosures', disclosureHistory],
  ['preview', preview], ['receipt', receiptView], ['decision', decisionView], ['pass', packetView],
  ['verify-pass', verifyPacket], ['inbox', inbox], ['meeting', meetingProgress], ['queue', officeQueue],
  ['pending-passes', pendingPasses], ['file-history', fileHistory], ['compare-disclosures', compareDisclosures],
  ['incident-scope', incidentScope], ['meeting-custody', meetingCustody],
]);

function readJSON(path, maximum = 96 * 1024) {
  const stdin = path === '-';
  const fd = stdin ? 0 : openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    requireThat(stdin || info.isFile(), 'input', '需要普通文件或标准输入');
    requireThat(!info.isFile() || info.size <= maximum, 'input_size', '材料超出文件大小上限');
    const buffer = Buffer.alloc(maximum + 1);
    let size = 0;
    while (size < buffer.length) {
      const length = readSync(fd, buffer, size, buffer.length - size, null);
      if (length === 0) break;
      size += length;
    }
    requireThat(size <= maximum, 'input_size', '材料超出大小上限');
    try {
      return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(buffer.subarray(0, size)));
    } catch {
      requireThat(false, 'input_json', '需要有效的 UTF-8 JSON');
    }
  } finally {
    if (!stdin) closeSync(fd);
  }
}

function write(db, actor, timestamp, request, raw) {
  const ctx = { actor, now: time(timestamp), id: id(request) };
  const handler = actions.get(raw?.kind);
  requireThat(handler, 'action', '无此办理事项');
  return db.transaction(() => {
    const previous = head(db);
    const prior = replay(db, ctx, raw);
    if (prior) return prior;
    requireThat(ctx.now >= previous.happened_at, 'desk_clock', '新办理时刻不能早于末项');
    if (raw.kind !== 'initialize') db.desk();
    return append(db, ctx, raw, handler(db, raw, ctx), previous);
  });
}

function read(db, actor, timestamp, raw) {
  const ctx = { actor, now: time(timestamp) };
  object(raw, ['view', 'args']);
  const handler = views.get(raw.view);
  requireThat(handler, 'view', '无此查询');
  return db.transaction(() => {
    db.desk();
    requireThat(ctx.now >= head(db).happened_at, 'desk_clock', '查询时刻不能早于最新办理');
    return handler(db, raw.args, ctx);
  });
}

function number(value) {
  requireThat(typeof value === 'string' && /^\d{1,16}$/.test(value), 'arguments', '需要整数参数');
  return integer(Number(value), 0, Number.MAX_SAFE_INTEGER);
}

function help() {
  console.log([
    'node app/desk.mjs DB submit ACTOR UTC REQUEST JSON',
    'node app/desk.mjs DB query ACTOR UTC JSON',
    'node app/desk.mjs DB audit ACTOR [ANCHOR.json]',
    'node app/desk.mjs DB events ACTOR AFTER LIMIT',
    'node app/desk.mjs DB checkpoint ACTOR',
    'node app/desk.mjs DB export ACTOR ANCHOR.json',
    'node app/desk.mjs DB restore ACTOR ARCHIVE.json ANCHOR.json',
    'JSON 使用 UTF-8 文件或 -（标准输入）。',
    '办理事项 ' + [...actions.keys()].join('、'),
    '查询事项 ' + [...views.keys()].join('、'),
  ].join('\n'));
}

function main([path, operation, actorRaw, ...args]) {
  if (!path || path === '--help') return help();
  const actor = id(actorRaw);
  const counts = new Map([['submit', 3], ['query', 2], ['events', 2], ['checkpoint', 0], ['export', 1], ['restore', 2]]);
  requireThat(operation === 'audit' ? args.length <= 1 : counts.get(operation) === args.length,
    'arguments', '参数不合规，请查看 --help');
  process.umask(0o077);
  const db = new Ledger(resolve(path));
  try {
    let output;
    if (operation === 'submit') output = write(db, actor, args[0], args[1], readJSON(args[2]));
    if (operation === 'query') output = read(db, actor, args[0], readJSON(args[1]));
    if (operation === 'audit') output = db.transaction(() =>
      audit(db, actor, args.length ? object(readJSON(args[0]), ['sequence', 'hash']) : null));
    if (operation === 'events') output = db.transaction(() => events(db, actor, number(args[0]), number(args[1])));
    if (operation === 'checkpoint') output = db.transaction(() => checkpoint(db, actor));
    if (operation === 'export') output = db.transaction(() => backup(db, actor, readJSON(args[0])));
    if (operation === 'restore') {
      requireThat(args[0] !== '-' || args[1] !== '-', 'input', '归档和检查点不能同时使用标准输入');
      const data = readJSON(args[0], archiveBytes);
      const anchor = readJSON(args[1]);
      output = db.transaction(() => restore(db, actor, data, anchor));
    }
    console.log(JSON.stringify(output));
  } finally {
    db.close();
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(JSON.stringify({ code: error.code ?? 'failed', message: error.message }));
  process.exitCode = 1;
}
