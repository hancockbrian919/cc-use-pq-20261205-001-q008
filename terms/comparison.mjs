import { hash, object, requireThat, utc } from '../core/input.mjs';
import { lookup } from '../core/db.mjs';
import { checkSeal } from './disclosures.mjs';
import { summarizeCosts } from './costs.mjs';

function changeSet(former, newer, key, describe) {
  const old = new Map(former.map((part) => [part[key], part]));
  const next = new Map(newer.map((part) => [part[key], part]));
  const keys = [...new Set([...old.keys(), ...next.keys()])];
  return keys.map((id) => {
    const before = old.get(id) ?? null;
    const after = next.get(id) ?? null;
    if (hash(before) === hash(after)) return null;
    return describe(id, before, after);
  }).filter(Boolean);
}

function byDay(former, newer) {
  return changeSet(former, newer, 'day', (day, before, after) => ({
    day, before, after, previousTotal: before ? paymentTotal(before) : 0,
    nextTotal: after ? paymentTotal(after) : 0,
  }));
}

function paymentTotal(payment) {
  return payment.charges.reduce((value, charge) => value + charge.cents, payment.principalCents);
}

export function compareDisclosures(db, raw, ctx) {
  object(raw, ['previous', 'next']);
  const prior = lookup(db, 'disclosure', raw.previous);
  const next = lookup(db, 'disclosure', raw.next);
  const who = db.operator(ctx.actor, ['preparer', 'checker', 'auditor']);
  requireThat(who.role === 'auditor' || who.outlet === next.outlet, 'operator_scope', '没有该说明的对照范围');
  requireThat(next.predecessor === prior.id && prior.subject === next.subject && prior.outlet === next.outlet,
    'disclosure_comparison', '只能对照同一办理点和主体的直接后续说明');
  const before = checkSeal(prior).costs;
  const after = checkSeal(next).costs;
  const source = summarizeCosts(before);
  const updated = summarizeCosts(after);
  const fees = changeSet(before.charges, after.charges, 'id', (id, former, next) => ({
    id, previous: former, next, centsDelta: (next?.cents ?? 0) - (former?.cents ?? 0),
  }));
  const schedule = byDay(before.payments, after.payments);
  return {
    previous: prior.id, next: next.id, previousSeal: prior.seal, nextSeal: next.seal,
    effectiveFrom: next.published_at === null ? null : utc(next.published_at),
    termsChanged: fees.length > 0 || schedule.length > 0 || before.periodDays !== after.periodDays ||
      before.explanation !== after.explanation,
    amounts: { previous: source, next: updated, totalDelta: updated.totalCents - source.totalCents },
    fees, schedule,
  };
}
