import { array, canonical, digest, hash, integer, object, requireThat } from './input.mjs';
import { audit } from './audit.mjs';

const tables = [
  ['desk', ['singleton', 'id']],
  ['outlet', ['id', 'label']],
  ['operator', ['id', 'outlet', 'role']],
  ['enrollment', ['id', 'holder', 'outlet', 'public_key', 'fingerprint', 'nonce', 'starts', 'ends', 'expires',
    'registrar', 'predecessor', 'proof', 'accepted_at', 'decision', 'supervisor', 'decision_note', 'decided_at',
    'proof_at', 'closed_at', 'closure', 'close_note', 'closer']],
  ['disclosure', ['id', 'outlet', 'subject', 'predecessor', 'component', 'seal', 'starts', 'ends', 'created_at',
    'preparer', 'checker', 'reviewed_at', 'review', 'review_note', 'published_at', 'replaced_at', 'retired_at', 'retirement']],
  ['session', ['id', 'disclosure', 'credential', 'officer', 'nonce', 'created_at', 'deadline',
    'opened_at', 'opening', 'closed_at', 'closing']],
  ['receipt', ['id', 'session', 'at', 'proof', 'format', 'view_hash']],
  ['decision', ['id', 'session', 'receipt', 'at', 'verdict', 'proof', 'restricted_at', 'reason']],
  ['handoff', ['id', 'decision', 'outlet', 'officer', 'issued_at', 'expires', 'packet', 'seal', 'voided_at', 'void_reason']],
  ['use_record', ['id', 'handoff', 'officer', 'at', 'purpose']],
  ['response', ['id', 'used', 'officer', 'at', 'resolution', 'successor', 'note']],
  ['journal', ['seq', 'request', 'operator', 'happened_at', 'action', 'input_hash', 'output', 'output_hash', 'parent', 'hash']],
];

const format = 'county-disclosure-checkpoint/1';
const maxRows = 30_000;
export const archiveBytes = 25 * 1024 * 1024;

function snapshots(db) {
  return Object.fromEntries(tables.map(([table, columns]) => {
    const rows = db.all('SELECT ' + columns.join(',') + ' FROM ' + table + ' ORDER BY rowid LIMIT ?', maxRows + 1);
    requireThat(rows.length <= maxRows, 'archive_size', '台账超出本次归档的容量');
    return [table, rows.map((row) => Object.fromEntries(columns.map((key) => [key, row[key]])))];
  }));
}

function parseCheckpoint(value) {
  object(value, ['desk', 'sequence', 'hash', 'state']);
  integer(value.sequence, 1, Number.MAX_SAFE_INTEGER);
  digest(value.hash);
  digest(value.state);
  return value;
}

function compare(state, anchor) {
  requireThat(hash(state) === anchor.state && state.desk.length === 1 && state.desk[0].id === anchor.desk &&
    state.journal.length === anchor.sequence && state.journal.at(-1)?.hash === anchor.hash,
  'archive_anchor', '归档与独立保存的检查点不符');
}

function source(value) {
  object(value, ['format', 'tables']);
  requireThat(value.format === format, 'archive_format', '未知归档格式');
  object(value.tables, tables.map(([table]) => table));
  return Object.fromEntries(tables.map(([table, columns]) => {
    const rows = array(value.tables[table], 0, maxRows, (row) => {
      object(row, columns);
      requireThat(columns.every((field) => row[field] === null || typeof row[field] === 'string' ||
        Number.isSafeInteger(row[field])), 'archive_row', '归档字段类型无法恢复');
      return row;
    });
    return [table, rows];
  }));
}

export function checkpoint(db, actor) {
  const current = audit(db, actor, null);
  const state = snapshots(db);
  const value = { desk: db.desk(), sequence: current.sequence, hash: current.hash, state: hash(state) };
  compare(state, value);
  return value;
}

export function backup(db, actor, raw) {
  db.operator(actor, ['auditor']);
  const expected = parseCheckpoint(raw);
  const state = snapshots(db);
  compare(state, expected);
  const payload = { format, tables: state };
  requireThat(Buffer.byteLength(canonical(payload)) <= archiveBytes - 1, 'archive_size', '超过可恢复的归档字节数');
  return payload;
}

export function restore(db, actor, data, raw) {
  requireThat(!db.get('SELECT 1 FROM desk') && !db.get('SELECT 1 FROM journal'),
    'restore_target', '只能恢复到未建账的空数据库');
  const expected = parseCheckpoint(raw);
  const state = source(data);
  requireThat(state.operator.some((row) => row.id === actor && row.role === 'auditor'),
    'operator_scope', '恢复人必须是归档中的审计员');
  compare(state, expected);
  for (const [table, columns] of tables) {
    const insert = 'INSERT INTO ' + table + '(' + columns.join(',') + ') VALUES (' + columns.map(() => '?').join(',') + ')';
    for (const row of state[table]) db.put(insert, ...columns.map((column) => row[column]));
  }
  const actual = snapshots(db);
  compare(actual, expected);
  const result = audit(db, actor, { sequence: expected.sequence, hash: expected.hash });
  requireThat(result.sequence === expected.sequence, 'archive_head', '恢复后的流水末项不同');
  return { restored: true, desk: expected.desk, ...result };
}
