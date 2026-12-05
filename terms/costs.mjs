import { array, choose, distinct, hash, id, integer, object, requireThat, word } from '../core/input.mjs';

const feeKinds = ['interest', 'service', 'delivery', 'guarantee', 'other'];

export function prepareCosts(raw) {
  object(raw, ['principalCents', 'periodDays', 'charges', 'payments', 'explanation']);
  const principal = integer(raw.principalCents, 1, 100_000_000);
  const days = integer(raw.periodDays, 1, 3650);
  const charges = distinct(array(raw.charges, 1, 16, (item) => {
    object(item, ['id', 'kind', 'label', 'cents']);
    return { id: id(item.id), kind: choose(item.kind, feeKinds), label: word(item.label, 160),
      cents: integer(item.cents, 0, 30_000_000) };
  }), (item) => item.id);
  requireThat(charges.filter((charge) => charge.kind === 'interest').length === 1,
    'interest_line', '须单独列明一项利息，即使为零');
  const payments = distinct(array(raw.payments, 1, 36, (row) => {
    object(row, ['day', 'principalCents', 'charges']);
    const allocated = distinct(array(row.charges, 0, 16, (entry) => {
      object(entry, ['id', 'cents']);
      const fee = charges.find(({ id: feeId }) => feeId === entry.id);
      requireThat(fee, 'unknown_fee', '付款中含有未明示的费用');
      return { id: fee.id, cents: integer(entry.cents, 1, fee.cents) };
    }), (entry) => entry.id).sort((left, right) => left.id.localeCompare(right.id, 'en'));
    const cents = integer(row.principalCents, 0, principal);
    requireThat(cents > 0 || allocated.length > 0, 'empty_payment', '付款计划不能有空期');
    return { day: integer(row.day, 0, days), principalCents: cents, charges: allocated };
  }), (row) => row.day).sort((a, b) => a.day - b.day);
  requireThat(payments.reduce((sum, row) => sum + row.principalCents, 0) === principal, 'principal_total', '还款计划的本金不平');
  requireThat(payments.every((row) => row.day !== 0 || row.principalCents === 0), 'first_day', '首日只能列明到期费用');
  const totals = new Map(charges.map((item) => [item.id, 0]));
  for (const row of payments) {
    for (const part of row.charges) totals.set(part.id, totals.get(part.id) + part.cents);
  }
  requireThat(charges.every((item) => totals.get(item.id) === item.cents), 'fee_total', '每一类费用须与计划完整对账');
  return { principalCents: principal, periodDays: days, charges: charges.sort((a, b) => a.id.localeCompare(b.id, 'en')),
    payments, explanation: word(raw.explanation, 900) };
}

export function summarizeCosts(costs) {
  const chargesCents = costs.charges.reduce((sum, item) => sum + item.cents, 0);
  const upfrontCents = (costs.payments.find((row) => row.day === 0)?.charges ?? []).reduce((sum, row) => sum + row.cents, 0);
  return { principalCents: costs.principalCents, chargesCents, upfrontCents,
    totalCents: costs.principalCents + chargesCents, periodDays: costs.periodDays };
}

export function printableCosts(costs, format) {
  const summary = summarizeCosts(costs);
  const feeRows = costs.charges.map((item) => ({ ...item }));
  const payments = costs.payments.map((item) => ({
    ...item, totalCents: item.principalCents + item.charges.reduce((sum, fee) => sum + fee.cents, 0),
  }));
  choose(format, ['standard', 'read-aloud']);
  return { format, summary, feeRows, payments, explanation: costs.explanation };
}

const cents = (value) => String(Math.floor(value / 100)) + '.' + String(value % 100).padStart(2, '0');

export function spokenCosts(contents) {
  const { summary, feeRows, payments } = contents;
  return [
    '本金 ' + cents(summary.principalCents) + ' 元',
    ...feeRows.map((item) => item.label + ' ' + cents(item.cents) + ' 元'),
    ...payments.map((item) => '第 ' + item.day + ' 日应付 ' + cents(item.totalCents) + ' 元'),
    '合计 ' + cents(summary.totalCents) + ' 元',
    contents.explanation,
  ];
}

export function viewCosts(costs, format) {
  const content = printableCosts(costs, format);
  const view = format === 'read-aloud' ? { ...content, spoken: spokenCosts(content) } : content;
  return { view, digest: hash(view) };
}
