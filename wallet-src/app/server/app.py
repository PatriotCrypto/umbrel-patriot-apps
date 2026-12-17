"""Patriot Wallet web server: a JSON API plus the static interface."""
import base64, os, threading, time
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import JSONResponse, Response, FileResponse
from fastapi.staticfiles import StaticFiles
import segno

from . import engine as E
from . import keys as K
from . import devices as D

VERSION = '0.1.0'
PUBLIC = os.path.join(os.path.dirname(__file__), '..', 'public')
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

@app.middleware('http')
async def guard(request: Request, call_next):
    # Changes must come from this page: a custom header plus a same-origin check.
    if request.method not in ('GET', 'HEAD'):
        if request.headers.get('x-pw') != '1':
            return JSONResponse({'error': 'Refused.'}, 403)
        origin = request.headers.get('origin')
        if origin and origin.split('://', 1)[-1] != request.headers.get('host', ''):
            return JSONResponse({'error': 'Refused.'}, 403)
        if int(request.headers.get('content-length') or 0) > 2_000_000:
            return JSONResponse({'error': 'That is too big.'}, 413)
    resp = await call_next(request)
    resp.headers['X-Content-Type-Options'] = 'nosniff'
    resp.headers['Referrer-Policy'] = 'no-referrer'
    resp.headers['X-Frame-Options'] = 'SAMEORIGIN'
    resp.headers['Content-Security-Policy'] = ("default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; "
                                               "connect-src 'self'; font-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
    if request.url.path.startswith('/api/'): resp.headers['Cache-Control'] = 'no-store'
    return resp

@app.exception_handler(E.UserError)
async def user_error(_, e): return JSONResponse({'error': str(e)}, 400)
@app.exception_handler(Exception)
async def other_error(_, e):
    import traceback; traceback.print_exc()
    return JSONResponse({'error': 'Something went wrong on the Umbrel side. Try again; if it keeps happening, restart Patriot Wallet.'}, 500)
@app.exception_handler(D.DeviceError)
async def device_error(_, e): return JSONResponse({'error': str(e)}, 400)

async def body(req):
    try: return await req.json()
    except Exception: raise E.UserError('Bad request.')

def qr_svg(text):
    q = segno.make(text, error='m', micro=False)
    return q.svg_inline(scale=6, border=2, dark='#0b0f1e', light='#ffffff', omitsize=False)

# ---------- status ----------
@app.get('/api/status')
def api_status():
    s = E.status()
    s['version'] = VERSION
    s['mempoolPort'] = int(os.environ.get('APP_MEMPOOL_PORT', '3006'))
    s['pending'] = len(E.pending_all())
    return s

@app.get('/api/fees')
def api_fees(): return E.fee_options()

# ---------- wallets ----------
@app.get('/api/wallets')
def api_wallets(): return [w.summary() for w in E.all_wallets()]

@app.post('/api/wallets')
async def api_create(req: Request):
    b = await body(req)
    if b.get('descriptor'):
        w = E.import_descriptor(b.get('name'), b['descriptor'])
        return w.summary()
    kind = b.get('kind'); keylist = []
    for i, k in enumerate(b.get('keys') or []):
        try:
            if k.get('xpub') and k.get('fingerprint'):
                one = {'fingerprint': K.norm_fp(k['fingerprint']), 'path': K.norm_path(k.get('path')), 'xpub': K.normalize_xpub(k['xpub'], E.MAINNET)}
            else:
                one = K.parse_key(k.get('text'), kind, E.MAINNET)
        except ValueError as e:
            raise E.UserError(('Key %d: ' % (i + 1) if kind == 'multi' else '') + str(e))
        one['label'] = str(k.get('label') or '')[:30]
        if k.get('device'): one['device'] = str(k['device'])[:20]
        keylist.append(one)
    w = E.create_wallet(b.get('name'), kind, b.get('threshold', 1), keylist, b.get('color'))
    return w.summary()

@app.post('/api/keys/parse')
async def api_parse_key(req: Request):
    b = await body(req)
    try: return K.parse_key(b.get('text'), b.get('kind'), E.MAINNET)
    except ValueError as e: raise E.UserError(str(e))

@app.get('/api/wallets/{wid}')
def api_wallet(wid: str):
    w = E.get(wid)
    s = w.summary()
    s['transactions'] = w.transactions()
    s['addresses'] = w.addresses()
    s['descriptor'] = w.rec['descriptor']
    s['keyDetail'] = [{'fingerprint': k['fingerprint'], 'path': 'm/' + k['path'], 'xpub': k['xpub'], 'label': k['label'], 'device': k.get('device')} for k in w.rec['keys']]
    return s

@app.patch('/api/wallets/{wid}')
async def api_wallet_edit(wid: str, req: Request):
    b = await body(req)
    E.update_wallet(wid, b.get('name'), b.get('color'), b.get('keyLabels'))
    return E.get(wid).summary()

@app.delete('/api/wallets/{wid}')
def api_wallet_delete(wid: str):
    E.remove_wallet(wid); return {'ok': True}

@app.post('/api/wallets/{wid}/sync')
def api_sync(wid: str):
    w = E.get(wid); w.sync(wait=True); return w.summary()

@app.post('/api/wallets/{wid}/receive')
async def api_receive(wid: str, req: Request):
    b = await body(req)
    w = E.get(wid)
    i, a = w.new_address() if b.get('fresh') else w.next_address()
    return {'index': i, 'address': a, 'qr': qr_svg('bitcoin:' + (a.upper() if a.lower().startswith(('bc1', 'tb1', 'bcrt1')) else a))}

@app.post('/api/wallets/{wid}/label')
async def api_label(wid: str, req: Request):
    b = await body(req)
    if b.get('what') not in ('tx', 'address'): raise E.UserError('Bad request.')
    E.set_label(wid, b['what'], b.get('key'), b.get('text')); return {'ok': True}

@app.get('/api/wallets/{wid}/backup')
def api_backup(wid: str):
    w = E.get(wid); r = w.rec
    lines = ['Patriot Wallet backup', '======================', '',
             'Wallet: %s' % r['name'], 'Network: %s' % E.NETWORK,
             'Type: %s' % ('Single signature (native SegWit, BIP84)' if r['kind'] == 'single' else '%d of %d multisig (native SegWit P2WSH, BIP48)' % (r['threshold'], len(r['keys']))), '',
             'This file has NO private keys. It cannot spend your bitcoin.', 'With it, any wallet that reads output descriptors (Sparrow, Specter, Nunchuk, Bitcoin Core)',
             'can watch this wallet, and with the hardware wallets (%s) it can spend.' % ('your device' if r['kind'] == 'single' else 'any %d of them' % r['threshold']), '',
             'Descriptor:', r['descriptor'], '', 'Keys:']
    for k in r['keys']: lines.append('  %s  %s  m/%s  %s' % (k['fingerprint'], (k['label'] or '-').ljust(14), k['path'], k['xpub']))
    lines += ['', 'Made %s' % time.strftime('%Y-%m-%d', time.localtime())]
    fn = 'Patriot Wallet backup - %s.txt' % ''.join(c for c in r['name'] if c.isalnum() or c in ' -_')
    return Response('\n'.join(lines) + '\n', media_type='text/plain', headers={'Content-Disposition': 'attachment; filename="%s"' % fn})

@app.get('/api/wallets/{wid}/coldcard')
def api_coldcard(wid: str):
    w = E.get(wid); r = w.rec
    if r['kind'] != 'multi': raise E.UserError('Coldcard setup files are only for shared wallets.')
    txt = K.coldcard_file(r['name'], r['threshold'], r['keys'], E.MAINNET)
    return Response(txt, media_type='text/plain', headers={'Content-Disposition': 'attachment; filename="patriot-wallet-%s.txt"' % r['id']})

# ---------- devices ----------
@app.get('/api/devices')
def api_devices(): return D.enumerate_devices(E.NETWORK)

def _dev(b):
    d = b.get('device') or {}
    if not d.get('type') or not d.get('path'): raise E.UserError('Pick a device.')
    return {'type': str(d['type']), 'path': str(d['path'])}

@app.post('/api/devices/xpub')
async def api_device_xpub(req: Request):
    b = await body(req)
    kind = b.get('kind')
    path = K.norm_path(b.get('path') or K.default_path(kind, E.MAINNET))
    r = D.get_xpub(_dev(b), E.NETWORK, path)
    r['xpub'] = K.normalize_xpub(r['xpub'], E.MAINNET)
    return r

@app.post('/api/wallets/{wid}/show-address')
async def api_show(wid: str, req: Request):
    b = await body(req)
    w = E.get(wid)
    try: idx = int(b.get('index'))
    except Exception: raise E.UserError('Bad address.')
    want = str(w.w.peek_address(E.bdk.KeychainKind.EXTERNAL, idx).address)
    got = D.display_address(_dev(b), E.NETWORK, w.address_descriptor(idx))
    return {'address': got, 'match': got == want}

# ---------- spending ----------
@app.post('/api/wallets/{wid}/send')
async def api_send(wid: str, req: Request):
    b = await body(req)
    p = E.create_pending(wid, b.get('recipients'), b.get('feeRate'), bool(b.get('max')), b.get('note'))
    return E.pending_view(p)

@app.get('/api/pending')
def api_pending():
    out = []
    for p in E.pending_all():
        try: out.append(E.pending_view(p))
        except Exception: pass
    return out

@app.get('/api/pending/{pid}')
def api_pending_one(pid: str): return E.pending_view(E.get_pending(pid))

@app.delete('/api/pending/{pid}')
def api_pending_drop(pid: str): E.drop_pending(pid); return {'ok': True}

@app.get('/api/pending/{pid}/psbt')
def api_pending_file(pid: str):
    p = E.get_pending(pid)
    return Response(base64.b64decode(p['psbt']), media_type='application/octet-stream',
                    headers={'Content-Disposition': 'attachment; filename="patriot-wallet-%s.psbt"' % pid})

@app.post('/api/pending/{pid}/upload')
async def api_pending_upload(pid: str, req: Request):
    b = await body(req)
    raw = b.get('data') or ''
    data = base64.b64decode(raw) if b.get('encoding') == 'base64' else raw
    st, added = E.add_signatures(pid, E.to_b64(data))
    if not added: raise E.UserError("That file didn't add any new signatures. Check the device signed it, then load the signed file.")
    return E.pending_view(E.get_pending(pid))

@app.post('/api/pending/{pid}/sign-device')
async def api_pending_sign(pid: str, req: Request):
    b = await body(req)
    p = E.get_pending(pid)
    signed = D.sign(_dev(b), E.NETWORK, p['psbt'])
    st, added = E.add_signatures(pid, signed)
    if not added: raise E.UserError("The device didn't add a signature. Is it one of this wallet's keys, and does it know this wallet?")
    return E.pending_view(E.get_pending(pid))

@app.post('/api/pending/{pid}/broadcast')
def api_pending_send(pid: str):
    txid = E.send_pending(pid)
    return {'txid': txid}

# ---------- interface ----------
app.mount('/', StaticFiles(directory=PUBLIC, html=True), name='public')

@app.on_event('startup')
def start():
    E.boot()
    threading.Thread(target=E.sync_loop, daemon=True).start()
