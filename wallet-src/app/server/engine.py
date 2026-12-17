"""Watch-only wallets on your own node.

Wallets are public descriptors only. BDK keeps each wallet's history in its own
SQLite file and finds transactions through Electrs. Spending builds a PSBT that a
hardware wallet signs; Patriot Wallet never holds or sees a private key.
"""
import base64, json, os, re, secrets, threading, time, urllib.request, socket
import bdkpython as bdk
from hwilib.psbt import PSBT

from . import keys as K

DATA = os.environ.get('DATA_DIR', '/data')
NETWORK = {'mainnet': 'bitcoin', 'bitcoin': 'bitcoin', 'testnet': 'testnet', 'testnet3': 'testnet', 'testnet4': 'testnet4',
           'signet': 'signet', 'regtest': 'regtest'}.get(os.environ.get('APP_BITCOIN_NETWORK', 'mainnet'), 'bitcoin')
MAINNET = NETWORK == 'bitcoin'
BDK_NET = {'bitcoin': bdk.Network.BITCOIN, 'testnet': bdk.Network.TESTNET, 'testnet4': bdk.Network.TESTNET4,
           'signet': bdk.Network.SIGNET, 'regtest': bdk.Network.REGTEST}[NETWORK]
NET_KIND = bdk.NetworkKind.MAIN if MAINNET else bdk.NetworkKind.TEST

ELECTRS = 'tcp://%s:%s' % (os.environ.get('APP_ELECTRS_NODE_IP', '127.0.0.1'), os.environ.get('APP_ELECTRS_NODE_PORT', '50001'))
MEMPOOL = 'http://%s:%s' % (os.environ.get('APP_MEMPOOL_IP', '127.0.0.1'), os.environ.get('APP_MEMPOOL_PORT', '3006'))
RPC_URL = 'http://%s:%s' % (os.environ.get('APP_BITCOIN_NODE_IP', '127.0.0.1'), os.environ.get('APP_BITCOIN_RPC_PORT', '8332'))
RPC_AUTH = (os.environ.get('APP_BITCOIN_RPC_USER', ''), os.environ.get('APP_BITCOIN_RPC_PASS', ''))
RPC_COOKIE = os.environ.get('BITCOIN_RPC_COOKIE')  # test bench only

COLORS = ['#ffb457', '#6cc4ff', '#b79bff', '#5fe0b0', '#ff7a9a', '#ffe066']
os.makedirs(os.path.join(DATA, 'bdk'), exist_ok=True)

class UserError(Exception):
    pass

# ---------- small JSON store ----------
_store_lock = threading.RLock()
def _path(n): return os.path.join(DATA, n)
def load_json(n, default):
    try:
        with open(_path(n)) as f: return json.load(f)
    except FileNotFoundError: return default
def save_json(n, v):
    with _store_lock:
        tmp = _path(n + '.tmp')
        with open(tmp, 'w') as f: json.dump(v, f, indent=1)
        os.replace(tmp, _path(n))

# ---------- Umbrel apps: Bitcoin Node, Electrs, Mempool ----------
def node_rpc(method, *params, timeout=8):
    if RPC_COOKIE:
        user, pw = open(RPC_COOKIE).read().strip().split(':', 1)
    else:
        user, pw = RPC_AUTH
    auth = base64.b64encode(f'{user}:{pw}'.encode()).decode()
    req = urllib.request.Request(RPC_URL, json.dumps({'jsonrpc': '1.0', 'id': 'pw', 'method': method, 'params': list(params)}).encode(),
                                 {'Authorization': 'Basic ' + auth, 'content-type': 'application/json'})
    try:
        r = json.load(urllib.request.urlopen(req, timeout=timeout))
    except urllib.error.HTTPError as e:
        try: r = json.load(e)
        except Exception: raise UserError('Bitcoin Node answered with an error (%s).' % e.code)
    if r.get('error'): raise UserError(r['error'].get('message', 'Bitcoin Node error'))
    return r['result']

