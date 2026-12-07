'use strict';
// A stand-in for a Public Pool server, with the same response shapes as the real one.
const http = require('http');

const ADDR = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';

function makeState(now = Date.now()) {
  const iso = (ms) => new Date(ms).toISOString();
  const chart = [];
  for (let i = 144; i > 0; i--) chart.push({ label: iso(now - i * 600000), data: 24e12 + Math.sin(i / 9) * 2.5e12 });
  return {
    pool: { totalHashRate: 25.02e12, blockHeight: 979171, totalMiners: 13, blocksFound: [], fee: 0 },
    network: { blocks: 979171, currentblockweight: 3999933, currentblocktx: 3526, difficulty: 145088938867954.3, networkhashps: 9.657e20, pooledtx: 97328, chain: 'main' },
    info: {
      blockData: [],
      userAgents: [
        { userAgent: 'hbminer', count: 1, bestDifficulty: 9082820163.5, totalHashRate: 8.17e12 },
        { userAgent: 'cgminer', count: 1, bestDifficulty: 7589272.1, totalHashRate: 7.06e12 },
        { userAgent: 'NerdQAxe++', count: 1, bestDifficulty: 20169393.6, totalHashRate: 5.17e12 },
        { userAgent: 'bitair', count: 1, bestDifficulty: 10050780.2, totalHashRate: 1.41e12 },
        { userAgent: 'NerdAxe', count: 3, bestDifficulty: 321122681.4, totalHashRate: 1.23e12 },
        { userAgent: 'NerdMiner', count: 4, bestDifficulty: 0.30, totalHashRate: 1339494 },
      ],
      highScores: [
        { updatedAt: '2026-09-22 16:53:02', bestDifficulty: 82107040117.19, bestDifficultyUserAgent: 'NerdQAxe++' },
        { updatedAt: '2026-03-25 22:15:36', bestDifficulty: 27018776179.3, bestDifficultyUserAgent: 'hbminer' },
        { updatedAt: '2026-11-30 04:29:45', bestDifficulty: 16410031534.1, bestDifficultyUserAgent: 'cgminer' },
      ],
      uptime: '3 days',
    },
    chart,
    clients: {
      [ADDR]: {
        bestDifficulty: 9082820163.5,
        workersCount: 3,
        workers: [
          { sessionId: 'a1b2c3d4', name: 'office-hb', bestDifficulty: '9082820163.55', hashRate: 8.17e12, startTime: iso(now - 86400000 * 2), lastSeen: iso(now - 20000) },
          { sessionId: 'e5f6a7b8', name: 'garage-q', bestDifficulty: '20169393.62', hashRate: 5.17e12, startTime: iso(now - 86400000), lastSeen: iso(now - 30000) },
          { sessionId: 'c9d0e1f2', name: 'desk-nerd', bestDifficulty: '321122681.40', hashRate: 5.2e11, startTime: iso(now - 3600000), lastSeen: iso(now - 15000) },
        ],
      },
    },
    down: false,
  };
}

function start(state, port = 0) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const out = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (state.down) return out(503, { error: 'down' });
    if (u.pathname === '/api/pool') return out(200, state.pool);
    if (u.pathname === '/api/network') return out(200, state.network);
    if (u.pathname === '/api/info') return out(200, state.info);
    if (u.pathname === '/api/info/chart') return out(200, state.chart);
    const m = u.pathname.match(/^\/api\/client\/([A-Za-z0-9]+)$/);
    if (m) return out(200, state.clients[m[1]] || { workersCount: 0, workers: [] });
    out(404, { error: 'nope' });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, url: 'http://127.0.0.1:' + server.address().port, state })));
}

module.exports = { start, makeState, ADDR };
