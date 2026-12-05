import { requireThat } from './input.mjs';
import { inspectJournal } from './journal.mjs';
import { checkSeal } from '../terms/disclosures.mjs';
import { originalIdentity } from '../identity/credentials.mjs';
import { verifyMeeting } from '../meeting/custody.mjs';
import { verifyPassPacket } from '../handoff/passes.mjs';

function relation(db, query, code) {
  requireThat(db.get(query) === undefined, code, '发现不一致的业务引用');
}

export function audit(db, actor, anchor) {
  const current = inspectJournal(db, actor, anchor);
  requireThat(db.all('PRAGMA foreign_key_check').length === 0, 'database_reference', '存在无效引用');
  const identities = db.all(`SELECT * FROM enrollment WHERE decision='accepted' ORDER BY id`);
  for (const row of identities) originalIdentity(db, row);
  const sheets = db.all('SELECT * FROM disclosure ORDER BY id');
  for (const row of sheets) checkSeal(row);
  const decisions = db.all('SELECT * FROM decision ORDER BY id');
  for (const row of db.all('SELECT * FROM session ORDER BY id')) verifyMeeting(db, row);
  const passes = db.all('SELECT * FROM handoff ORDER BY id');
  for (const row of passes) verifyPassPacket(db, row);
  relation(db, `SELECT e.id FROM enrollment e JOIN enrollment older ON e.predecessor=older.id
    WHERE e.outlet<>older.outlet OR e.holder<>older.holder OR (e.decision='accepted' AND
    (older.closed_at IS NULL OR older.closed_at>e.accepted_at)) LIMIT 1`, 'identity_lineage_audit');
  relation(db, `SELECT d.id FROM disclosure d JOIN operator a ON a.id=d.preparer
    LEFT JOIN operator c ON c.id=d.checker LEFT JOIN disclosure prior ON prior.id=d.predecessor
    WHERE a.outlet<>d.outlet OR a.role<>'preparer'
    OR (d.review IS NOT NULL AND (c.outlet<>d.outlet OR c.role<>'checker' OR c.id=a.id OR d.reviewed_at<d.created_at))
    OR (d.published_at IS NOT NULL AND (d.review IS NOT 'approved' OR d.published_at<d.reviewed_at
    OR d.published_at<d.starts OR d.published_at>=d.ends))
    OR (prior.id IS NOT NULL AND (prior.subject<>d.subject OR prior.outlet<>d.outlet OR
    (d.published_at IS NOT NULL AND (prior.published_at IS NULL OR prior.published_at>d.published_at)))) LIMIT 1`,
  'disclosure_lineage_audit');
  relation(db, `SELECT s.id FROM session s JOIN enrollment e ON e.id=s.credential JOIN disclosure d ON d.id=s.disclosure
    JOIN operator a ON a.id=s.officer WHERE a.role<>'explainer' OR a.outlet<>d.outlet OR e.holder<>d.subject OR e.outlet<>d.outlet
    OR e.accepted_at>s.created_at OR e.starts>s.created_at OR d.published_at>s.created_at
    OR s.deadline>e.ends OR s.deadline>d.ends OR s.deadline-s.created_at>1800000 LIMIT 1`, 'session_audit');
  relation(db, `SELECT u.id FROM use_record u JOIN handoff p ON p.id=u.handoff JOIN operator a ON a.id=u.officer
    WHERE a.role<>'receiver' OR a.outlet<>p.outlet OR u.at<p.issued_at OR u.at>=p.expires
    OR (p.voided_at IS NOT NULL AND u.at>p.voided_at) LIMIT 1`, 'use_audit');
  relation(db, `SELECT r.id FROM response r JOIN use_record u ON u.id=r.used LEFT JOIN use_record v ON v.id=r.successor
    JOIN handoff h ON h.id=u.handoff WHERE r.officer<>u.officer OR r.at<u.at OR h.voided_at IS NULL OR r.at<h.voided_at
    OR (r.resolution='removed' AND v.id IS NOT NULL) OR (r.resolution='replaced' AND
    (v.id IS NULL OR v.officer<>u.officer OR v.purpose<>u.purpose OR v.at>r.at)) LIMIT 1`, 'response_audit');
  relation(db, `SELECT d.id FROM decision d JOIN session s ON s.id=d.session
    JOIN enrollment e ON e.id=s.credential JOIN disclosure q ON q.id=s.disclosure
    LEFT JOIN handoff h ON h.decision=d.id
    WHERE (d.restricted_at IS NULL AND (q.replaced_at IS NOT NULL OR q.retired_at IS NOT NULL OR e.closure='suspect'))
    OR (d.restricted_at IS NOT NULL AND (d.restricted_at<d.at OR d.reason IS NULL))
    OR (h.id IS NOT NULL AND ((h.voided_at IS NULL)<>(d.restricted_at IS NULL) OR h.voided_at<d.restricted_at))
    LIMIT 1`, 'restriction_audit');
  relation(db, `SELECT r.id FROM response r JOIN use_record u ON u.id=r.used JOIN use_record v ON v.id=r.successor
    JOIN handoff a ON a.id=u.handoff JOIN decision da ON da.id=a.decision JOIN session sa ON sa.id=da.session
    JOIN handoff b ON b.id=v.handoff JOIN decision db ON db.id=b.decision JOIN session sb ON sb.id=db.session
    JOIN disclosure qa ON qa.id=sa.disclosure JOIN disclosure qb ON qb.id=sb.disclosure
    WHERE r.resolution='replaced' AND (qb.predecessor IS NOT qa.id OR qb.outlet<>qa.outlet
    OR qb.subject<>qa.subject OR qb.ends<=r.at OR (b.voided_at IS NOT NULL AND b.voided_at<r.at)) LIMIT 1`,
  'successor_audit');
  relation(db, `SELECT h.id FROM handoff h JOIN operator o ON o.id=h.officer
    JOIN decision d ON d.id=h.decision JOIN session s ON s.id=d.session JOIN disclosure q ON q.id=s.disclosure
    WHERE o.role<>'checker' OR o.outlet<>h.outlet OR h.officer=s.officer OR h.outlet<>q.outlet
    OR h.issued_at<q.published_at OR h.expires>q.ends OR h.expires-h.issued_at>86400000
    OR (q.replaced_at IS NOT NULL AND h.issued_at>q.replaced_at)
    OR (q.retired_at IS NOT NULL AND h.issued_at>q.retired_at) LIMIT 1`, 'pass_issue_audit');
  relation(db, `SELECT s.id FROM session s JOIN disclosure q ON q.id=s.disclosure JOIN enrollment e ON e.id=s.credential
    WHERE s.closed_at IS NULL AND ((q.replaced_at IS NOT NULL AND s.deadline>q.replaced_at)
    OR (q.retired_at IS NOT NULL AND s.deadline>q.retired_at) OR (e.closed_at IS NOT NULL AND s.deadline>e.closed_at))
    LIMIT 1`, 'meeting_closure_audit');
  return { ...current, healthy: true, identities: identities.length, sheets: sheets.length,
    decisions: decisions.length, passes: passes.length };
}