def mempool_get(path, timeout=6):
    with urllib.request.urlopen(MEMPOOL + path, timeout=timeout) as r: return json.load(r)

_electrum = None
_electrum_lock = threading.Lock()
def electrum():
    global _electrum
    with _electrum_lock:
        if _electrum is None:
            try: _electrum = bdk.ElectrumClient(ELECTRS, None, 20, 2, True)
            except Exception as e: raise UserError("Can't reach Electrs. Make sure the Electrs app is installed, running and finished indexing.")
        return _electrum
def electrum_reset():
    global _electrum
    with _electrum_lock: _electrum = None

_status = {'at': 0, 'v': None}
def status(force=False):
    if not force and time.time() - _status['at'] < 10 and _status['v']: return _status['v']
    node = {'ok': False}
    try:
        bi = node_rpc('getblockchaininfo'); ni = node_rpc('getnetworkinfo')
        node = {'ok': True, 'blocks': bi['blocks'], 'headers': bi['headers'], 'progress': round(bi.get('verificationprogress', 0), 4),
                'synced': not bi.get('initialblockdownload', False), 'peers': ni.get('connections', 0), 'version': ni.get('subversion', '').strip('/')}
    except Exception as e:
        node['error'] = 'Not reachable. Is the Bitcoin Node app running?'
    el = {'ok': False}
    try:
        h = electrum().block_headers_subscribe()
        el = {'ok': True, 'height': h.height}
    except Exception:
        electrum_reset(); el['error'] = 'Not reachable. Is the Electrs app running and finished indexing?'
    mp = {'ok': False}
    try:
        f = mempool_get('/api/v1/fees/recommended')
        mp = {'ok': True, 'fees': {'fast': f['fastestFee'], 'standard': f['halfHourFee'], 'slow': f['hourFee'], 'economy': f.get('economyFee', f['hourFee'])}}
        try:
            p = mempool_get('/api/v1/prices'); mp['usd'] = p.get('USD')
        except Exception: pass
    except Exception:
        mp['error'] = 'Not reachable. Is the Mempool app running?'
    v = {'network': NETWORK, 'node': node, 'electrs': el, 'mempool': mp}
    _status.update(at=time.time(), v=v)
    return v

def fee_options():
    s = status()
    if s['mempool']['ok']: return s['mempool']['fees']
    try:  # Electrs fallback (BTC/kB -> sat/vB)
        e = electrum()
        def est(n):
            v = e.estimate_fee(n)
            return max(1, round(v * 1e5)) if v and v > 0 else 1
        return {'fast': est(1), 'standard': est(3), 'slow': est(6), 'economy': est(25)}
    except Exception:
        return {'fast': 10, 'standard': 5, 'slow': 2, 'economy': 1}

def broadcast(raw_hex):
    try:
        return node_rpc('sendrawtransaction', raw_hex)
    except UserError as e:
        if 'not reachable' not in str(e).lower(): raise
    except Exception:
        pass
    return str(electrum().transaction_broadcast(bdk.Transaction(bytes.fromhex(raw_hex))))

