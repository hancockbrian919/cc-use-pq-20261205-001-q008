import { array, choose, distinct, id, object, requireThat, word } from './input.mjs';

const officeRoles = ['preparer', 'checker', 'explainer', 'receiver'];
const globalRoles = ['registrar', 'supervisor', 'auditor'];

export function initialize(db, raw, ctx) {
  object(raw, ['kind', 'desk', 'outlets', 'operators']);
  requireThat(!db.get('SELECT 1 FROM desk'), 'initialized', '台账已经建立');
  const outlets = distinct(array(raw.outlets, 1, 30, (item) => {
    object(item, ['id', 'label']);
    return { id: id(item.id), label: word(item.label) };
  }), (item) => item.id);
  const sites = new Set(outlets.map((item) => item.id));
  const operators = distinct(array(raw.operators, 7, 200, (item) => {
    object(item, ['id', 'outlet', 'role']);
    const role = choose(item.role, [...globalRoles, ...officeRoles]);
    requireThat(officeRoles.includes(role) ? sites.has(item.outlet) : item.outlet === null,
      'outlet_roles', '办理点岗位必须有所属网点');
    return { id: id(item.id), outlet: item.outlet, role };
  }), (item) => item.id);
  requireThat(operators.some((row) => row.id === ctx.actor && row.role === 'registrar') &&
    globalRoles.every((role) => operators.some((row) => row.role === role)) &&
    outlets.every((site) => officeRoles.every((role) => operators.some((row) => row.outlet === site.id && row.role === role))),
  'registry_roles', '每处办理点需要相互独立的经办岗位和统一监督岗位');
  const desk = id(raw.desk);
  db.put('INSERT INTO desk VALUES (1,?)', desk);
  for (const row of outlets) db.put('INSERT INTO outlet VALUES (?,?)', row.id, row.label);
  for (const row of operators) db.put('INSERT INTO operator VALUES (?,?,?)', row.id, row.outlet, row.role);
  return { desk, outlets: outlets.length, operators: operators.length };
}
