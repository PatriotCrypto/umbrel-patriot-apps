'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = () => ({
  version: 1,
  profile: {
    setup: false,
    name: '',
    bodyweight: null, // lb
    level: 'new', // new | some | exp
    tz: process.env.TZ || 'America/New_York',
    weeklyGoal: 4, // sessions a week you are aiming for
    theme: 'vice',
    focus: ['shoulders', 'calves', 'biceps', 'triceps', 'back', 'abs'],
    proteinPerLb: 0.8,
    restSound: true,
    equip: {
      bench: { have: true, min: 45, step: 5, max: 405 }, // bench press station: lightest setting (the empty bar), smallest jump, heaviest
      barbell: { have: true, min: 45, step: 5, max: 405 },
      db: { have: true, min: 5, step: 5, max: 50, list: null }, // list = exact dumbbell weights if they are not evenly spaced
      pullup: { have: false },
      bag: { have: true },
      rower: { have: true },
    },
    supps: [{ id: 'creatine', name: 'Creatine', dose: '5 g', on: true }],
  },
  lifts: {}, // exercise id -> { w, target, sets, fails, n, best, last }
  rot: {}, // which option a rotating slot is on
  active: null, // the session in progress
  sessions: [],
  body: [], // { date, weight, waist, chest, shoulders, biceps, calves }
  days: {}, // 'YYYY-MM-DD' -> { protein, supps: { id: true } }
  xp: 0,
  awards: {}, // achievement id -> when
});

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
function merge(base, over) {
  if (!isObj(over)) return base;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = isObj(base[k]) && isObj(over[k]) ? merge(base[k], over[k]) : over[k];
  return out;
}

class Store {
  constructor(dir) { this.dir = dir; this.file = path.join(dir, 'ironfront.json'); this.data = DEFAULTS(); this._t = null; }

  load() {
    fs.mkdirSync(this.dir, { recursive: true });
    try { this.data = merge(DEFAULTS(), JSON.parse(fs.readFileSync(this.file, 'utf8'))); }
    catch (e) {
      if (e.code !== 'ENOENT') { // keep the unreadable file rather than write over it
        try { fs.copyFileSync(this.file, `${this.file}.broken-${Date.now()}`); } catch { /* nothing to keep */ }
        console.error('Could not read saved data, starting fresh:', e.message);
      }
    }
    return this;
  }

  replace(raw) { this.data = merge(DEFAULTS(), raw); this.flush(); }
  touch() { clearTimeout(this._t); this._t = setTimeout(() => this.flush(), 400); this._t.unref?.(); }
  flush() {
    clearTimeout(this._t);
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
    // one rolling copy a day, a week deep, in case of a bad day
    try {
      const bdir = path.join(this.dir, 'backups');
      fs.mkdirSync(bdir, { recursive: true });
      const day = new Date().toISOString().slice(0, 10);
      const f = path.join(bdir, `ironfront-${day}.json`);
      if (!fs.existsSync(f)) {
        fs.copyFileSync(this.file, f);
        const old = fs.readdirSync(bdir).filter((n) => n.startsWith('ironfront-')).sort();
        while (old.length > 7) fs.unlinkSync(path.join(bdir, old.shift()));
      }
    } catch { /* backups are best effort */ }
  }
}

module.exports = { Store, DEFAULTS, merge };