# ---------- wallets ----------
class W:
    """One watch-only wallet: its record plus a live BDK wallet."""
    def __init__(self, rec):
        self.rec = rec
        self.lock = threading.RLock()
        self.desc = bdk.Descriptor(rec['descriptor'], NET_KIND)
        self.db = os.path.join(DATA, 'bdk', rec['id'] + '.sqlite')
        self.persister = bdk.Persister.new_sqlite(self.db)
        try:
            self.w = bdk.Wallet.load_from_two_path_descriptor(self.desc, self.persister)
        except Exception:
            self.w = bdk.Wallet.create_from_two_path_descriptor(self.desc, BDK_NET, self.persister)
            self.w.persist(self.persister)
        self.synced_at = 0
        self.sync_error = None
        self.scanned = False
        self._sync_lock = threading.Lock()

    def sync(self, wait=False):
        # Talk to Electrs without holding the wallet lock, so the interface stays quick while it scans.
        # A background check skips if one is already running; a check someone asked for waits its turn.
        if not self._sync_lock.acquire(blocking=wait, timeout=60 if wait else -1): return
        try:
            e = electrum()
            with self.lock: req = self.w.start_full_scan().build()
            up = e.full_scan(req, 30 if not self.scanned else 20, 20, True)
            with self.lock:
                self.w.apply_update(up); self.w.persist(self.persister)
            self.scanned = True
            self.synced_at = time.time(); self.sync_error = None
        except Exception:
            electrum_reset()
            self.sync_error = "Couldn't reach Electrs to check for new transactions."
        finally:
            self._sync_lock.release()

    def summary(self):
        with self.lock:
            b = self.w.balance()
        r = self.rec
        return {'id': r['id'], 'name': r['name'], 'color': r['color'], 'kind': r['kind'], 'threshold': r['threshold'],
                'keys': [{'label': k['label'] or ('Key %d' % (i + 1)), 'fingerprint': k['fingerprint'], 'device': k.get('device')} for i, k in enumerate(r['keys'])],
                'balance': {'confirmed': b.confirmed.to_sat(), 'pending': b.trusted_pending.to_sat() + b.untrusted_pending.to_sat(),
                            'total': b.total.to_sat(), 'spendable': b.confirmed.to_sat() + b.trusted_pending.to_sat()},
                'syncedAt': int(self.synced_at), 'syncError': self.sync_error, 'created': r['created']}

    def transactions(self, limit=200):
        out = []
        with self.lock:
            tip = self.w.latest_checkpoint().height
            for ct in self.w.transactions():
                tx = ct.transaction; txid = str(tx.compute_txid())
                sr = self.w.sent_and_received(tx)
                delta = sr.received.to_sat() - sr.sent.to_sat()
                try: fee = self.w.calculate_fee(tx).to_sat()
                except Exception: fee = None
                cp = ct.chain_position
                if cp.is_confirmed():
                    h = cp.confirmation_block_time.block_id.height
                    t = cp.confirmation_block_time.confirmation_time; conf = tip - h + 1
                else:
                    h = None; t = cp.timestamp or int(time.time()); conf = 0
                lab = self.rec.get('txLabels', {}).get(txid, '')
                out.append({'txid': txid, 'amount': delta, 'fee': fee if delta < 0 else None, 'height': h, 'time': t,
                            'confirmations': conf, 'label': lab})
        out.sort(key=lambda x: (x['height'] is not None, -(x['height'] or 0), -x['time']))
        return out[:limit]

    def addresses(self, n=None):
        with self.lock:
            idx = self.w.derivation_index(bdk.KeychainKind.EXTERNAL)
            used = set()
            for o in self.w.list_output():
                if o.keychain == bdk.KeychainKind.EXTERNAL: used.add(o.derivation_index)
            top = (idx if idx is not None else -1)
            labels = self.rec.get('addrLabels', {})
            return [{'index': i, 'address': str(self.w.peek_address(bdk.KeychainKind.EXTERNAL, i).address), 'used': i in used,
                     'label': labels.get(str(i), '')} for i in range(max(0, top - 49), top + 1)][::-1]

    def next_address(self):
        with self.lock:
            a = self.w.next_unused_address(bdk.KeychainKind.EXTERNAL)
            self.w.persist(self.persister)
            return a.index, str(a.address)

    def new_address(self):
        with self.lock:
            a = self.w.reveal_next_address(bdk.KeychainKind.EXTERNAL)
            self.w.persist(self.persister)
            return a.index, str(a.address)

    def address_descriptor(self, index, change=False):
        """The descriptor of one address, for showing it on a hardware wallet."""
        d = self.rec['descriptor'].replace('<0;1>', '1' if change else '0').replace('/*', '/%d' % index)
        return re.sub(r'(\d)h', r"\1'", d)

    def build_psbt(self, recipients, fee_rate, send_max):
        with self.lock:
            tb = bdk.TxBuilder().fee_rate(bdk.FeeRate.from_sat_per_vb(fee_rate))
            if self.rec['kind'] == 'multi': tb = tb.add_global_xpubs()
            if send_max:
                if len(recipients) != 1: raise UserError('Send everything works with one address.')
                tb = tb.drain_wallet().drain_to(recipients[0]['spk'])
            else:
                for r in recipients: tb = tb.add_recipient(r['spk'], bdk.Amount.from_sat(r['sats']))
            try:
                psbt = tb.finish(self.w)
            except Exception as e:
                msg = str(e)
                if 'InsufficientFunds' in type(e).__name__ or 'nsufficient' in msg: raise UserError('Not enough bitcoin in this wallet for that amount plus the network fee.')
                if 'Dust' in msg or 'dust' in msg or 'OutputBelowDustLimit' in type(e).__name__: raise UserError('That amount is too small to send on its own (below the dust limit).')
                if 'NoRecipients' in type(e).__name__: raise UserError('Add who to send to.')
                raise UserError("Couldn't build the transaction: " + (msg or type(e).__name__))
            self.w.persist(self.persister)
            return psbt

    def finalize(self, psbt_b64):
        with self.lock:
            p = bdk.Psbt(psbt_b64)
            ok = self.w.finalize_psbt(p, None)
            if not ok: raise UserError('This transaction still needs more signatures.')
            tx = p.extract_tx()
            return tx

