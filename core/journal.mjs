import { canonical, digest, hash, integer, requireThat, utc } from './input.mjs';

const genesis = '0'.repeat(64);

export function head(db) {
  return db.get('SELECT seq, hash, happened_at FROM journal ORDER BY seq DESC LIMIT 1') ??
    { seq: 0, hash: genesis, happened_at: -Infinity };
}

function eventHash(row) {
  return hash({ seq: row.seq, request: row.request, operator: row.operator, at: row.happened_at,
    action: row.action, input: row.input_hash, output: row.output_hash, parent: row.parent });
}

export function replay(db, ctx, raw) {
  const entry = db.get('SELECT * FROM journal WHERE request=?', ctx.id);
  if (!entry) return null;
  requireThat(entry.operator === ctx.actor && entry.input_hash === hash(raw), 'request_conflict', '请求号已用于其他办理');
  const result = JSON.parse(entry.output);
  requireThat(entry.output_hash === hash(result), 'journal', '原回证已不一致');
  return { sequence: entry.seq, hash: entry.hash, result, repeated: true };
}

export function append(db, ctx, raw, result, previous) {
  const entry = { seq: previous.seq + 1, request: ctx.id, operator: ctx.actor, happened_at: ctx.now,
    action: raw.kind, input_hash: hash(raw), output_hash: hash(result), parent: previous.hash };
  const seal = eventHash(entry);
  db.put('INSERT INTO journal VALUES (?,?,?,?,?,?,?,?,?,?)', entry.seq, ctx.id, ctx.actor, ctx.now,
    entry.action, entry.input_hash, canonical(result), entry.output_hash, entry.parent, seal);
  return { sequence: entry.seq, hash: seal, result, repeated: false };
}

export function inspectJournal(db, actor, anchor) {
  db.operator(actor, ['auditor']);
  const cells = db.all('SELECT * FROM journal ORDER BY seq');
  let previous = { seq: 0, hash: genesis, happened_at: -Infinity };
  for (const cell of cells) {
    requireThat(cell.seq === previous.seq + 1 && cell.parent === previous.hash && cell.happened_at >= previous.happened_at &&
      cell.output_hash === hash(JSON.parse(cell.output)) && cell.hash === eventHash(cell), 'journal', '流水检查失败');
    previous = cell;
  }
  if (anchor) {
    const sequence = integer(anchor.sequence, 0, previous.seq);
    requireThat((sequence === 0 ? genesis : cells[sequence - 1].hash) === digest(anchor.hash),
      'anchor', '与另行保存的检查点不符');
  }
  return { sequence: previous.seq, hash: previous.hash };
}

export function events(db, actor, after, limit) {
  db.operator(actor, ['auditor']);
  return db.all(`SELECT seq,request,operator,action,happened_at,input_hash,output_hash,hash FROM journal
    WHERE seq>? ORDER BY seq LIMIT ?`, integer(after, 0, Number.MAX_SAFE_INTEGER), integer(limit, 1, 100))
    .map(({ happened_at, ...row }) => ({ ...row, at: utc(happened_at) }));
}
