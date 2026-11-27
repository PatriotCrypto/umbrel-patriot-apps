/* Iron Front front end. No framework: each screen is a function that returns HTML, and clicks are routed by data-act. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var app = $('#app'), nav = $('#nav'), sheet = $('#sheet');
  var S = null;            // server state
  var tab = 'train';
  var A = null;            // the session in progress (this phone is the source of truth while it runs)
  var cur = 0;             // which exercise is open
  var ui = {};             // stepper values per exercise
  var rest = null;         // { end, total }
  var tm = null;           // running timer for holds and cardio
  var wizard = { step: 0, lifts: null };
  var lifts = null;        // Stats tab: current plan per lift
  var saveT = null, tickT = null, wake = null, audio = null;

  var KEY_LIFTS = ['bench', 'deadlift', 'db_ohp', 'db_row', 'curl', 'goblet', 'calf', 'lateral'];
  var MUSCLE = { shoulders: 'Shoulders', chest: 'Chest', back: 'Back', biceps: 'Biceps', triceps: 'Triceps', abs: 'Abs', legs: 'Legs', calves: 'Calves' };
  var THEME = { vice: ['Vice', '#170f2e', '#ff4f9a', '#29e3c4'], chalk: ['Chalk', '#eceff2', '#e8501a', '#1f6feb'], iron: ['Iron', '#1f252b', '#ffb020', '#6ec1e4'], night: ['Night shift', '#06131f', '#38c6f4', '#b6f36b'] };
  var BODY = [['weight', 'Weight', 'lb', -1], ['waist', 'Waist', 'in', -1], ['shoulders', 'Shoulders', 'in', 1], ['chest', 'Chest', 'in', 1], ['biceps', 'Biceps', 'in', 1], ['calves', 'Calves', 'in', 1]];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function api(method, path, body) {
    return fetch(path.replace(/^\//, ''), { method: method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong'); return j; }); });
  }
  var toastT = null;
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 2600); }
  function fail(e) { toast(e.message || 'Something went wrong'); }
  function num(n) { return Math.round(n * 10) / 10; }
  function big(n) { return Math.round(n).toLocaleString('en-US'); }
  function clock(sec) { sec = Math.max(0, Math.round(sec)); var m = Math.floor(sec / 60), s = sec % 60; return m + ':' + (s < 10 ? '0' : '') + s; }
  function ago(ts) {
    if (!ts) return 'Not done yet';
    var d = Math.floor((S.now - ts) / 86400000);
    return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : d + ' days ago';
  }
  function niceDate(key) { var d = new Date(key + 'T12:00:00'); return isNaN(d) ? key : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
  function setState(s) { S = s; if (s.profile && s.profile.theme) setTheme(s.profile.theme, true); return s; }
  function setTheme(t, quiet) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('if.theme', t); } catch (e) { /* private window */ }
    var m = $('meta[name=theme-color]'); if (m && THEME[t]) m.content = THEME[t][1];
    if (!quiet) api('PUT', '/api/profile', { theme: t }).then(setState).catch(fail);
  }

  // ---------------------------------------------------------------- sound, vibration, screen
  function beep(freq, ms) {
    if (S && S.profile.restSound === false) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      var o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = freq || 880; o.connect(g); g.connect(audio.destination);
      g.gain.setValueAtTime(0.25, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + (ms || 250) / 1000);
      o.start(); o.stop(audio.currentTime + (ms || 250) / 1000);
    } catch (e) { /* no sound available */ }
    try { if (navigator.vibrate) navigator.vibrate(180); } catch (e) { /* not supported */ }
  }
  function unlockAudio() { try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch (e) { /* fine */ } }
  function keepAwake(on) {
    try {
      if (on && navigator.wakeLock && !wake) navigator.wakeLock.request('screen').then(function (w) { wake = w; w.addEventListener('release', function () { wake = null; }); }).catch(function () {});
      if (!on && wake) { wake.release(); wake = null; }
    } catch (e) { /* not supported */ }
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && A) keepAwake(true); });

  // ---------------------------------------------------------------- shared bits
  function segs(pct, color, thin) {
    var h = '';
    for (var i = 0; i < 10; i++) { var f = Math.max(0, Math.min(1, (pct - i * 10) / 10)); h += '<i>' + (f > 0 ? '<b style="width:' + Math.round(f * 100) + '%"></b>' : '') + '</i>'; }
    return '<div class="segs' + (thin ? ' thin' : '') + '"' + (color ? ' style="--c:var(--' + color + ')"' : '') + '>' + h + '</div>';
  }
  function stepper(key, value, unit, mini) {
    return '<div class="stepper' + (mini ? ' mini' : '') + '"><button data-act="step" data-k="' + key + '" data-d="-1" aria-label="Less">−</button><div class="val"><b>' + value + '</b>' + (unit ? '<small>' + unit + '</small>' : '') + '</div><button data-act="step" data-k="' + key + '" data-d="1" aria-label="More">+</button></div>';
  }
  function planText(i) {
    if (i.kind === 'weight') return i.sets + ' × ' + i.target + ' at ' + i.w + ' lb' + (i.each ? ' each' : '');
    if (i.kind === 'reps') return i.sets + ' × ' + i.target;
    if (i.kind === 'time') return i.sets + ' × ' + i.target + ' s';
    return i.mode === 'steady' ? i.target + ' min' : i.target + ' rounds, ' + clock(i.work) + ' on, ' + clock(i.pause) + ' off';
  }
  function setText(i, s) { return i.kind === 'weight' ? s.w + ' × ' + s.r : i.kind === 'time' ? s.r + ' s' : i.kind === 'cardio' ? (i.mode === 'steady' ? s.r + ' min' : s.r + ' rounds') : String(s.r); }

  // ---------------------------------------------------------------- setup wizard
  function viewSetup() {
    var p = S.profile, st = wizard.step, h = '<div class="top"><h1>Iron Front</h1></div><div class="steps"><i class="on"></i><i class="' + (st > 0 ? 'on' : '') + '"></i><i class="' + (st > 1 ? 'on' : '') + '"></i></div>';
    if (st === 0) {
      h += '<h2>About you</h2><p class="mute">Used to pick starting weights and your protein target. Change any of it later in Settings.</p>' +
        '<label class="f"><span>What should it call you? (optional)</span><input type="text" id="w-name" maxlength="40" value="' + esc(p.name) + '" autocomplete="off"></label>' +
        '<label class="f"><span>Body weight, lb</span><input type="number" id="w-bw" inputmode="decimal" min="60" max="600" step="0.1" value="' + (p.bodyweight || '') + '" placeholder="190"></label>' +
        '<p class="mute small">How much lifting have you done?</p>' +
        [['new', 'New or coming back', 'Little or no lifting in the last year. Starts light so you can learn the moves.'], ['some', 'Some experience', 'You have trained on and off and know the main lifts.'], ['exp', 'Experienced', 'A year or more of steady training.']].map(function (o) {
          return '<button class="opt' + (p.level === o[0] ? ' on' : '') + '" data-act="level" data-v="' + o[0] + '"><b>' + o[1] + '</b><span>' + o[2] + '</span></button>';
        }).join('') +
        '<button class="btn primary big" data-act="wiz-next">Next: your equipment</button>';
    } else if (st === 1) {
      h += '<h2>Your equipment</h2><p class="mute">Sessions only use what you switch on.</p><div class="card">' + equipForm(p) + '</div>' +
        '<div class="row"><button class="btn" data-act="wiz-back">Back</button><button class="btn primary" style="flex:1" data-act="wiz-next">Next: starting weights</button></div>';
    } else {
      h += '<h2>Starting weights</h2><p class="mute">A first guess from your body weight. Aim for a weight where the last two reps of a set are hard but clean. Not sure? Leave them: the app corrects itself after each session.</p><div class="card">';
      h += (wizard.lifts || []).filter(function (l) { return KEY_LIFTS.indexOf(l.id) >= 0; }).map(function (l) {
        return '<div class="row spread" style="padding:8px 0"><div><b>' + esc(l.name) + '</b><small class="mute" style="display:block">' + l.sets + ' sets of ' + l.target + '</small></div><div style="width:170px">' + stepper('lift:' + l.id, l.w, 'lb' + (l.each ? ' each' : ''), true) + '</div></div>';
      }).join('') || '<p class="mute">Loading…</p>';
      h += '</div><div class="card"><h3>Sessions a week</h3><p class="mute small">There is no schedule. Train when you can; this is just the number that keeps your weekly streak alive.</p>' + stepper('goal', p.weeklyGoal, 'a week', true) + '</div>' +
        '<div class="row"><button class="btn" data-act="wiz-back">Back</button><button class="btn primary" style="flex:1" data-act="wiz-done">Start training</button></div>';
    }
    return h;
  }
  function equipForm(p) {
    var e = p.equip;
    function tog(k, name, sub) { return '<button class="toggle' + (e[k].have ? ' on' : '') + '" data-act="equip" data-k="' + k + '"><span><b>' + name + '</b><small>' + sub + '</small></span><i class="sw"></i></button>'; }
    function range(k, a, b, c) {
      return e[k].have ? '<div class="grid3" style="margin:4px 0 12px"><label class="f"><span>' + a + '</span><input type="number" inputmode="decimal" data-eq="' + k + '.min" value="' + e[k].min + '"></label><label class="f"><span>' + b + '</span><input type="number" inputmode="decimal" data-eq="' + k + '.step" value="' + e[k].step + '"></label><label class="f"><span>' + c + '</span><input type="number" inputmode="decimal" data-eq="' + k + '.max" value="' + e[k].max + '"></label></div>' : '';
    }
    return tog('bench', 'Bench press', 'A bench with a bar, or a bench press machine') + range('bench', 'Lightest, lb', 'Smallest jump', 'Heaviest') +
      tog('barbell', 'Barbell and plates', 'For deadlifts and rows') + range('barbell', 'Empty bar, lb', 'Smallest jump', 'Heaviest') +
      tog('db', 'Dumbbells', 'Weights are per dumbbell') + range('db', 'Lightest, lb', 'Jump', 'Heaviest') +
      (e.db.have ? '<label class="f"><span>Odd set? List the exact weights instead (optional)</span><input type="text" data-eq="db.list" placeholder="5, 8, 10, 15, 20, 25" value="' + esc((e.db.list || []).join(', ')) + '"></label>' : '') +
      tog('pullup', 'Pull-up bar', 'Doorway bar or rack') + tog('bag', 'Punching bag', 'Timed rounds') + tog('rower', 'Rowing machine', 'Steady rows and intervals');
  }
  function readEquip() {
    var out = {};
    document.querySelectorAll('[data-eq]').forEach(function (i) { var k = i.dataset.eq.split('.'); out[k[0]] = out[k[0]] || {}; out[k[0]][k[1]] = i.value; });
    return out;
  }

  // ---------------------------------------------------------------- Train
  function viewTrain() {
    var n = S.next, st = S.stats, f = S.food, lv = st.level;
    var h = '<div class="top"><h1>Iron Front</h1><div class="badge" data-act="badge"><div><b>' + esc(lv.rank) + '</b><small>' + lv.into + ' / ' + lv.need + ' XP</small></div><div class="lv">' + lv.level + '</div></div></div>';
    if (S.active) {
      var done = S.active.items.reduce(function (a, i) { return a + i.done.length; }, 0), all = S.active.items.reduce(function (a, i) { return a + i.sets; }, 0);
      h += '<div class="hero"><div class="kicker">In progress</div><div class="name">' + esc(S.active.name) + '</div><div class="sub">' + done + ' of ' + all + ' sets logged</div><button class="btn primary big" data-act="resume">Resume</button><button class="linkbtn" data-act="discard">Discard this session</button></div>';
    } else {
      h += '<div class="hero"><div class="kicker">' + (S.profile.name ? esc(S.profile.name) + ', next up' : 'Next up') + '</div><div class="name">' + esc(n.name) + '</div><div class="sub">' + esc(n.sub) + '</div><div class="note' + (n.rest ? ' rest' : '') + '">' + esc(n.note) + '</div><button class="btn primary big" data-act="start" data-type="' + n.type + '">Start ' + esc(n.name) + '</button></div>';
    }
    var dots = ''; for (var i = 0; i < Math.max(st.week.goal, st.week.done); i++) dots += '<i class="' + (i < st.week.done ? 'on' : '') + '"></i>';
    h += '<div class="card"><div class="row spread"><div><h3 style="margin:0">This week</h3><span class="mute small">' + st.week.done + ' of ' + st.week.goal + ' sessions' + (st.week.streak ? ', ' + st.week.streak + '-week streak' : '') + '</span></div><div class="week">' + dots + '</div></div></div>';
    if (!S.active) {
      h += '<h3>Or pick a session</h3><div class="picks" style="margin-bottom:14px">' + S.sessionTypes.filter(function (t) { return t.id !== n.type; }).map(function (t) {
        return '<button class="pick" data-act="start" data-type="' + t.id + '"><b>' + esc(t.name) + '</b><small>' + esc(t.sub) + '</small><small>' + ago(t.last) + '</small></button>';
      }).join('') + '</div>';
    }
    h += '<div class="card"><div class="row spread"><h3 style="margin:0">Protein today</h3><span class="num" style="font-weight:700;font-size:1.15rem">' + f.protein + (f.proteinTarget ? ' / ' + f.proteinTarget : '') + ' g</span></div>' +
      '<div class="meter"><b style="width:' + (f.proteinTarget ? Math.min(100, Math.round(f.protein / f.proteinTarget * 100)) : 0) + '%"></b></div>' +
      '<div class="chips"><button class="chip" data-act="protein" data-g="10">+10 g</button><button class="chip" data-act="protein" data-g="25">+25 g</button><button class="chip" data-act="protein" data-g="40">+40 g</button><button class="chip" data-act="protein" data-g="-10">−10</button></div>' +
      (f.supps.length ? '<div class="chips" style="margin-top:12px">' + f.supps.map(function (s) { return '<button class="chip' + (s.taken ? ' on' : '') + '" data-act="supp" data-id="' + esc(s.id) + '" data-on="' + (s.taken ? 0 : 1) + '">' + (s.taken ? '✓ ' : '') + esc(s.name) + (s.dose ? ' ' + esc(s.dose) : '') + '</button>'; }).join('') + '</div>' : '') +
      (f.proteinTarget ? '' : '<p class="mute small" style="margin-top:10px">Add your body weight in Settings for a protein target.</p>') + '</div>';
    if (S.recent.length) h += '<div class="card"><h3>Recent</h3><ul class="list">' + S.recent.slice(0, 4).map(recentRow).join('') + '</ul></div>';
    return h;
  }
  function recentRow(r) {
    var bits = [r.sets + ' sets'];
    if (r.volume) bits.push(big(r.volume) + ' lb');
    if (r.minutes) bits.push(r.minutes + ' min cardio');
    if (r.prs) bits.push(r.prs + (r.prs === 1 ? ' best' : ' bests'));
    return '<li><div><b>' + esc(r.name) + '</b><small>' + bits.join(', ') + '</small></div><div class="right"><span class="mute small">' + ago(r.end) + '</span><small class="mute" style="display:block">' + r.took + ' min</small></div></li>';
  }

  // ---------------------------------------------------------------- live session
  function vals(i) {
    var it = A.items[i];
    if (!ui[i]) ui[i] = { w: it.w, r: it.target };
    return ui[i];
  }
  function itemDone(it) { return it.done.length >= it.sets; }
  function nextOpen(from) {
    for (var k = 0; k < A.items.length; k++) { var j = (from + k) % A.items.length; if (!itemDone(A.items[j])) return j; }
    return -1;
  }
  function viewSession() {
    var done = A.items.reduce(function (a, i) { return a + Math.min(i.done.length, i.sets); }, 0), all = A.items.reduce(function (a, i) { return a + i.sets; }, 0);
    var h = '<div class="sess"><div class="in"><div class="sbar"><h2>' + esc(A.name) + '</h2><span class="clock" id="s-clock"></span><button class="btn sm ghost" data-act="minimize">Close</button></div><div class="prog"><b style="width:' + Math.round(done / all * 100) + '%"></b></div>';
    A.items.forEach(function (it, i) {
      var open = i === cur, fin = itemDone(it);
      h += '<div class="item' + (open ? ' cur' : '') + (fin ? ' done' : '') + '"><button class="h" data-act="open" data-i="' + i + '"><span><b>' + esc(it.name) + '</b><small>' + planText(it) + '</small></span><span class="tick">' + (fin ? '✓ Done' : it.done.length + '/' + it.sets) + '</span></button>';
      if (open) h += '<div class="body">' + itemBody(it, i, fin) + '</div>';
      h += '</div>';
    });
    h += '</div><div class="dock"><div class="in2">' + dock(done, all) + '</div></div></div>';
    return h;
  }
  function itemBody(it, i, fin) {
    var v = vals(i), h = '<p class="cue">' + esc(it.cue) + '</p>';
    if (it.first && it.kind === 'weight' && !it.done.length) h += '<p class="hint">First time on this lift. ' + it.w + ' lb is a guess: change it so the last two reps are hard but clean. Whatever you use becomes your working weight.</p>';
    if (it.best && it.kind === 'weight') h += '<p class="mute small" style="margin-top:-6px">Best so far: ' + it.best.w + ' lb × ' + it.best.r + '</p>';
    var chips = it.done.map(function (s) { return '<span>' + setText(it, s) + '</span>'; }).join('');
    for (var k = it.done.length; k < it.sets; k++) chips += '<span class="todo">' + (k + 1) + '</span>';
    h += '<div class="sets">' + chips + '</div>';
    if (!fin) {
      var unit = it.kind === 'time' ? 'seconds' : it.kind === 'cardio' ? (it.mode === 'steady' ? 'minutes' : 'rounds') : 'reps';
      h += '<div class="two' + (it.kind === 'weight' ? '' : ' one') + '">' + (it.kind === 'weight' ? stepper('w', v.w, 'lb' + (it.each ? ' each' : '')) : '') + stepper('r', v.r, unit) + '</div>';
      if (it.kind === 'time' || it.kind === 'cardio') h += '<button class="btn big" style="margin-bottom:10px" data-act="timer" data-i="' + i + '">' + (it.kind === 'time' ? 'Start ' + it.target + ' s timer' : it.mode === 'steady' ? 'Start the clock' : 'Start round timer') + '</button>';
      h += '<button class="btn primary big" data-act="log">' + (it.sets > 1 ? 'Log set ' + (it.done.length + 1) + ' of ' + it.sets : 'Log it') + '</button>';
    }
    if (it.done.length && (fin || it.feel)) {
      h += '<div class="feel"><p>How was that?</p><div class="chips">' + [['easy', 'Easy'], ['right', 'Just right'], ['hard', 'Hard']].map(function (f) { return '<button class="chip acc' + (it.feel === f[0] ? ' on' : '') + '" data-act="feel" data-v="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</div></div>';
    }
    h += '<div class="row spread">' + (it.done.length ? '<button class="linkbtn" data-act="undo">Undo last set</button>' : '<button class="linkbtn" data-act="swap" data-i="' + i + '">Swap this exercise</button>') + (!fin && it.done.length ? '<button class="linkbtn" data-act="skiprest">That is enough of this one</button>' : '') + '</div>';
    return h;
  }
  function dock(done, all) {
    var h = '';
    if (tm) {
      h += '<div class="timer"><div class="ph" id="t-ph"></div><div class="big" id="t-big">0:00</div></div><div class="row"><button class="btn" style="flex:1" data-act="timer-cancel">Cancel</button><button class="btn primary" style="flex:2" data-act="timer-stop">Stop and log</button></div>';
      return h;
    }
    if (rest) h += '<div class="rest" id="rest"><div class="t"><span id="r-t">0:00</span><small>Rest</small></div><div class="row"><button class="btn sm" data-act="rest-add">+30 s</button><button class="btn sm" data-act="rest-skip">Skip</button></div></div>';
    h += '<button class="btn ' + (done >= all ? 'primary' : '') + ' big" data-act="finish">' + (done >= all ? 'Finish session' : done ? 'Finish early (' + done + ' of ' + all + ' sets)' : 'Cancel session') + '</button>';
    return h;
  }
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(function () { if (A) api('PUT', '/api/session', A).catch(function () { /* retried on the next change */ }); }, 500);
  }
  function startRest(sec) { if (sec > 0) rest = { end: Date.now() + sec * 1000, total: sec, rung: false }; }
  function logSet(r) {
    var it = A.items[cur], v = vals(cur);
    var s = { r: r != null ? r : v.r };
    if (s.r <= 0) return toast('Nothing to log yet');
    if (it.kind === 'weight') { s.w = v.w; it.w = v.w; }
    it.done.push(s);
    if (itemDone(it)) { rest = null; if (it.kind === 'cardio') { it.feel = it.feel || null; } }
    else startRest(it.rest);
    save(); render();
  }
  function advance() {
    var it = A.items[cur], n = nextOpen(cur + 1);
    if (n >= 0) { cur = n; startRest(Math.min(it.rest || 60, 90)); }
    render();
    var el = $('.item.cur'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function startTimer(i) {
    unlockAudio();
    var it = A.items[i];
    cur = i; rest = null;
    if (it.kind === 'cardio' && it.mode === 'rounds') tm = { i: i, type: 'rounds', rounds: vals(i).r, round: 1, phase: 'work', phaseEnd: Date.now() + it.work * 1000, work: it.work, pause: it.pause };
    else tm = { i: i, type: 'up', start: Date.now(), target: it.kind === 'time' ? vals(i).r : vals(i).r * 60, minutes: it.kind === 'cardio', rung: false };
    beep(660, 200);
    render();
  }
  function stopTimer(logIt) {
    var t = tm; tm = null;
    if (!t) return;
    if (!logIt) return render();
    cur = t.i;
    if (t.type === 'rounds') { var got = t.finished ? t.rounds : t.round - (t.phase === 'work' ? 1 : 0); if (got > 0) return logSet(got); toast('No full round yet'); return render(); }
    var sec = Math.round((Date.now() - t.start) / 1000);
    var r = t.minutes ? Math.floor(sec / 60) : sec;
    if (r > 0) return logSet(r);
    toast(t.minutes ? 'Under a minute, not logged' : 'Nothing to log yet'); render();
  }
  function tick() {
    if (!A) return;
    var c = $('#s-clock'); if (c) c.textContent = clock((Date.now() - A.start) / 1000);
    if (rest) {
      var left = (rest.end - Date.now()) / 1000, el = $('#r-t'), box = $('#rest');
      if (el) el.textContent = left > 0 ? clock(left) : 'Go';
      if (box) box.classList.toggle('go', left <= 0);
      if (left <= 0 && !rest.rung) { rest.rung = true; beep(880, 350); }
      if (left < -90) { rest = null; render(); }
    }
    if (tm) {
      var bigEl = $('#t-big'), ph = $('#t-ph');
      if (tm.type === 'up') {
        var sec = (Date.now() - tm.start) / 1000;
        if (bigEl) bigEl.textContent = clock(sec);
        if (ph) ph.textContent = sec >= tm.target ? 'Target reached. Keep going or stop.' : 'Target ' + clock(tm.target);
        if (sec >= tm.target && !tm.rung) { tm.rung = true; beep(880, 500); }
      } else {
        var l = (tm.phaseEnd - Date.now()) / 1000;
        if (l <= 0) {
          if (tm.phase === 'work') {
            if (tm.round >= tm.rounds) { tm.finished = true; beep(990, 700); return stopTimer(true); }
            tm.phase = 'pause'; tm.phaseEnd = Date.now() + tm.pause * 1000; beep(520, 500);
          } else { tm.phase = 'work'; tm.round += 1; tm.phaseEnd = Date.now() + tm.work * 1000; beep(880, 500); }
          l = (tm.phaseEnd - Date.now()) / 1000;
        }
        if (bigEl) bigEl.textContent = clock(l);
        if (ph) { ph.textContent = 'Round ' + tm.round + ' of ' + tm.rounds + (tm.phase === 'work' ? ', work' : ', rest'); ph.classList.toggle('rest', tm.phase !== 'work'); }
      }
    }
  }
  function openSession(s) {
    A = JSON.parse(JSON.stringify(s)); ui = {}; rest = null; tm = null;
    cur = Math.max(0, nextOpen(0));
    keepAwake(true); unlockAudio();
    clearInterval(tickT); tickT = setInterval(tick, 250);
    render(); tick();
  }
  function closeSession() { clearInterval(tickT); clearTimeout(saveT); A = null; rest = null; tm = null; keepAwake(false); }

  function summary(sum) {
    var lv = sum.level, h = '<div class="panel"><h2>' + esc(sum.name) + ' done</h2><div class="xp">+' + sum.xp + ' XP</div><p class="mute">' + sum.minutesTotal + ' min, ' + sum.sets + ' sets' + (sum.volume ? ', ' + big(sum.volume) + ' lb lifted' : '') + (sum.cardio ? ', ' + sum.cardio + ' min cardio' : '') + '</p>';
    h += '<div class="stat"><div class="head"><span class="seg-label">Level ' + lv.level + (sum.leveledUp ? ' (up!)' : '') + '</span><span>' + lv.into + ' / ' + lv.need + '</span></div>' + segs(lv.into / lv.need * 100) + '</div>';
    if (sum.prs.length) h += '<h3>New bests</h3>' + sum.prs.map(function (p) { return '<div class="pr"><b>' + esc(p.name) + '</b><br>' + (p.kind === 'weight' ? p.w + ' lb × ' + p.r + ' (est. max ' + p.score + ' lb, was ' + p.was + ')' : p.score + (p.kind === 'time' ? ' s' : '') + ' (was ' + p.was + ')') + '</div>'; }).join('');
    if (sum.awards.length) h += '<h3>Unlocked</h3>' + sum.awards.map(function (a) { return '<div class="award got"><div class="medal">★</div><div><b>' + esc(a.name) + '</b><small>' + esc(a.text) + '</small></div></div>'; }).join('');
    h += '<h3 style="margin-top:14px">Next time</h3><ul class="list nextl">' + sum.notes.map(function (n) { return '<li><div><b>' + esc(n.name) + '</b><small class="' + (n.change === 'weight' || n.change === 'up' || n.change === 'sets' ? 'up' : n.change === 'down' ? 'down' : '') + '">' + esc(n.note) + '</small></div></li>'; }).join('') + '</ul>';
    h += '<button class="btn primary big" data-act="sheet-close" style="margin-top:14px">Done</button></div>';
    sheet.innerHTML = h; sheet.hidden = false; sheet.scrollTop = 0;
  }

  // ---------------------------------------------------------------- Body
  function spark(pts) {
    if (!pts || pts.length < 2) return '';
    var lo = Math.min.apply(null, pts.map(function (p) { return p.v; })), hi = Math.max.apply(null, pts.map(function (p) { return p.v; })), span = hi - lo || 1;
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + (4 + i / (pts.length - 1) * 292).toFixed(1) + ' ' + (38 - (p.v - lo) / span * 32).toFixed(1); }).join(' ');
    return '<svg viewBox="0 0 300 44" preserveAspectRatio="none" aria-hidden="true"><path class="spark" d="' + d + '"/></svg>';
  }
  function viewBody() {
    var b = S.body, last = S.bodyRows[0] || {};
    var h = '<div class="top"><h1>Body</h1></div><div class="card"><h3>Log today</h3><p class="mute small">Fill in what you measured; leave the rest blank. Once a week, same time of day, is plenty. Measure arms and calves flexed, at the widest point.</p><div class="grid2">' +
      BODY.map(function (f) { return '<label class="f"><span>' + f[1] + ', ' + f[2] + '</span><input type="number" inputmode="decimal" step="0.1" data-body="' + f[0] + '" placeholder="' + (last[f[0]] != null ? last[f[0]] : (b[f[0]] ? b[f[0]].last : '')) + '"></label>'; }).join('') +
      '</div><button class="btn primary big" data-act="body-save">Save measurements</button></div>';
    var any = BODY.filter(function (f) { return b[f[0]]; });
    if (any.length) {
      h += '<div class="card"><h3>Where you stand</h3>' + any.map(function (f) {
        var m = b[f[0]], good = m.change * f[3] > 0, flat = m.change === 0 || m.n < 2;
        return '<div class="metric"><div><span class="mute small">' + f[1] + '</span><div class="v">' + m.last + '<small>' + f[2] + '</small></div></div><div class="d ' + (flat ? 'flat' : good ? 'good' : '') + '">' + (m.n < 2 ? 'first entry' : (m.change > 0 ? '+' : '') + m.change + ' ' + f[2] + ' since start') + '</div>' + spark(m.pts) + '</div>';
      }).join('') + '</div>';
      h += '<div class="card"><h3>History</h3><ul class="list">' + S.bodyRows.slice(0, 12).map(function (r) {
        return '<li><div><b>' + esc(niceDate(r.date)) + '</b><small>' + BODY.filter(function (f) { return r[f[0]] != null; }).map(function (f) { return f[1] + ' ' + r[f[0]]; }).join(', ') + '</small></div><button class="btn sm ghost danger" data-act="body-del" data-date="' + esc(r.date) + '">Delete</button></li>';
      }).join('') + '</ul></div>';
    } else h += '<p class="mute">No measurements yet. Log a starting point today so you can see the change later.</p>';
    return h;
  }

  // ---------------------------------------------------------------- Stats
  function viewStats() {
    var st = S.stats, lv = st.level, b = st.bars;
    var h = '<div class="top"><h1>Stats</h1><div class="badge" data-act="badge"><div><b>' + esc(lv.rank) + '</b><small>Level ' + lv.level + '</small></div><div class="lv">' + lv.level + '</div></div></div>';
    h += '<div class="card">' +
      bar('Strength', b.strength, 'accent', 'Your best lifts against solid marks for your body weight.') +
      bar('Muscle', b.muscle, 'two', 'Hard sets per muscle each week over the last month.') +
      bar('Stamina', b.stamina, 'warn', 'Cardio minutes a week. 60 fills the bar.') +
      bar('Discipline', b.discipline, 'good', 'Sessions done against your weekly goal, last four weeks.') + '</div>';
    h += '<div class="card"><h3>This week by muscle</h3><p class="mute small">Sets in the last 7 days. Starred muscles are your focus and get a higher target.</p>' + st.muscles.map(function (m) {
      return '<div class="mrow"><span class="n">' + MUSCLE[m.id] + (m.focus ? ' <em>★</em>' : '') + '</span>' + segs(Math.min(100, m.sets / m.target * 100), m.focus ? 'accent' : 'two', true) + '<span class="v">' + m.sets + '/' + m.target + '</span></div>';
    }).join('') + '</div>';
    h += '<div class="card"><h3>Your lifts</h3><p class="mute small">What the app will ask for next time. Tap one to change it.</p><ul class="list">' + (lifts ? lifts.filter(function (l) { return l.n || KEY_LIFTS.indexOf(l.id) >= 0; }).map(function (l) {
      return '<li><button data-act="lift" data-id="' + l.id + '" style="text-align:left;flex:1"><b>' + esc(l.name) + '</b><small>' + planText({ kind: l.kind, mode: l.mode, sets: l.sets, target: l.target, w: l.w, each: l.each, work: 0, pause: 0 }).replace(/, 0:00 on, 0:00 off/, '') + (l.best ? ', best ' + (l.kind === 'weight' ? l.best.w + ' × ' + l.best.r + ' (est. max ' + l.best.score + ' lb)' : l.best.r) : '') + '</small></button><span class="mute small">' + (l.n ? l.n + '×' : 'new') + '</span></li>';
    }).join('') : '<li class="mute">Loading…</li>') + '</ul></div>';
    var got = S.awards.filter(function (a) { return a.at; }).length;
    var locked = 0;
    h += '<div class="card" id="awards"><h3>Achievements <span class="mute small">' + got + ' of ' + S.awards.length + '</span></h3>' + S.awards.slice().sort(function (x, y) { return (y.at ? 1 : 0) - (x.at ? 1 : 0); }).map(function (a) {
      var more = !a.at && ++locked > 5;
      return '<div class="award' + (a.at ? ' got' : '') + (more ? ' more' : '') + '"><div class="medal">' + (a.at ? '★' : '·') + '</div><div><b>' + esc(a.name) + '</b><small>' + esc(a.text) + '</small></div></div>';
    }).join('') + (locked > 5 ? '<button class="linkbtn" data-act="awards-all">Show all ' + S.awards.length + '</button>' : '') + '</div>';
    var t = st.totals;
    h += '<div class="card"><h3>All time</h3><ul class="list"><li><span>Sessions</span><b>' + t.sessions + '</b></li><li><span>Weight lifted</span><b>' + big(t.volume) + ' lb</b></li><li><span>Cardio</span><b>' + big(t.minutes) + ' min</b></li><li><span>Personal bests beaten</span><b>' + t.prs + '</b></li></ul></div>';
    if (S.recent.length) h += '<div class="card"><h3>Sessions</h3><ul class="list">' + S.recent.map(function (r) { return recentRow(r).replace('</li>', '') + '<button class="btn sm ghost danger" data-act="sess-del" data-id="' + esc(r.id) + '" aria-label="Delete session">✕</button></li>'; }).join('') + '</ul></div>';
    return h;
  }
  function bar(name, pct, color, text) { return '<div class="stat"><div class="head"><span class="seg-label">' + name + '</span><span>' + pct + '</span></div>' + segs(pct, color) + '<p>' + text + '</p></div>'; }
  function liftSheet(id) {
    var l = lifts.filter(function (x) { return x.id === id; })[0]; if (!l) return;
    sheet.innerHTML = '<div class="panel"><h2>' + esc(l.name) + '</h2><p class="mute small">Change what the app asks for next time. It keeps adjusting from here.</p>' +
      (l.kind === 'weight' ? '<label class="f"><span>Weight, lb' + (l.each ? ' per dumbbell' : '') + ' (snaps to what you own)</span><input type="number" inputmode="decimal" id="l-w" value="' + l.w + '"></label>' : '') +
      '<div class="grid2"><label class="f"><span>' + (l.kind === 'time' ? 'Seconds' : l.kind === 'cardio' ? (l.mode === 'steady' ? 'Minutes' : 'Rounds') : 'Reps') + '</span><input type="number" inputmode="numeric" id="l-t" value="' + l.target + '"></label>' +
      (l.kind === 'cardio' ? '' : '<label class="f"><span>Sets</span><input type="number" inputmode="numeric" id="l-s" min="1" max="6" value="' + l.sets + '"></label>') + '</div>' +
      '<div class="row"><button class="btn" data-act="sheet-close">Cancel</button><button class="btn primary" style="flex:1" data-act="lift-save" data-id="' + l.id + '">Save</button></div></div>';
    sheet.hidden = false;
  }
  function loadLifts() { return api('GET', '/api/lifts').then(function (r) { lifts = r.lifts; if (tab === 'stats' && !A) render(); }).catch(fail); }

  // ---------------------------------------------------------------- Settings
  function viewSettings() {
    var p = S.profile;
    var h = '<div class="top"><h1>Settings</h1></div>';
    h += '<div class="card"><h3>Look</h3><div class="themes">' + S.themes.map(function (t) { var c = THEME[t]; return '<button class="' + (p.theme === t ? 'on' : '') + '" data-act="theme" data-v="' + t + '"><span class="sw3"><i style="background:' + c[1] + '"></i><i style="background:' + c[2] + '"></i><i style="background:' + c[3] + '"></i></span>' + c[0] + '</button>'; }).join('') + '</div></div>';
    h += '<div class="card"><h3>You</h3><label class="f"><span>Name</span><input type="text" id="p-name" maxlength="40" value="' + esc(p.name) + '"></label><div class="grid2"><label class="f"><span>Body weight, lb</span><input type="number" inputmode="decimal" id="p-bw" value="' + (p.bodyweight || '') + '"></label><label class="f"><span>Sessions a week</span><input type="number" inputmode="numeric" id="p-goal" min="1" max="7" value="' + p.weeklyGoal + '"></label></div>' +
      '<label class="f"><span>Experience (sets starting weights for lifts you have not done yet)</span><select id="p-level"><option value="new"' + (p.level === 'new' ? ' selected' : '') + '>New or coming back</option><option value="some"' + (p.level === 'some' ? ' selected' : '') + '>Some experience</option><option value="exp"' + (p.level === 'exp' ? ' selected' : '') + '>Experienced</option></select></label>' +
      '<p class="mute small">Focus muscles get more weekly sets counted toward them.</p><div class="chips" style="margin-bottom:12px">' + Object.keys(MUSCLE).map(function (m) { return '<button class="chip acc' + (p.focus.indexOf(m) >= 0 ? ' on' : '') + '" data-act="focus" data-m="' + m + '">' + MUSCLE[m] + '</button>'; }).join('') + '</div>' +
      '<button class="btn primary" data-act="p-save">Save</button></div>';
    h += '<div class="card"><h3>Equipment</h3>' + equipForm(p) + '<button class="btn primary" data-act="equip-save" style="margin-top:8px">Save equipment</button></div>';
    h += '<div class="card"><h3>Protein and supplements</h3><label class="f"><span>Protein target, grams per pound of body weight (0.7 to 1.0 is the usual range for building muscle)</span><input type="number" inputmode="decimal" step="0.05" min="0.5" max="1.2" id="p-pro" value="' + p.proteinPerLb + '"></label>' +
      '<p class="mute small">Daily check-offs on the Train screen. One per line, with a dose if you like.</p>' + p.supps.map(function (s, i) { return '<div class="row" style="margin-bottom:8px"><input type="text" data-supp="name" data-i="' + i + '" value="' + esc(s.name) + '" placeholder="Name"><input type="text" data-supp="dose" data-i="' + i + '" value="' + esc(s.dose) + '" placeholder="Dose" style="max-width:110px"><button class="btn sm ghost danger" data-act="supp-del" data-i="' + i + '" aria-label="Remove">✕</button></div>'; }).join('') +
      '<div class="row"><button class="btn" data-act="supp-add">Add one</button><button class="btn primary" data-act="food-save">Save</button></div>' +
      '<p class="mute small" style="margin-top:12px">General fitness guidance, not medical advice. Check with your doctor before starting a supplement or a new training plan, especially with any health condition.</p></div>';
    h += '<div class="card"><h3>Session</h3><button class="toggle' + (p.restSound !== false ? ' on' : '') + '" data-act="sound"><span><b>Timer sounds</b><small>A beep when rest ends or a round changes</small></span><i class="sw"></i></button></div>';
    h += '<div class="card"><h3>Your data</h3><p class="mute small">Everything is stored on your Umbrel. Nothing is sent anywhere.</p><div class="row wrap"><a class="btn" href="api/backup" download>Download backup</a><label class="btn" style="cursor:pointer">Restore from backup<input type="file" id="restore" accept="application/json,.json" hidden></label></div></div>';
    h += '<p class="mute small" style="text-align:center">Iron Front ' + '0.1.0' + '. Add it to your home screen from the browser Share menu for a full-screen app.</p>';
    return h;
  }

  // ---------------------------------------------------------------- the hidden one
  var taps = [];
  function badgeTap() {
    var t = Date.now(); taps = taps.filter(function (x) { return t - x < 3000; }); taps.push(t);
    if (taps.length < 7) return;
    taps = [];
    var el = document.createElement('div'); el.className = 'cheat';
    el.innerHTML = '<div><div class="stars"><span>★</span><span>★</span><span>★</span><span>★</span><span>★</span></div><h2>Cheat activated</h2><p id="ch-p"></p><button class="btn" data-act="cheat-close" style="background:#ffd400;color:#000;border:0">Fine. I will go lift.</button></div>';
    document.body.appendChild(el);
    var stars = el.querySelectorAll('.stars span'), i = 0;
    var iv = setInterval(function () { if (i < 5) stars[i++].classList.add('lit'); else clearInterval(iv); }, 220);
    var msg = 'Max strength: denied. Infinite stamina: denied. There are no cheat codes here. Only reps.', k = 0, p = el.querySelector('#ch-p');
    var ty = setInterval(function () { p.textContent = msg.slice(0, ++k); if (k >= msg.length) clearInterval(ty); }, 28);
    el.addEventListener('click', function (e) { if (e.target.closest('[data-act=cheat-close]')) { clearInterval(iv); clearInterval(ty); el.remove(); } });
    api('POST', '/api/cheat', {}).then(setState).catch(function () {});
  }

  // ---------------------------------------------------------------- render and events
  function render() {
    if (!S) return;
    var y = window.scrollY, setup = !S.profile.setup;
    nav.hidden = setup || !!A;
    if (A) { var sc = $('.sess'), st = sc ? sc.scrollTop : 0; app.innerHTML = viewSession(); var n2 = $('.sess'); if (n2) n2.scrollTop = st; tick(); return; }
    app.innerHTML = setup ? viewSetup() : tab === 'body' ? viewBody() : tab === 'stats' ? viewStats() : tab === 'settings' ? viewSettings() : viewTrain();
    nav.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    window.scrollTo(0, y);
  }
  function go(t) { tab = t; window.scrollTo(0, 0); render(); window.scrollTo(0, 0); if (t === 'stats') loadLifts(); }
  nav.addEventListener('click', function (e) { var b = e.target.closest('button[data-tab]'); if (b) go(b.dataset.tab); });

  function wizSave(extra) {
    var body = extra || {};
    var n = $('#w-name'), bw = $('#w-bw');
    if (n) body.name = n.value;
    if (bw && bw.value) body.bodyweight = bw.value;
    if (wizard.step === 1) body.equip = mergeEq(readEquip());
    try { body.tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { /* keep default */ }
    return api('PUT', '/api/profile', body).then(setState);
  }

  var ACT = {
    // setup
    level: function (b) { S.profile.level = b.dataset.v; var n = $('#w-name'), w = $('#w-bw'); if (n) S.profile.name = n.value; if (w) S.profile.bodyweight = w.value; render(); },
    equip: function (b) { var eq = readEquip(), k = b.dataset.k; Object.keys(eq).forEach(function (x) { Object.assign(S.profile.equip[x], eq[x], x === 'db' && eq[x].list !== undefined ? { list: eq[x].list.split(/[\s,]+/).map(Number).filter(Boolean) } : {}); }); S.profile.equip[k].have = !S.profile.equip[k].have; render(); },
    'wiz-next': function () {
      var bw = $('#w-bw');
      if (wizard.step === 0 && bw && !(Number(bw.value) >= 60)) return toast('Enter your body weight so starting weights make sense');
      wizSave({ level: S.profile.level }).then(function () { wizard.step += 1; window.scrollTo(0, 0); render(); if (wizard.step === 2) return api('GET', '/api/lifts').then(function (r) { wizard.lifts = r.lifts; render(); }); }).catch(fail);
    },
    'wiz-back': function () { wizard.step = Math.max(0, wizard.step - 1); render(); },
    'wiz-done': function () { api('PUT', '/api/profile', { setup: true, weeklyGoal: S.profile.weeklyGoal }).then(setState).then(function () { tab = 'train'; window.scrollTo(0, 0); render(); }).catch(fail); },
    step: function (b) {
      var k = b.dataset.k, d = Number(b.dataset.d);
      if (k === 'goal') { S.profile.weeklyGoal = Math.max(1, Math.min(7, S.profile.weeklyGoal + d)); return render(); }
      if (k.indexOf('lift:') === 0) {
        var id = k.slice(5), l = wizard.lifts.filter(function (x) { return x.id === id; })[0];
        return api('PUT', '/api/lifts/' + id, { nudge: d }).then(function (r) { l.w = r.w; render(); }).catch(fail);
      }
      var it = A.items[cur], v = vals(cur);
      if (k === 'w') v.w = Math.max(0, num(v.w + d * (it.step || 5)));
      else { var s = it.kind === 'time' ? 5 : 1; v.r = Math.max(it.kind === 'time' ? 5 : 1, v.r + d * s); }
      render();
    },
    // train
    start: function (b) { unlockAudio(); api('POST', '/api/session/start', { type: b.dataset.type }).then(setState).then(function (s) { openSession(s.active); }).catch(fail); },
    resume: function () { openSession(S.active); },
    discard: function () { if (confirm('Discard this session? Nothing from it will be saved.')) api('POST', '/api/session/cancel', {}).then(setState).then(render).catch(fail); },
    protein: function (b) { api('POST', '/api/day', { add: Number(b.dataset.g) }).then(setState).then(render).catch(fail); },
    supp: function (b) { api('POST', '/api/day', { supp: b.dataset.id, taken: b.dataset.on === '1' }).then(setState).then(render).catch(fail); },
    badge: badgeTap,
    // session
    open: function (b) { cur = Number(b.dataset.i); render(); },
    log: function () { unlockAudio(); logSet(); },
    feel: function (b) { A.items[cur].feel = b.dataset.v; save(); if (itemDone(A.items[cur])) advance(); else render(); },
    undo: function () { A.items[cur].done.pop(); rest = null; save(); render(); },
    skiprest: function () { var it = A.items[cur]; it.sets = it.done.length; save(); render(); },
    swap: function (b) {
      clearTimeout(saveT);
      api('PUT', '/api/session', A).then(function () { return api('POST', '/api/session/swap', { index: Number(b.dataset.i) }); }).then(setState).then(function (s) { var i = Number(b.dataset.i); A.items[i] = JSON.parse(JSON.stringify(s.active.items[i])); delete ui[i]; render(); }).catch(fail);
    },
    timer: function (b) { startTimer(Number(b.dataset.i)); },
    'timer-stop': function () { stopTimer(true); },
    'timer-cancel': function () { stopTimer(false); },
    'rest-add': function () { if (rest) { rest.end = Math.max(rest.end, Date.now()) + 30000; rest.rung = false; tick(); } },
    'rest-skip': function () { rest = null; render(); },
    minimize: function () { clearTimeout(saveT); var keep = A; api('PUT', '/api/session', keep).catch(function () {}).then(function () { return api('GET', '/api/state'); }).then(setState).then(function () { closeSession(); render(); }).catch(function () { closeSession(); render(); }); },
    finish: function () {
      var done = A.items.reduce(function (a, i) { return a + i.done.length; }, 0);
      if (!done) { if (!confirm('Cancel this session?')) return; return api('POST', '/api/session/cancel', {}).then(setState).then(function () { closeSession(); render(); }).catch(fail); }
      clearTimeout(saveT);
      api('PUT', '/api/session', A).then(function () { return api('POST', '/api/session/finish', {}); }).then(function (r) { setState(r.state); closeSession(); tab = 'train'; render(); window.scrollTo(0, 0); if (r.summary && !r.summary.empty) summary(r.summary); }).catch(fail);
    },
    'sheet-close': function () { sheet.hidden = true; sheet.innerHTML = ''; },
    // body
    'body-save': function () {
      var body = {}; document.querySelectorAll('[data-body]').forEach(function (i) { if (i.value !== '') body[i.dataset.body] = i.value; });
      api('POST', '/api/body', body).then(setState).then(function () { toast('Saved'); render(); }).catch(fail);
    },
    'body-del': function (b) { if (confirm('Delete the entry for ' + niceDate(b.dataset.date) + '?')) api('DELETE', '/api/body/' + b.dataset.date).then(setState).then(render).catch(fail); },
    // stats
    lift: function (b) { liftSheet(b.dataset.id); },
    'awards-all': function (b) { $('#awards').classList.add('showall'); b.remove(); },
    'lift-save': function (b) {
      var body = { target: $('#l-t').value }; if ($('#l-w')) body.w = $('#l-w').value; if ($('#l-s')) body.sets = $('#l-s').value;
      api('PUT', '/api/lifts/' + b.dataset.id, body).then(function () { ACT['sheet-close'](); toast('Saved'); return loadLifts(); }).catch(fail);
    },
    'sess-del': function (b) { if (confirm('Delete this session from your history? Your current weights stay as they are.')) api('DELETE', '/api/sessions/' + b.dataset.id).then(setState).then(render).catch(fail); },
    // settings
    theme: function (b) { S.profile.theme = b.dataset.v; setTheme(b.dataset.v); render(); },
    focus: function (b) { var f = S.profile.focus, m = b.dataset.m, i = f.indexOf(m); if (i >= 0) f.splice(i, 1); else f.push(m); b.classList.toggle('on'); },
    'p-save': function () { api('PUT', '/api/profile', { name: $('#p-name').value, bodyweight: $('#p-bw').value, weeklyGoal: $('#p-goal').value, level: $('#p-level').value, focus: S.profile.focus }).then(setState).then(function () { toast('Saved'); render(); }).catch(fail); },
    'equip-save': function () { api('PUT', '/api/profile', { equip: mergeEq(readEquip()) }).then(setState).then(function () { toast('Equipment saved'); render(); }).catch(fail); },
    'supp-add': function () { readSupps(); S.profile.supps.push({ id: 's' + Date.now(), name: '', dose: '', on: true }); render(); },
    'supp-del': function (b) { readSupps(); S.profile.supps.splice(Number(b.dataset.i), 1); render(); },
    'food-save': function () { readSupps(); api('PUT', '/api/profile', { proteinPerLb: $('#p-pro').value, supps: S.profile.supps }).then(setState).then(function () { toast('Saved'); render(); }).catch(fail); },
    sound: function () { api('PUT', '/api/profile', { restSound: S.profile.restSound === false }).then(setState).then(render).catch(fail); },
  };
  function mergeEq(eq) { var out = {}; Object.keys(S.profile.equip).forEach(function (k) { out[k] = Object.assign({ have: S.profile.equip[k].have }, eq[k] || {}); }); return out; }
  function readSupps() { document.querySelectorAll('[data-supp]').forEach(function (i) { var s = S.profile.supps[Number(i.dataset.i)]; if (s) s[i.dataset.supp] = i.value; }); }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b || !ACT[b.dataset.act]) return;
    ACT[b.dataset.act](b, e);
  });
  document.addEventListener('change', function (e) {
    if (e.target.id !== 'restore' || !e.target.files[0]) return;
    var file = e.target.files[0];
    if (!confirm('Replace everything in Iron Front with this backup?')) { e.target.value = ''; return; }
    file.text().then(function (t) { return api('POST', '/api/restore', JSON.parse(t)); }).then(setState).then(function () { toast('Backup restored'); render(); }).catch(function (er) { toast(er.message && er.message.indexOf('JSON') >= 0 ? 'That file is not a backup' : er.message); });
  });

  api('GET', '/api/state').then(setState).then(function () { render(); }).catch(function (e) { app.innerHTML = '<div class="card"><h2>Cannot reach Iron Front</h2><p class="mute">' + esc(e.message) + '</p><button class="btn primary" onclick="location.reload()">Try again</button></div>'; });
})();