_wallets = {}
_wlock = threading.RLock()

def _records(): return load_json('wallets.json', [])
def _save_records():
    with _wlock: save_json('wallets.json', [w.rec for w in _wallets.values()])

def boot():
    with _wlock:
        for r in _records():
            try: _wallets[r['id']] = W(r)
            except Exception as e: print('could not open wallet', r.get('id'), e, flush=True)

def get(wid):
    w = _wallets.get(wid)
    if not w: raise UserError('That wallet does not exist.')
    return w

def all_wallets(): return list(_wallets.values())

def create_wallet(name, kind, threshold, keylist, color=None):
    name = (name or '').strip()[:40]
    if not name: raise UserError('Give the wallet a name.')
    if kind not in ('single', 'multi'): raise UserError('Pick a wallet type.')
    try:
        desc = K.build_descriptor(kind, int(threshold or 1), keylist)
        d = bdk.Descriptor(desc, NET_KIND)
    except ValueError as e:
        raise UserError(str(e))
    except Exception as e:
        raise UserError('Those keys do not make a valid wallet. Check each key is a public key for this network.')
    for w in _wallets.values():
        if w.rec['descriptor'] == desc: raise UserError('You already have this wallet: %s.' % w.rec['name'])
    used = {w.rec['color'] for w in _wallets.values()}
    color = color if color in COLORS else next((c for c in COLORS if c not in used), COLORS[len(_wallets) % len(COLORS)])
    rec = {'id': secrets.token_hex(6), 'name': name, 'kind': kind, 'threshold': int(threshold or 1) if kind == 'multi' else 1,
           'keys': keylist, 'descriptor': desc, 'color': color, 'created': int(time.time()), 'txLabels': {}, 'addrLabels': {}}
    w = W(rec)
    with _wlock:
        _wallets[rec['id']] = w; _save_records()
    threading.Thread(target=w.sync, daemon=True).start()
    return w

def import_descriptor(name, text, labels=None):
    try: kind, thr, keylist = K.parse_descriptor(text, MAINNET)
    except ValueError as e: raise UserError(str(e))
    for i, k in enumerate(keylist): k['label'] = (labels or {}).get(k['fingerprint'], '') or ('Key %d' % (i + 1) if kind == 'multi' else '')
    return create_wallet(name, kind, thr, keylist)

def update_wallet(wid, name=None, color=None, key_labels=None):
    w = get(wid)
    with w.lock:
        if name is not None:
            n = name.strip()[:40]
            if not n: raise UserError('Give the wallet a name.')
            w.rec['name'] = n
        if color is not None:
            if color not in COLORS: raise UserError('Pick one of the colors.')
            w.rec['color'] = color
        if key_labels:
            for k in w.rec['keys']:
                if k['fingerprint'] in key_labels: k['label'] = str(key_labels[k['fingerprint']])[:30]
    _save_records()

