"""Hardware wallets plugged into the Umbrel, through HWI.

Every call opens the device, does one thing and closes it. Calls run one at a time
(a lock) because two programs talking to one USB device at once confuses it.
Nothing here can read a private key: hardware wallets never give them out.
"""
import threading
from hwilib import commands
from hwilib.common import Chain

_lock = threading.Lock()

NAMES = {'trezor': 'Trezor', 'coldcard': 'Coldcard', 'jade': 'Jade', 'bitbox02': 'BitBox02', 'ledger': 'Ledger',
         'keepkey': 'KeepKey', 'onekey': 'OneKey'}

def chain_for(network):
    return {'bitcoin': Chain.MAIN, 'testnet': Chain.TEST, 'testnet4': Chain.TEST, 'signet': Chain.SIGNET, 'regtest': Chain.REGTEST}.get(network, Chain.MAIN)

def _friendly(d):
    t = d.get('type', '')
    model = (d.get('model') or '').lower()
    name = NAMES.get(t, t.title())
    if t == 'trezor' and 'k1-14am' in model: name = 'OneKey'
    if t == 'trezor' and model.startswith('trezor_safe'): name = 'Trezor Safe'
    return name

class DeviceError(Exception):
    pass

def _explain(e):
    s = str(e)
    low = s.lower()
    if 'pin' in low and ('locked' in low or 'unlock' in low or 'needs' in low): return 'Unlock your device with its PIN, then try again.'
    if 'passphrase' in low: return 'Your device is asking for a passphrase. Enter it on the device, then try again.'
    if 'denied' in low or 'cancel' in low or 'rejected' in low: return 'The device said no. Nothing was signed or changed.'
    if 'not registered' in low or 'unknown multisig' in low or 'unregistered' in low:
        return 'This device does not know this shared wallet yet. Set it up on the device first (see the wallet\'s Devices tab).'
    if 'permission' in low or 'access' in low: return "Patriot Wallet can't open the device. Unplug it, plug it back in, and try again."
    return s or 'The device did not answer. Check the cable and that it is unlocked.'

def enumerate_devices(network):
    with _lock:
        try:
            found = commands.enumerate(chain=chain_for(network))
        except Exception as e:
            raise DeviceError(_explain(e))
    out = []
    for d in found:
        out.append({
            'type': d.get('type'), 'path': d.get('path'), 'model': d.get('model'), 'name': _friendly(d),
            'fingerprint': (d.get('fingerprint') or '').lower() or None,
            'needsUnlock': bool(d.get('needs_pin_sent') or d.get('needs_passphrase_sent')),
            'error': d.get('error'),
        })
    return out

def _client(dev, network):
    c = commands.get_client(dev['type'], dev['path'], chain=chain_for(network))
    if c is None: raise DeviceError("That device isn't plugged in anymore.")
    return c

def _run(dev, network, fn):
    with _lock:
        c = None
        try:
            c = _client(dev, network)
            return fn(c)
        except DeviceError:
            raise
        except Exception as e:
            raise DeviceError(_explain(e))
        finally:
            try:
                if c: c.close()
            except Exception:
                pass

def get_xpub(dev, network, path):
    hpath = 'm/' + path.replace('h', "'")
    def go(c):
        x = commands.getxpub(c, hpath, expert=False)
        fp = c.get_master_fingerprint().hex()
        if 'error' in x: raise DeviceError(_explain(x['error']))
        return {'fingerprint': fp, 'path': path, 'xpub': x['xpub']}
    return _run(dev, network, go)

def sign(dev, network, psbt_b64):
    def go(c):
        r = commands.signtx(c, psbt_b64)
        if 'error' in r: raise DeviceError(_explain(r['error']))
        return r['psbt']
    return _run(dev, network, go)

def display_address(dev, network, desc):
    def go(c):
        r = commands.displayaddress(c, desc=desc)
        if 'error' in r: raise DeviceError(_explain(r['error']))
        return r['address']
    return _run(dev, network, go)
