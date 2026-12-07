'use strict';
// Runs the whole app against the fake pool, with a week of made-up history, so the page can be looked at.
const fs = require('fs'), os = require('os'), path = require('path');
const { createApp } = require('../server');
const { start, makeState, ADDR } = require('./mockpool');

(async () => {
  const mock = await start(makeState(), 3998);
  const app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'bh-demo-')) });
  const { store } = app;
  store.saveSettings({ ...store.settings, poolUrl: mock.url, addresses: [{ address: ADDR, label: 'Home fleet' }] });
  const now = Date.now();
  for (let t = now - 7 * 86400000; t < now - 3600000; t += 300000) {
    const base = 24e12 + Math.sin(t / 5e6) * 3e12 + Math.sin(t / 7e5) * 1e12;
    store.history.push({ t, h: base, m: 13, a: { [ADDR]: base * 0.55 }, w: { [ADDR]: 3 } });
  }
  store.state.events.push({ id: '1', t: now - 3600000 * 5, kind: 'record', title: 'New best share', body: '9.08 G from a hbminer. The pool just set a record.', priority: 3 });
  store.state.events.push({ id: '2', t: now - 3600000 * 30, kind: 'offline', title: 'desk-nerd went quiet', body: 'desk-nerd (Home fleet) has not sent a share for 10 minutes. Last speed 520 GH/s.', priority: 4 });
  await new Promise((r) => app.server.listen(3999, '127.0.0.1', r));
  app.poller.start();
  console.log('demo on http://127.0.0.1:3999');
})();