def remove_wallet(wid):
    with _wlock:
        w = _wallets.pop(wid, None)
        if not w: raise UserError('That wallet does not exist.')
        _save_records()
    for p in list(pending_all()):
        if p['wallet'] == wid: drop_pending(p['id'])
    try: os.remove(w.db)
    except OSError: pass

def set_label(wid, what, key, text):
    w = get(wid)
    with w.lock:
        bucket = w.rec.setdefault('txLabels' if what == 'tx' else 'addrLabels', {})
        text = (text or '').strip()[:80]
        if text: bucket[str(key)] = text
        else: bucket.pop(str(key), None)
    _save_records()

def sync_all():
    for w in all_wallets(): w.sync()

def sync_loop():
    while True:
        try: sync_all()
        except Exception as e: print('sync error', e, flush=True)
        time.sleep(45)

# ---------- spending: pending transactions waiting on signatures ----------
_plock = threading.RLock()
def pending_all(): return load_json('pending.json', [])

def _save_pending(items): save_json('pending.json', items)

def parse_address(text):
    t = (text or '').strip()
    if t.lower().startswith('bitcoin:'): t = t[8:].split('?')[0]
    try:
        a = bdk.Address(t, BDK_NET)
    except Exception:
        raise UserError("That isn't a valid Bitcoin address for this network. Check it and try again.")
    return a

def sig_state(wallet, psbt_b64):
    """Who has signed: per-key list and how many signatures every input has."""
    p = PSBT(); p.deserialize(psbt_b64)
    fps = [k['fingerprint'] for k in wallet.rec['keys']]
    need = wallet.rec['threshold']
    signed_by = None; final = True
    for inp in p.inputs:
        if inp.final_script_witness and inp.final_script_witness.scriptWitness.stack:
            continue
        final = False
        who = set()
        for pk in inp.partial_sigs:
            o = inp.hd_keypaths.get(pk)
            if o: who.add(o.fingerprint.hex())
        signed_by = who if signed_by is None else (signed_by & who)
    signed_by = sorted(signed_by or set()) if not final else fps[:need]
    have = len(signed_by)
    return {'have': min(have, need), 'need': need, 'signedBy': signed_by, 'complete': final or have >= need}

def psbt_view(wallet, psbt_b64):
    p = bdk.Psbt(psbt_b64)
    tx = p.extract_tx_unchecked_fee_rate()
    outs = []
    with wallet.lock:
        for o in tx.output():
            mine = wallet.w.is_mine(o.script_pubkey)
            try: addr = str(bdk.Address.from_script(o.script_pubkey, BDK_NET))
            except Exception: addr = '(unusual output)'
            outs.append({'address': addr, 'sats': o.value.to_sat(), 'change': bool(mine)})
    fee = p.fee()
    vs = tx.vsize()
    return {'outputs': outs, 'fee': fee, 'vsize': vs, 'feeRate': round(fee / vs, 1) if vs else None,
            'sending': sum(o['sats'] for o in outs if not o['change'])}

def create_pending(wid, recipients, fee_rate, send_max=False, note=''):
    w = get(wid)
    try: fee_rate = float(fee_rate)
    except Exception: raise UserError('Pick a network fee.')
    if not 1 <= fee_rate <= 2000: raise UserError('The fee rate should be between 1 and 2,000 sats per vbyte.')
    fee_rate = int(round(fee_rate))
    rs = []
    if not recipients: raise UserError('Add who to send to.')
    for r in recipients[:50]:
        a = parse_address(r.get('address'))
        sats = 0
        if not send_max:
            try: sats = int(r.get('sats'))
            except Exception: raise UserError('Enter an amount.')
            if sats <= 0: raise UserError('Enter an amount above zero.')
            if sats > 21_000_000 * 100_000_000: raise UserError('That amount is more bitcoin than exists.')
        if w.w.is_mine(a.script_pubkey()): pass
        rs.append({'spk': a.script_pubkey(), 'sats': sats, 'address': str(a)})
    psbt = w.build_psbt(rs, fee_rate, send_max)
    b64 = psbt.serialize()
    item = {'id': secrets.token_hex(6), 'wallet': wid, 'psbt': b64, 'created': int(time.time()), 'note': (note or '').strip()[:80],
            'feeRate': fee_rate}
    with _plock:
        items = pending_all(); items.append(item); _save_pending(items)
    return item

