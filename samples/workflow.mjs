import { generateKeyPairSync, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { signedMessage } from '../core/proof.mjs';

const executable = fileURLToPath(new URL('../app/desk.mjs', import.meta.url));
const epoch = Date.parse('2026-01-10T08:00:00.000Z');
export const at = (minute) => new Date(epoch + minute * 60_000).toISOString();

export function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'), privateKey };
}

export function signed(key, purpose, material) {
  return { material, signature: sign(null, signedMessage(purpose, material), key.privateKey).toString('base64url') };
}

export function book(file) {
  function execute(args, input) {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', executable, file, ...args], {
      input: input === undefined ? '' : JSON.stringify(input), encoding: 'utf8', maxBuffer: 30 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    return { exit: result.status, value: JSON.parse(result.status === 0 ? result.stdout : result.stderr) };
  }
  function success(result) {
    if (result.exit !== 0) throw Object.assign(new Error(result.value.message), result.value);
    return result.value;
  }
  const submit = (request, actor, minute, input) => execute(['submit', actor, at(minute), request, '-'], input);
  const query = (view, args, minute, actor = 'auditor') => execute(['query', actor, at(minute), '-'], { view, args });
  return {
    execute, submit, query,
    put: (request, actor, minute, input) => success(submit(request, actor, minute, input)).result,
    read: (view, args, minute, actor) => success(query(view, args, minute, actor)),
    audit: (anchor) => success(execute(anchor ? ['audit', 'auditor', '-'] : ['audit', 'auditor'], anchor)),
    checkpoint: () => success(execute(['checkpoint', 'auditor'])),
    export: (anchor) => success(execute(['export', 'auditor', '-'], anchor)),
    restore: (archiveFile, anchor) => success(execute(['restore', 'auditor', archiveFile, '-'], anchor)),
  };
}

export function registry() {
  return {
    kind: 'initialize', desk: 'county-desk', outlets: [{ id: 'west', label: '西镇办理点' }, { id: 'east', label: '东镇办理点' }],
    operators: [
      ...['registrar', 'supervisor', 'auditor'].map((role) => ({ id: role, role, outlet: null })),
      ...['west', 'east'].flatMap((outlet) => ['preparer', 'checker', 'explainer', 'receiver'].map((role) =>
        ({ id: outlet + '-' + role, role, outlet }))),
      { id: 'west-relief', role: 'receiver', outlet: 'west' },
    ],
  };
}

export function enroll(desk, name, minute = 1, options = {}) {
  const key = options.key ?? keyPair();
  const office = options.office ?? 'west';
  const holder = options.holder ?? name;
  const proposed = desk.put('id-' + name, 'registrar', minute, {
    kind: 'propose-identity', holder, office, publicKey: key.publicKey, starts: at(minute), ends: at(options.ends ?? 120),
    previous: options.previous ?? null,
  });
  desk.put('proved-' + name, holder, minute, { kind: 'prove-identity', invitation: proposed.invitation,
    proof: signed(key, 'enroll', proposed) });
  desk.put('accepted-' + name, 'supervisor', minute, { kind: 'decide-identity', invitation: proposed.invitation,
    decision: 'accepted', note: '独立验看合成身份材料' });
  return { credential: proposed.invitation, holder, key, office };
}

export function costs(extra = 20) {
  return { principalCents: 100_000, periodDays: 30,
    charges: [{ id: 'base-interest', kind: 'interest', label: '期限内利息', cents: 1000 },
      { id: 'delivery', kind: 'delivery', label: '交付费', cents: extra }],
    payments: [{ day: 0, principalCents: 0, charges: [{ id: 'delivery', cents: extra }] },
      { day: 30, principalCents: 100_000, charges: [{ id: 'base-interest', cents: 1000 }] }],
    explanation: '本说明只列本次合成实例的分项金额。' };
}

export function draft(desk, id, actor, minute, options = {}) {
  return desk.put(id, actor.office + '-preparer', minute, { kind: 'start-disclosure', holder: actor.holder,
    starts: at(options.starts ?? minute), ends: at(options.ends ?? 100), previous: options.previous ?? null,
    costs: options.costs ?? costs() });
}

export function issue(desk, id, actor, minute, options = {}) {
  const sheet = draft(desk, id, actor, minute, options);
  desk.put('check-' + id, actor.office + '-checker', minute, { kind: 'review-disclosure', disclosure: sheet.disclosure,
    seal: sheet.seal, decision: 'approved', note: '本次说明费用和计划一致' });
  return desk.put('issue-' + id, actor.office + '-preparer', options.publish ?? minute,
    { kind: 'publish-disclosure', disclosure: sheet.disclosure });
}

export function appoint(desk, id, actor, sheet, minute, until = minute + 12) {
  const challenge = desk.put(id, actor.office + '-explainer', minute, { kind: 'arrange', disclosure: sheet.disclosure,
    credential: actor.credential, until: at(until) });
  return { ...challenge, person: actor };
}

export const openInput = (session) => {
  const { person, ...body } = session;
  return { kind: 'open', session: body.session, proof: signed(person.key, 'open', body) };
};

export function receiveInput(session, id, view, format) {
  const { person, ...body } = session;
  return { kind: 'receive', session: body.session, viewed: view.viewed, format,
    proof: signed(person.key, 'received', { ...body, request: id, format, viewed: view.viewed }) };
}

export function decideInput(session, id, receipt, verdict) {
  const { person, ...body } = session;
  return { kind: 'decide', session: body.session, receipt: receipt.receipt, verdict,
    proof: signed(person.key, 'decide', { ...body, request: id, receipt: receipt.receipt,
      viewed: receipt.viewed, verdict, acknowledgement: 'disclosure-only' }) };
}

export function previewInput(session, format = 'standard') {
  const { person, ...body } = session;
  return { session: body.session, format, proof: signed(person.key, 'preview', { ...body, format }) };
}

export function receive(desk, session, minute, format = 'standard') {
  desk.put('open-' + session.session, session.holder, minute, openInput(session));
  const view = desk.read('preview', previewInput(session, format), minute, session.holder);
  const request = 'receipt-' + session.session;
  return desk.put(request, session.holder, minute, receiveInput(session, request, view, format));
}

export function confirm(desk, session, receipt, minute, verdict = 'confirmed') {
  const request = 'decision-' + session.session;
  return desk.put(request, session.holder, minute, decideInput(session, request, receipt, verdict));
}

export function pass(desk, id, decision, minute, office = 'west', until = minute + 25) {
  return desk.put(id, office + '-checker', minute, { kind: 'prepare-pass', decision: decision.decision, until: at(until) });
}

export function use(desk, id, packet, minute, office = 'west', purpose = 'file-review') {
  return desk.put(id, office + '-receiver', minute, { kind: 'use-pass', pass: packet.pass, seal: packet.seal, purpose });
}
