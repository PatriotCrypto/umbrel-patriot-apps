'use strict';
// JSON file store: atomic writes, a rolling daily backup, and a one-time safety
// copy of the old 0.4.x file before it is converted.

const fs = require('fs');
const path = require('path');
const { uid, COLL, normalize, cleanSettings } = require('./data');

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'data.json');
    this.backupDir = path.join(dir, 'backups');
    fs.mkdirSync(this.backupDir, { recursive: true });
    this.timer = null;
    this.fresh = false;
    this.migrated = false;
    this.data = this._load();
  }

  _blank() {
    return { v: 2, settings: cleanSettings(null, null), members: [], food: [], water: [], animals: [], plots: [], feed: [], fuel: [], supplies: [] };
  }

  _load() {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') {
        try { fs.copyFileSync(this.file, this.file + '.corrupt-' + Date.now()); } catch (e2) { /* ignore */ }
        raw = this._latestBackup();
      }
    }
    if (!raw) { this.fresh = true; return this._blank(); }
    if (raw.v !== 2) {
      // keep everything the old version stored, untouched, before converting
      try { fs.copyFileSync(this.file, path.join(this.backupDir, 'before-0.5-upgrade.json')); } catch (e) { /* best effort */ }
      this.migrated = true;
    }
    const d = normalize(raw) || this._blank();
    if (this.migrated) { this.data = d; this.flush(); }
    return d;
  }

  _latestBackup() {
    try {
      const files = fs.readdirSync(this.backupDir).filter((f) => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
      if (!files.length) return null;
      return JSON.parse(fs.readFileSync(path.join(this.backupDir, files[files.length - 1]), 'utf8'));
    } catch (e) { return null; }
  }

  replaceAll(raw) {
    const d = normalize(raw);
    if (!d) throw new Error('Not a valid backup');
    this.data = d;
    this.flush();
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 250);
    if (this.timer.unref) this.timer.unref();
  }

  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  dailyBackup(today) {
    const f = path.join(this.backupDir, `data-${today}.json`);
    try {
      if (fs.existsSync(f)) return;
      this.flush();
      fs.copyFileSync(this.file, f);
      const files = fs.readdirSync(this.backupDir).filter((n) => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
      while (files.length > 7) fs.unlinkSync(path.join(this.backupDir, files.shift()));
    } catch (e) { /* best effort */ }
  }

  find(name, id) { return this.data[name].find((x) => x.id === id); }

  add(name, doc) {
    const now = new Date().toISOString();
    const rec = Object.assign({ id: uid(), created: now, updated: now }, doc);
    this.data[name].push(rec);
    this.save();
    return rec;
  }

  update(name, id, doc) {
    const i = this.data[name].findIndex((x) => x.id === id);
    if (i < 0) return null;
    const old = this.data[name][i];
    const rec = Object.assign({}, doc, { id: old.id, created: old.created, updated: new Date().toISOString() });
    this.data[name][i] = rec;
    this.save();
    return rec;
  }

  remove(name, id) {
    const i = this.data[name].findIndex((x) => x.id === id);
    if (i < 0) return null;
    const [gone] = this.data[name].splice(i, 1);
    this.save();
    return gone;
  }
}

module.exports = { Store, COLL };