def get_pending(pid):
    for p in pending_all():
        if p['id'] == pid: return p
    raise UserError('That transaction is no longer waiting. It may have been sent or cancelled.')

def pending_view(p):
    w = get(p['wallet'])
    v = psbt_view(w, p['psbt'])
    if p.get('feeRate'): v['feeRate'] = p['feeRate']
    v.update({'id': p['id'], 'wallet': p['wallet'], 'walletName': w.rec['name'], 'color': w.rec['color'], 'created': p['created'],
              'note': p.get('note', ''), 'signatures': sig_state(w, p['psbt']),
              'keys': [{'fingerprint': k['fingerprint'], 'label': k['label'] or ('Key %d' % (i + 1)), 'device': k.get('device')} for i, k in enumerate(w.rec['keys'])],
              'kind': w.rec['kind']})
    return v

def _same_tx(a_b64, b_b64):
    a = bdk.Psbt(a_b64).extract_tx_unchecked_fee_rate(); b = bdk.Psbt(b_b64).extract_tx_unchecked_fee_rate()
    return str(a.compute_txid()) == str(b.compute_txid())

def add_signatures(pid, signed_b64):
    with _plock:
        items = pending_all()
        p = next((x for x in items if x['id'] == pid), None)
        if not p: raise UserError('That transaction is no longer waiting.')
        try:
            signed = bdk.Psbt(signed_b64)
        except Exception:
            raise UserError("That file isn't a signed transaction (PSBT).")
        if not _same_tx(p['psbt'], signed.serialize()):
            raise UserError('That file is for a different transaction. Nothing was changed.')
        before = sig_state(get(p['wallet']), p['psbt'])['have']
        merged = bdk.Psbt(p['psbt']).combine(signed).serialize()
        after = sig_state(get(p['wallet']), merged)
        p['psbt'] = merged; _save_pending(items)
        return after, after['have'] > before

def drop_pending(pid):
    with _plock:
        items = [x for x in pending_all() if x['id'] != pid]; _save_pending(items)

def send_pending(pid):
    p = get_pending(pid); w = get(p['wallet'])
    st = sig_state(w, p['psbt'])
    if not st['complete']: raise UserError('This still needs %d more signature%s.' % (st['need'] - st['have'], '' if st['need'] - st['have'] == 1 else 's'))
    tx = w.finalize(p['psbt'])
    raw = tx.serialize().hex()
    txid = broadcast(raw)
    if p.get('note'): set_label(w.rec['id'], 'tx', str(tx.compute_txid()), p['note'])
    drop_pending(pid)
    threading.Thread(target=w.sync, daemon=True).start()
    return str(tx.compute_txid())

def to_b64(data):
    """Accept a PSBT as raw bytes, base64 or hex text (devices and wallets save it all three ways)."""
    if isinstance(data, str): data = data.encode()
    d = data.strip()
    if d[:5] == b'psbt\xff': return base64.b64encode(d).decode()
    try:
        t = d.decode('ascii').strip()
    except Exception:
        raise UserError("That file isn't a PSBT.")
    if re.fullmatch(r'[0-9a-fA-F]+', t) and t.lower().startswith('70736274ff'): return base64.b64encode(bytes.fromhex(t)).decode()
    try:
        if base64.b64decode(t, validate=True)[:5] == b'psbt\xff': return t
    except Exception: pass
    raise UserError("That file isn't a PSBT.")
