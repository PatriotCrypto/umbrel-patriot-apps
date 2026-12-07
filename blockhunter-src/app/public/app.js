(function () {
  'use strict';

  // ---------- small helpers ----------
  function el(tag, props) {
    var e = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v == null || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'style') Object.assign(e.style, v);
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(parent, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(function (k) { add(parent, k); }); return; }
    parent.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  function store(k, v) {
    try { if (v === undefined) return localStorage.getItem('bh.' + k); localStorage.setItem('bh.' + k, v); } catch (e) { /* private window */ }
    return null;
  }
  function api(method, path, body) {
    return fetch(path, { method: method, headers: { 'content-type': 'application/json', 'x-bh': '1' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Error ' + r.status); return j; }); });
  }

  function scale(v, units, step, digits) {
    var i = 0;
    while (v >= step && i < units.length - 1) { v /= step; i++; }
    return { n: v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(digits === undefined ? 2 : digits), u: units[i] };
  }
  function hash(h) { if (!(h > 0)) return { n: '0', u: 'H/s' }; return scale(h, ['H/s', 'KH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s', 'EH/s'], 1000); }
  function fmtHash(h) { var s = hash(h); return s.n + ' ' + s.u; }
  function fmtDiff(d) { if (!(d > 0)) return '0'; var s = scale(d, ['', 'K', 'M', 'G', 'T', 'P'], 1000); return (s.n + ' ' + s.u).trim(); }
  function fmtInt(n) { return Number(n || 0).toLocaleString(); }
  function sig(n) { return Number(Number(n).toPrecision(3)); }
  function fmtOneIn(p) {
    if (!(p > 0)) return 'no chance yet';
    var n = 1 / p;
    if (n >= 1e9) return '1 in ' + sig(n / 1e9) + ' billion';
    if (n >= 1e6) return '1 in ' + sig(n / 1e6) + ' million';
    return '1 in ' + sig(n).toLocaleString();
  }
  function fmtSpan(days) {
    if (days == null) return 'never';
    if (days < 1) return Math.max(1, Math.round(days * 24)) + ' hours';
    if (days < 90) return sig(days) + ' days';
    var y = days / 365;
    if (y < 2) return sig(days / 30.4) + ' months';
    if (y >= 1e6) return sig(y / 1e6) + ' million years';
    return sig(y).toLocaleString() + ' years';
  }
  function fmtPct(p) {
    if (!(p > 0)) return '0%';
    var v = p * 100;
    return (v >= 1 ? v.toFixed(1) : v >= 0.01 ? v.toFixed(3) : v.toPrecision(2)) + '%';
  }
  function fmtAgo(ms, now) {
    if (!ms) return 'never';
    var s = Math.max(0, Math.round(((now || Date.now()) - ms) / 1000));
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return Math.round(s / 86400) + 'd ago';
  }
  function short(a) { return a && a.length > 18 ? a.slice(0, 8) + '...' + a.slice(-6) : a || ''; }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  // ---------- state ----------
  var S = null;                 // what the server knows
  var hist = null;              // chart data
  var range = store('range') || '24h';
  var seriesKey = store('series') || 'pool';
  var THEMES = {
    liberty: ['Liberty', '#0a1730', '#e03a45', '#6fa8ff'],
    satoshi: ['Satoshi', '#0b0b0e', '#f7931a', '#ffd08a'],
    terminal: ['Terminal', '#030803', '#3dff7a', '#a6ffbf'],
    daylight: ['Daylight', '#f5f2ea', '#d97706', '#1d4ed8'],
  };
  var app = document.getElementById('app');

  function setTheme(t) {
    if (!THEMES[t]) t = 'liberty';
    document.documentElement.dataset.theme = t;
    store('theme', t);
    var m = document.querySelector('meta[name=theme-color]');
    if (m) m.content = THEMES[t][1];
  }
  setTheme(store('theme'));

  // ---------- chart ----------
  function drawChart(box, pts, hoverIdx) {
    var cv = box.querySelector('canvas');
    var dpr = window.devicePixelRatio || 1, w = box.clientWidth, h = box.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    var c = cv.getContext('2d');
    c.scale(dpr, dpr);
    var padL = 68, padR = 8, padT = 10, padB = 22;
    var valid = pts.filter(function (p) { return p[1] != null; });
    if (valid.length < 2) return [];
    var t0 = valid[0][0], t1 = valid[valid.length - 1][0];
    var max = Math.max.apply(null, valid.map(function (p) { return p[1]; })) * 1.12 || 1;
    var X = function (t) { return padL + (t - t0) / Math.max(1, t1 - t0) * (w - padL - padR); };
    var Y = function (v) { return padT + (1 - v / max) * (h - padT - padB); };
    var accent = css('--accent'), line = css('--line'), mute = css('--mute');
    c.font = '11px ' + css('--font'); c.textBaseline = 'middle';
    for (var i = 0; i <= 3; i++) {
      var v = max * i / 3, y = Y(v);
      c.strokeStyle = line; c.lineWidth = 1; c.beginPath(); c.moveTo(padL, y); c.lineTo(w - padR, y); c.stroke();
      c.fillStyle = mute; c.textAlign = 'right'; c.fillText(i === 0 ? '0' : fmtHash(v).replace(' H/s', ''), padL - 6, y);
    }
    var tf = function (t) { var d = new Date(t); return range === '24h' ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
    c.fillStyle = mute; c.textBaseline = 'alphabetic';
    c.textAlign = 'left'; c.fillText(tf(t0), padL, h - 5);
    c.textAlign = 'right'; c.fillText(tf(t1), w - padR, h - 5);
    var g = c.createLinearGradient(0, padT, 0, h - padB);
    g.addColorStop(0, accent + '66'); g.addColorStop(1, accent + '00');
    c.beginPath();
    valid.forEach(function (p, k) { var x = X(p[0]), y = Y(p[1]); if (k) c.lineTo(x, y); else c.moveTo(x, y); });
    c.lineTo(X(t1), h - padB); c.lineTo(X(t0), h - padB); c.closePath(); c.fillStyle = g; c.fill();
    c.beginPath();
    valid.forEach(function (p, k) { var x = X(p[0]), y = Y(p[1]); if (k) c.lineTo(x, y); else c.moveTo(x, y); });
    c.strokeStyle = accent; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke();
    var xs = valid.map(function (p) { return X(p[0]); });
    if (hoverIdx != null && valid[hoverIdx]) {
      var hx = xs[hoverIdx], hy = Y(valid[hoverIdx][1]);
      c.strokeStyle = mute; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(hx, padT); c.lineTo(hx, h - padB); c.stroke(); c.setLineDash([]);
      c.fillStyle = accent; c.beginPath(); c.arc(hx, hy, 4.5, 0, 7); c.fill();
    }
    return { valid: valid, xs: xs, Y: Y };
  }

  function chartCard() {
    var box = el('div', { class: 'chartbox' }, el('canvas'));
    var tip = el('div', { class: 'tip', hidden: true });
    box.append(tip);
    var hasMine = S && S.addresses.length > 0;
    var key = seriesKey === 'mine' && hasMine ? 'mine' : 'pool';
    var tabs = el('div', { class: 'tabs' },
      ['24h', '7d', '30d'].map(function (r) { return el('button', { class: 'tab' + (r === range ? ' on' : ''), type: 'button', onclick: function () { range = r; store('range', r); loadHistory().then(render); } }, r); }),
      hasMine ? ['pool', 'mine'].map(function (k) { return el('button', { class: 'tab' + (k === key ? ' on' : ''), type: 'button', onclick: function () { seriesKey = k; store('series', k); render(); } }, k === 'pool' ? 'Pool' : 'Mine'); }) : null);
    var card = el('section', { class: 'card span2' }, el('h2', null, 'Hashrate', tabs), box);
    var pts = hist ? hist[key] : [];
    requestAnimationFrame(function () {
      var info = drawChart(box, pts || [], null);
      if (!info || !info.valid) { box.replaceChildren(el('p', { class: 'empty', text: key === 'mine' ? 'Your own history builds up here as Block Hunter watches. Check back in a few minutes.' : 'The chart fills in as the pool is watched.' })); return; }
      var cv = box.querySelector('canvas');
      var move = function (ev) {
        var r = cv.getBoundingClientRect(), x = ev.clientX - r.left, best = 0, bd = 1e9;
        info.xs.forEach(function (px, i) { var d = Math.abs(px - x); if (d < bd) { bd = d; best = i; } });
        drawChart(box, pts, best);
        var p = info.valid[best];
        tip.hidden = false; tip.textContent = new Date(p[0]).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '  ' + fmtHash(p[1]);
        tip.style.left = Math.min(Math.max(info.xs[best], 70), box.clientWidth - 70) + 'px'; tip.style.top = info.Y(p[1]) + 'px';
      };
      cv.addEventListener('pointermove', move); cv.addEventListener('pointerdown', move);
      cv.addEventListener('pointerleave', function () { tip.hidden = true; drawChart(box, pts, null); });
    });
    return card;
  }

  // ---------- sections ----------
  var taps = 0, tapTimer = null;
  function heightTap() {
    taps++; clearTimeout(tapTimer); tapTimer = setTimeout(function () { taps = 0; }, 2000);
    if (taps >= 7) { taps = 0; celebrate(false); }
  }

  function header() {
    var live = S && S.ok;
    var label = !S ? ['Connecting'] : live ? ['Live', ', ' + fmtAgo(S.lastOk, S.now)] : S.lastOk ? ['Pool silent'] : ['Connecting'];
    return el('header', { class: 'top' },
      el('img', { src: 'icon.svg', alt: '' }),
      el('div', { class: 'grow' }, el('h1', null, 'Block Hunter'), el('div', { class: 'sub', text: S ? S.poolName : '' })),
      el('span', { class: 'pill' }, el('i', { class: 'dot ' + (live ? 'good' : S && S.lastOk ? 'bad' : 'warn') }), label[0], label[1] ? el('span', { class: 'ago' }, label[1]) : null),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Settings', onclick: openSettings }, '⚙'));
  }

  function hero() {
    var p = S.pool, h = hash(p.hashrate), n = S.network;
    return el('section', { class: 'card hero' },
      el('div', { class: 'kicker' }, 'Pool hashrate'),
      el('div', { class: 'big' }, h.n, el('small', null, h.u)),
      el('div', { class: 'stats' },
        el('div', { class: 'stat' }, el('b', null, fmtInt(p.miners)), el('span', null, 'miners')),
        el('button', { class: 'stat', type: 'button', onclick: heightTap, 'aria-label': 'Block height' }, el('b', null, fmtInt(p.blockHeight)), el('span', null, 'block height')),
        el('div', { class: 'stat' }, el('b', null, n ? fmtDiff(n.difficulty) : '-'), el('span', null, 'network difficulty'))),
      mineShare(p));
  }

  function mineShare(p) {
    if (!S.addresses.length || !(p.hashrate > 0)) return null;
    var pct = Math.min(100, S.mineHashrate / p.hashrate * 100);
    var n = S.addresses.reduce(function (t, a) { return t + a.onlineCount; }, 0);
    return el('div', { class: 'rows' },
      el('div', { class: 'rowline' }, el('span', { class: 'mute' }, 'Your miners'), el('b', null, fmtHash(S.mineHashrate) + ' on ' + n + (n === 1 ? ' miner' : ' miners'))),
      el('div', { class: 'bar' }, el('i', { style: { width: Math.max(1, pct) + '%' } })),
      el('div', { class: 'small mute' }, pct.toFixed(pct >= 10 ? 0 : 1) + '% of the pool is yours'));
  }

  function hunt() {
    var o = S.odds, c = S.closest, n = S.network;
    var rows = [
      el('div', { class: 'rowline' }, el('span', { class: 'mute' }, 'Chance a block is yours today'), el('b', null, fmtOneIn(o.perDay))),
      el('div', { class: 'rowline' }, el('span', { class: 'mute' }, 'Chance within a year'), el('b', null, fmtOneIn(o.perYear))),
      el('div', { class: 'rowline' }, el('span', { class: 'mute' }, 'Pool\u2019s slice of all mining'), el('b', null, fmtOneIn(o.share))),
    ];
    if (S.addresses.length && S.mineHashrate > 0) {
      rows.push(el('div', { class: 'rowline' }, el('span', { class: 'mute' }, 'Your miners (' + fmtHash(S.mineHashrate) + ') find one in about'), el('b', null, fmtSpan(S.myOdds.expectedDays))));
    }
    var closest = null;
    if (c && n) {
      var fill = Math.min(100, Math.max(1, Math.log10(Math.max(c.best, 1)) / Math.log10(n.difficulty) * 100));
      closest = el('div', null,
        el('div', { class: 'rowline' }, el('span', { class: 'mute' }, 'Closest share ever'), el('b', null, fmtDiff(c.best) + (c.agent ? ' (' + c.agent + ')' : ''))),
        el('div', { class: 'bar', title: 'Log scale' }, el('i', { style: { width: fill + '%' } })),
        el('div', { class: 'small mute' }, fmtPct(c.pct) + ' of the difficulty needed for a block. Bar is on a log scale.'));
    }
    return el('section', { class: 'card hunt' },
      el('div', { class: 'kicker' }, 'The hunt'),
      el('div', { class: 'years' }, fmtSpan(o.expectedDays)),
      el('div', { class: 'small mute' }, 'expected time to a block at the pool’s current speed. It is a lottery: it could be tonight.'),
      el('div', { class: 'rows' }, rows), closest ? el('div', { class: 'rows' }, closest) : null);
  }

  function addressCard(a) {
    var status = !a.ok ? el('span', { class: 'chip bad' }, 'cannot read') : el('span', { class: 'chip ' + (a.onlineCount === a.workers.length && a.workers.length ? 'good' : a.onlineCount ? '' : 'bad') }, a.onlineCount + ' of ' + a.workers.length + ' online');
    var head = el('div', { class: 'addr-head' }, el('div', null, el('h2', { text: a.label || 'My address' }), el('div', { class: 'a', text: short(a.address) })), status);
    if (!a.ok) return el('section', { class: 'card' }, head, el('p', { class: 'mute small', text: a.error || 'The pool did not return anything for this address.' }));
    var sum = el('div', { class: 'stats' },
      el('div', { class: 'stat' }, el('b', null, fmtHash(a.hashrate)), el('span', null, 'hashrate')),
      el('div', { class: 'stat' }, el('b', null, fmtDiff(a.best)), el('span', null, 'best share')),
      el('div', { class: 'stat' }, el('b', null, fmtSpan(a.odds && a.odds.expectedDays)), el('span', null, 'expected block')));
    var list = a.workers.length ? el('div', { class: 'list' }, a.workers.map(function (w) {
      return el('div', { class: 'item' + (w.online ? '' : ' off') },
        el('i', { class: 'dot ' + (w.online ? 'good' : 'bad') }),
        el('div', { class: 'name', text: w.name }),
        el('div', { class: 'val' }, w.online ? fmtHash(w.hashRate) : 'offline', el('small', null, 'best ' + fmtDiff(w.best))),
        el('div', { class: 'meta' }, 'seen ' + fmtAgo(w.lastSeenMs, S.now) + (w.startMs && w.online ? ' · up ' + fmtAgo(w.startMs, S.now).replace(' ago', '') : '')));
    })) : el('p', { class: 'empty', text: 'No miners are connected with this address right now.' });
    return el('section', { class: 'card' }, head, sum, el('div', { class: 'rows' }, list));
  }

  function noAddresses() {
    return el('section', { class: 'card' }, el('h2', null, 'My miners'),
      el('p', { class: 'mute' }, 'Add the Bitcoin address your miners use as their username and Block Hunter will show each miner, its speed and its best share, and warn you when one goes quiet.'),
      el('button', { class: 'btn primary', type: 'button', onclick: openSettings }, 'Add my address'));
  }

  function agentsCard() {
    var total = S.agents.reduce(function (t, a) { return t + a.hashrate; }, 0) || 1;
    return el('section', { class: 'card' }, el('h2', null, 'Miners on the pool'),
      S.agents.length ? el('div', { class: 'list' }, S.agents.map(function (a) {
        return el('div', { class: 'item' }, el('span'), el('div', { class: 'name', text: a.agent }),
          el('div', { class: 'val' }, fmtHash(a.hashrate), el('small', null, a.count + (a.count === 1 ? ' miner' : ' miners') + ' · best ' + fmtDiff(a.best))),
          el('div', { class: 'share' }, el('i', { style: { width: Math.max(1, a.hashrate / total * 100) + '%' } })));
      })) : el('p', { class: 'empty', text: 'No miners are connected.' }));
  }

  function scoresCard() {
    var sc = S.scores.slice().sort(function (a, b) { return b.best - a.best; }).slice(0, 8);
    return el('section', { class: 'card' }, el('h2', null, 'Best shares'),
      sc.length ? el('div', { class: 'list' }, sc.map(function (s, i) {
        return el('div', { class: 'item' }, el('b', null, '#' + (i + 1)), el('div', { class: 'name', text: s.agent || 'unknown' }),
          el('div', { class: 'val' }, fmtDiff(s.best), el('small', null, s.at ? new Date(s.at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '')));
      })) : el('p', { class: 'empty', text: 'No shares recorded yet.' }));
  }

  function blocksCard() {
    var b = S.pool.blocks.slice().reverse();
    return el('section', { class: 'card' }, el('h2', null, 'Blocks found'),
      b.length ? el('div', { class: 'list' }, b.map(function (x) {
        return el('div', { class: 'item' }, el('b', null, '★'), el('div', { class: 'name', text: 'Block ' + fmtInt(x.height) }), el('div', { class: 'val', text: x.worker || '' }), el('div', { class: 'meta', text: short(x.minerAddress) }));
      })) : el('p', { class: 'empty', text: 'None yet. Every share is a lottery ticket.' }));
  }

  function eventsCard() {
    var ev = S.events;
    return el('section', { class: 'card' }, el('h2', null, 'Recent alerts'),
      ev.length ? el('div', { class: 'list' }, ev.slice(0, 8).map(function (e) {
        return el('div', { class: 'item' }, el('span', { class: 'chip ' + (e.kind === 'block' || e.kind === 'recovered' ? 'good' : e.kind === 'record' ? '' : 'bad'), text: e.kind }),
          el('div', { class: 'name', text: e.title }), el('div', { class: 'val' }, el('small', { text: fmtAgo(e.t, S.now) })), el('div', { class: 'meta', text: e.body }));
      })) : el('p', { class: 'empty', text: 'Nothing to report. Quiet is good.' }));
  }

  function render() {
    if (!S) return;
    var kids = [header()];
    if (!S.pool) {
      kids.push(el('section', { class: 'card' }, el('h2', null, S.error ? 'Cannot reach the pool' : 'Connecting to the pool'),
        el('p', { class: 'mute' }, S.error ? S.error + '. Block Hunter is trying ' + S.poolUrl + '.' : 'Fetching the first numbers.'),
        el('button', { class: 'btn', type: 'button', onclick: openSettings }, 'Check settings')));
    } else {
      if (!S.ok && S.lastOk) kids.push(el('div', { class: 'banner' }, 'The pool is not answering right now. Showing the last numbers from ' + fmtAgo(S.lastOk, S.now) + '.'));
      kids.push(el('div', { class: 'grid two' },
        hero(), hunt(), chartCard(),
        S.addresses.length ? S.addresses.map(addressCard) : noAddresses(),
        agentsCard(), scoresCard(), blocksCard(), eventsCard()));
    }
    kids.push(el('p', { class: 'foot', text: 'Block Hunter ' + S.version + ' · read-only: it only reads your pool’s public stats' }));
    app.replaceChildren.apply(app, kids);
  }

  // ---------- settings ----------
  function openSettings() {
    if (!S) return;
    var cur = JSON.parse(JSON.stringify(S.settings));
    var dlg = el('dialog');
    var msg = el('div');
    var f = {};
    function field(label, input) { return el('div', { class: 'field' }, el('label', null, label), input); }
    function check(label, checked) { var i = el('input', { type: 'checkbox' }); i.checked = !!checked; return { i: i, row: el('label', { class: 'check' }, i, label) }; }

    f.name = el('input', { type: 'text', value: cur.poolName, maxlength: 60 });
    f.url = el('input', { type: 'url', value: cur.poolUrl, inputmode: 'url', autocapitalize: 'off', spellcheck: 'false' });
    var addrBox = el('div', { class: 'field' });
    function addrRow(a) {
      var lab = el('input', { type: 'text', class: 'lab', placeholder: 'Name, for example Garage', value: a.label || '', maxlength: 40 });
      var ad = el('input', { type: 'text', placeholder: 'bc1q...', value: a.address || '', autocapitalize: 'off', spellcheck: 'false' });
      var row = el('div', { class: 'addr-edit' }, lab, ad, el('button', { class: 'btn sm danger', type: 'button', onclick: function () { row.remove(); } }, 'Remove'));
      row._get = function () { return { address: ad.value.trim(), label: lab.value.trim() }; };
      return row;
    }
    cur.addresses.forEach(function (a) { addrBox.append(addrRow(a)); });
    var addBtn = el('button', { class: 'btn sm', type: 'button', onclick: function () { addrBox.append(addrRow({})); } }, '+ Add address');

    var nOn = check('Send phone notifications with ntfy', cur.ntfy.enabled);
    f.nserver = el('input', { type: 'url', value: cur.ntfy.server, autocapitalize: 'off', spellcheck: 'false' });
    f.ntopic = el('input', { type: 'text', value: cur.ntfy.topic, placeholder: 'a private topic name', autocapitalize: 'off', spellcheck: 'false' });
    var testBtn = el('button', { class: 'btn sm', type: 'button', onclick: function () {
      msg.replaceChildren();
      save(true).then(function () { return api('POST', '/api/ntfy/test'); }).then(function (r) { msg.replaceChildren(el('div', { class: 'msg ' + (r.ok ? 'ok' : 'err'), text: r.ok ? 'Sent. Check your phone.' : 'Could not reach the ntfy server.' })); }).catch(showErr);
    } }, 'Send a test');
    var aBlock = check('A block is found', cur.alerts.block), aRecord = check('The pool sets a new best share', cur.alerts.record);
    var aOff = check('A miner goes quiet', cur.alerts.offline), aDrop = check('Pool hashrate drops', cur.alerts.drop), aUnr = check('The pool stops answering', cur.alerts.unreachable);
    f.offMin = el('input', { type: 'number', min: 2, max: 1440, value: cur.alerts.offlineMinutes });
    f.dropPct = el('input', { type: 'number', min: 10, max: 90, value: cur.alerts.dropPercent });
    f.unrMin = el('input', { type: 'number', min: 2, max: 1440, value: cur.alerts.unreachableMinutes });
    f.poll = el('input', { type: 'number', min: 30, max: 3600, value: cur.pollSeconds });

    var themeBox = el('div', { class: 'themes' }, Object.keys(THEMES).map(function (k) {
      var t = THEMES[k];
      var b = el('button', { class: 'theme' + (document.documentElement.dataset.theme === k ? ' on' : ''), type: 'button', onclick: function () {
        setTheme(k); cur.theme = k; themeBox.querySelectorAll('.theme').forEach(function (n) { n.classList.remove('on'); }); b.classList.add('on'); render();
        api('PUT', '/api/settings', { theme: k }).catch(function () {});
      } }, el('span', { class: 'sw' }, [t[1], t[2], t[3]].map(function (c) { return el('i', { style: { background: c } }); })), t[0]);
      return b;
    }));

    function collect() {
      return {
        poolName: f.name.value, poolUrl: f.url.value,
        addresses: Array.prototype.map.call(addrBox.children, function (r) { return r._get(); }).filter(function (a) { return a.address; }),
        pollSeconds: Number(f.poll.value),
        ntfy: { enabled: nOn.i.checked, server: f.nserver.value, topic: f.ntopic.value },
        alerts: { block: aBlock.i.checked, record: aRecord.i.checked, offline: aOff.i.checked, drop: aDrop.i.checked, unreachable: aUnr.i.checked,
          offlineMinutes: Number(f.offMin.value), dropPercent: Number(f.dropPct.value), unreachableMinutes: Number(f.unrMin.value) },
      };
    }
    function showErr(e) { msg.replaceChildren(el('div', { class: 'msg err', text: e.message })); }
    function save(stay) {
      return api('PUT', '/api/settings', collect()).then(function (s) { S = s; if (!stay) { dlg.close(); } render(); return s; });
    }

    dlg.append(el('div', { class: 'sheet' },
      el('h2', null, 'Settings'),
      field('Pool name', f.name),
      field('Pool address (its stats API)', f.url),
      el('div', { class: 'field' }, el('div', { class: 'label' }, 'Your mining addresses'),
        el('p', { class: 'small mute' }, 'The address your miners use as their username. Block Hunter only reads public numbers for it.'), addrBox, addBtn),
      el('div', { class: 'field' }, el('div', { class: 'label' }, 'Look'), themeBox),
      el('div', { class: 'field' }, el('div', { class: 'label' }, 'Phone notifications'), nOn.row,
        el('div', { class: 'two-in' }, field('ntfy server', f.nserver), field('Topic', f.ntopic)), testBtn),
      el('div', { class: 'field' }, el('div', { class: 'label' }, 'Tell me when'), aBlock.row, aRecord.row, aOff.row, aDrop.row, aUnr.row,
        el('div', { class: 'two-in' }, field('Quiet miner after (min)', f.offMin), field('Hashrate drop (%)', f.dropPct)),
        el('div', { class: 'two-in' }, field('Pool silent after (min)', f.unrMin), field('Check the pool every (sec)', f.poll))),
      msg,
      el('div', { class: 'two-in' },
        el('button', { class: 'btn', type: 'button', onclick: function () { dlg.close(); } }, 'Close'),
        el('button', { class: 'btn primary', type: 'button', onclick: function () { msg.replaceChildren(); save(false).catch(showErr); } }, 'Save'))));
    dlg.addEventListener('close', function () { dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
  }

  // ---------- the celebration (a real block, or the hidden surprise) ----------
  var raf = 0;
  function celebrate(real, height) {
    var box = document.getElementById('celebrate'), cv = document.getElementById('fx');
    document.getElementById('cel-kicker').textContent = real ? 'Your pool did it' : 'Secret unlocked';
    document.getElementById('cel-title').textContent = 'BLOCK FOUND!';
    document.getElementById('cel-body').textContent = real
      ? 'Block ' + fmtInt(height) + ' was solved by your pool. Check your wallet.'
      : '3.125 BTC, all yours. Okay, not really. But every ten minutes someone wins this lottery, and the first block ever carried a newspaper headline: Chancellor on brink of second bailout for banks.';
    box.hidden = false;
    var ctx = cv.getContext('2d'), dpr = window.devicePixelRatio || 1;
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; ctx.scale(dpr, dpr);
    var colors = [css('--accent'), css('--accent2'), '#f7931a', '#ffffff'], parts = [], start = performance.now();
    function burst() { var x = innerWidth * (0.15 + Math.random() * 0.7), y = innerHeight * (0.12 + Math.random() * 0.4), col = colors[Math.floor(Math.random() * colors.length)];
      for (var i = 0; i < 70; i++) { var a = Math.random() * 6.283, s = 1.5 + Math.random() * 4.5; parts.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, col: col }); } }
    var next = 0;
    cancelAnimationFrame(raf);
    (function frame(now) {
      var t = now - start;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      if (t > next && t < 7000) { burst(); next += 420; }
      parts = parts.filter(function (p) { return p.life > 0; });
      parts.forEach(function (p) { p.x += p.vx; p.y += p.vy; p.vy += 0.06; p.vx *= 0.99; p.life -= 0.012; ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = p.col; ctx.fillRect(p.x, p.y, 3, 3); });
      ctx.globalAlpha = 1;
      if (!box.hidden && (t < 8000 || parts.length)) raf = requestAnimationFrame(frame);
    })(performance.now());
  }
  document.getElementById('cel-close').addEventListener('click', function () { document.getElementById('celebrate').hidden = true; cancelAnimationFrame(raf); });

  function checkNewBlock() {
    if (!S || !S.pool) return;
    var n = S.pool.blocks.length, seen = store('blocks');
    store('blocks', String(n));
    if (seen !== null && n > Number(seen)) celebrate(true, S.pool.blocks[n - 1].height);
  }

  // ---------- loading ----------
  function loadState() {
    return api('GET', '/api/state').then(function (s) { S = s; setTheme(s.settings.theme); checkNewBlock(); });
  }
  function loadHistory() { return api('GET', '/api/history?range=' + range).then(function (h) { hist = h; }).catch(function () {}); }

  Promise.all([loadState(), loadHistory()]).then(render).catch(function (e) { app.replaceChildren(el('p', { class: 'boot', text: 'Cannot reach Block Hunter: ' + e.message })); });
  setInterval(function () { if (!document.querySelector('dialog[open]')) loadState().then(render).catch(function () {}); }, 15000);
  setInterval(function () { loadHistory().then(function () { if (!document.querySelector('dialog[open]')) render(); }); }, 120000);
  window.addEventListener('resize', function () { clearTimeout(window.__bhr); window.__bhr = setTimeout(render, 200); });
})();
