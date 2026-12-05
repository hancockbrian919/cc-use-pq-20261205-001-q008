import { DatabaseSync } from 'node:sqlite';
import { id, requireThat } from './input.mjs';
import { schema } from './schema.mjs';

export class Ledger {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA trusted_schema=OFF;');
    this.db.exec(schema);
  }

  get(sql, ...args) {
    return this.db.prepare(sql).get(...args);
  }

  all(sql, ...args) {
    return this.db.prepare(sql).all(...args);
  }

  put(sql, ...args) {
    return this.db.prepare(sql).run(...args);
  }

  transaction(operation) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = operation();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  desk() {
    const value = this.get('SELECT id FROM desk');
    requireThat(value, 'initialize', '请先建立台账');
    return value.id;
  }

  operator(actor, roles, office = null) {
    const row = this.get('SELECT * FROM operator WHERE id=?', id(actor));
    requireThat(row && roles.includes(row.role) && (office === null || row.outlet === office),
      'operator_scope', '操作员没有本办理权限');
    return row;
  }

  close() {
    this.db.close();
  }
}

const objects = new Map([
  ['outlet', '办理点'], ['enrollment', '签署凭据'], ['disclosure', '费用说明'], ['session', '说明会话'],
  ['receipt', '领取回证'], ['decision', '签署决定'], ['handoff', '内部交接'], ['use_record', '交接使用'],
]);

export function lookup(db, table, key) {
  const name = objects.get(table);
  requireThat(name, 'object_type', '无此业务对象');
  const row = db.get('SELECT * FROM ' + table + ' WHERE id=?', id(key));
  requireThat(row, 'missing', '未找到' + name);
  return row;
}
