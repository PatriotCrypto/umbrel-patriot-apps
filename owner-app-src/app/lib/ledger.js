'use strict';
// Share register: every change is an append-only transaction; holdings are always computed by replaying them.
const db = require('./db');
const { bad } = require('./util');

function replay(txns, asOf, authorized) {
  const voided = new Set(txns.filter((t) => t.type === 'void').map((t) => t.void_of));
  const seq = txns.filter((t) => t.type !== 'void' && !voided.has(t.id))
    .sort((a, b) => (a.txn_date < b.txn_date ? -1 : a.txn_date > b.txn_date ? 1 : a.id - b.id));
  const bal = new Map();
  let outstanding = 0;
  const errors = [];
  const add = (h, n) => bal.set(h, (bal.get(h) || 0) + n);
  for (const t of seq) {
    if (asOf && t.txn_date > asOf) break;
    const label = t.id === Number.MAX_SAFE_INTEGER ? 'this entry' : `entry #${t.id}`;
    if (t.type === 'issuance') { add(t.to_holder_id, t.shares); outstanding += t.shares; }
    else if (t.type === 'redemption') {
      if ((bal.get(t.from_holder_id) || 0) < t.shares) errors.push(`${label} (${t.txn_date}) would leave a holder with negative shares.`);
      add(t.from_holder_id, -t.shares); outstanding -= t.shares;
    } else if (t.type === 'transfer') {
      if ((bal.get(t.from_holder_id) || 0) < t.shares) errors.push(`${label} (${t.txn_date}) would leave a holder with negative shares.`);
      add(t.from_holder_id, -t.shares); add(t.to_holder_id, t.shares);
    } else if (t.type === 'restatement') {
      const lines = JSON.parse(t.lines_json || '[]');
      bal.clear(); outstanding = 0;
      for (const l of lines) { bal.set(l.holder_id, l.shares); outstanding += l.shares; }
    }
    if (authorized && outstanding > authorized) errors.push(`${label} (${t.txn_date}) would put outstanding shares above the authorized amount.`);
  }
  const balances = [...bal.entries()].filter(([, s]) => s !== 0).map(([holder_id, shares]) => ({ holder_id, shares }));
  return { balances, outstanding, errors };
}

const loadTxns = () => db.all('SELECT * FROM share_txns ORDER BY txn_date, id');

function capTable(asOf) {
  const rules = db.getRules();
  const r = replay(loadTxns(), asOf, null);
  const names = new Map(db.all('SELECT id,name FROM holders').map((h) => [h.id, h.name]));
  const rows = r.balances.map((b) => ({
    holder_id: b.holder_id, name: names.get(b.holder_id) || '(unknown)', shares: b.shares,
    pct: r.outstanding ? (b.shares / r.outstanding) * 100 : 0
  })).sort((a, b) => b.shares - a.shares || a.name.localeCompare(b.name));
  return { asOf: asOf || db.todayStr(), outstanding: r.outstanding, authorized: rules.authorized_shares, rows };
}

function holdersWithShares(asOf) { return capTable(asOf).rows.map((r) => ({ id: r.holder_id, name: r.name })); }

// Checks a proposed entry against the whole history (so a back-dated entry cannot break a later one).
function assertValid(candidate) {
  const rules = db.getRules();
  const all = [...loadTxns(), { ...candidate, id: candidate.id ?? Number.MAX_SAFE_INTEGER }];
  const r = replay(all, null, rules.authorized_shares);
  if (r.errors.length) throw bad(r.errors[0]);
}

module.exports = { replay, loadTxns, capTable, holdersWithShares, assertValid };
