import { createHash } from 'node:crypto';

export class Failure extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function requireThat(condition, code, message) {
  if (!condition) throw new Failure(code, message);
}

export function object(value, keys, optional = []) {
  requireThat(value && Object.getPrototypeOf(value) === Object.prototype, 'object', '材料须是 JSON 对象');
  requireThat(keys.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => keys.includes(key) || optional.includes(key)), 'fields', '字段不合规');
  return value;
}

export function word(value, size = 300) {
  requireThat(typeof value === 'string' && value.trim() === value && value.length > 0 &&
    Buffer.byteLength(value) <= size && !/[\u0000-\u001f\u007f]/.test(value), 'text', '文字长度或内容不合规');
  return value;
}

export function id(value) {
  requireThat(typeof value === 'string' && /^[a-z][a-z0-9-]{0,55}$/.test(value),
    'identifier', '代号须以小写字母开头，由字母、数字或连字符组成');
  return value;
}

export function choose(value, choices) {
  requireThat(choices.includes(value), 'choice', '选项不在允许范围');
  return value;
}

export function integer(value, min, max) {
  requireThat(Number.isSafeInteger(value) && value >= min && value <= max, 'integer', '整数不在允许范围');
  return value;
}

export function array(value, min, max, parse) {
  requireThat(Array.isArray(value) && value.length >= min && value.length <= max, 'array', '材料数量不合规');
  return value.map(parse);
}

export function distinct(values, key = (value) => value) {
  requireThat(new Set(values.map(key)).size === values.length, 'duplicate', '材料不能重复');
  return values;
}

export function time(value) {
  requireThat(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value),
    'time', '需要毫秒精度的 UTC 时间');
  const result = Date.parse(value);
  requireThat(Number.isFinite(result) && utc(result) === value, 'time', 'UTC 时间不合规');
  return result;
}

export const utc = (value) => new Date(value).toISOString();
export const within = (at, from, until) => from <= at && at < until;

export function canonical(value, depth = 0) {
  requireThat(depth <= 32, 'value_depth', '签署材料层级过深');
  if (value === null || ['boolean', 'string'].includes(typeof value) || Number.isSafeInteger(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => canonical(item, depth + 1)).join(',') + ']';
  requireThat(value && [Object.prototype, null].includes(Object.getPrototypeOf(value)), 'value', '不支持签署此数据类型');
  const names = Object.keys(value).sort();
  const fields = names.map((name) => {
    const key = JSON.stringify(name);
    return key + ':' + canonical(value[name], depth + 1);
  });
  return '{' + fields.join(',') + '}';
}

export function hash(value) {
  return createHash('sha256').update(canonical(value), 'utf8').digest('hex');
}

export function digest(value) {
  requireThat(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), 'digest', '需要 SHA-256 摘要');
  return value;
}

export function page(value) {
  return { after: value.after === undefined || value.after === null ? '' : id(value.after),
    limit: value.limit === undefined ? 50 : integer(value.limit, 1, 100) };
}

export function scopedRow(rows, limit, convert, key = 'id') {
  return { items: rows.slice(0, limit).map(convert), next: rows.length > limit ? rows[limit - 1][key] : null };
}
