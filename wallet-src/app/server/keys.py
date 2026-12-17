"""Parse public keys and wallet descriptors people paste or load from a file.

Accepts:
  * key origin strings:     [73c5da0a/48h/0h/0h/2h]xpub6E...
  * SLIP-132 keys:          zpub / Zpub / ypub / vpub / Vpub ... (converted to xpub / tpub)
  * Coldcard JSON exports:  generic wallet export (bip84, bip48_2) and multisig xpub export (p2wsh)
  * other wallets' JSON:    anything with xfp / xpub / deriv style fields
  * whole descriptors:      wpkh(...) and wsh(sortedmulti(...)) from Sparrow, Specter, Nunchuk, etc.
Nothing here ever sees a private key; anything that looks like one is refused.
"""
import base64, hashlib, json, re

B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

def b58decode(s):
    n = 0
    for c in s:
        if c not in B58: raise ValueError('not base58')
        n = n * 58 + B58.index(c)
    raw = n.to_bytes((n.bit_length() + 7) // 8, 'big')
    pad = len(s) - len(s.lstrip('1'))
    raw = b'\0' * pad + raw
    data, chk = raw[:-4], raw[-4:]
    if hashlib.sha256(hashlib.sha256(data).digest()).digest()[:4] != chk: raise ValueError('bad checksum')
    return data

def b58encode(data):
    data = data + hashlib.sha256(hashlib.sha256(data).digest()).digest()[:4]
    n = int.from_bytes(data, 'big'); out = ''
    while n: n, r = divmod(n, 58); out = B58[r] + out
    return '1' * (len(data) - len(data.lstrip(b'\0'))) + out

# version bytes -> (is_mainnet, is_private)
VERSIONS = {
    '0488b21e': (True, False), '049d7cb2': (True, False), '04b24746': (True, False), '0295b43f': (True, False), '02aa7ed3': (True, False),
    '043587cf': (False, False), '044a5262': (False, False), '045f1cf6': (False, False), '024289ef': (False, False), '02575483': (False, False),
    '0488ade4': (True, True), '049d7878': (True, True), '04b2430c': (True, True), '0295b005': (True, True), '02aa7a99': (True, True),
    '04358394': (False, True), '044a4e28': (False, True), '045f18bc': (False, True), '024285b5': (False, True), '02575048': (False, True),
}

def normalize_xpub(k, mainnet):
    """Turn any SLIP-132 public key into a plain xpub (mainnet) or tpub (test networks)."""
    k = k.strip()
    data = b58decode(k)
    if len(data) != 78: raise ValueError('That key is the wrong length.')
    ver = data[:4].hex()
    if ver not in VERSIONS: raise ValueError('That is not an extended public key.')
    is_main, is_priv = VERSIONS[ver]
    if is_priv: raise ValueError('That is a PRIVATE key. Never paste a private key anywhere. Use the public key (xpub) instead.')
    if is_main != mainnet: raise ValueError('That key is for a different Bitcoin network than this node.')
    return b58encode(bytes.fromhex('0488b21e' if mainnet else '043587cf') + data[4:])

def norm_path(p):
    p = (p or '').strip().lower().replace("'", 'h')
    if p.startswith('m/'): p = p[2:]
    p = p.strip('/')
    if p == 'm': p = ''
    if p and not re.fullmatch(r"\d+h?(/\d+h?)*", p): raise ValueError('That derivation path does not look right.')
    return p

def norm_fp(fp):
    fp = (fp or '').strip().lower()
    if isinstance(fp, int): fp = '%08x' % fp
    if not re.fullmatch(r'[0-9a-f]{8}', fp): raise ValueError('The fingerprint should be 8 letters and numbers, like 73c5da0a.')
    return fp

def coin(mainnet): return '0h' if mainnet else '1h'
def default_path(kind, mainnet): return f"84h/{coin(mainnet)}/0h" if kind == 'single' else f"48h/{coin(mainnet)}/0h/2h"

KEY_RE = re.compile(r"\[([0-9a-fA-F]{8})((?:/\d+['hH]?)*)\]([1-9A-HJ-NP-Za-km-z]{100,120})")

def parse_key(text, kind, mainnet, label=''):
    """Return {fingerprint, path, xpub, label} from pasted text or an uploaded file."""
    text = (text or '').strip()
    if not text: raise ValueError('Paste a public key or load the export file from your device.')
    if len(text) > 200_000: raise ValueError('That file is too big to be a key export.')
    if re.search(r'\b[xyzuvtYZUV]prv[1-9A-HJ-NP-Za-km-z]{100}', text):
        raise ValueError('That contains a PRIVATE key. Never paste a private key anywhere. Use the public key export instead.')
    if text.startswith('{'):
        try: j = json.loads(text)
        except Exception: raise ValueError('That file is not valid JSON.')
        return _from_json(j, kind, mainnet, label)
    m = KEY_RE.search(text)
    if m:
        return {'fingerprint': norm_fp(m.group(1)), 'path': norm_path(m.group(2)), 'xpub': normalize_xpub(m.group(3), mainnet), 'label': label}
    raise ValueError('Include the key origin, like [73c5da0a/48h/0h/0h/2h]xpub..., or load the export file from your device.')

def _from_json(j, kind, mainnet, label):
    xfp = j.get('xfp') or j.get('master_fingerprint') or j.get('fingerprint')
    want = ['bip84', 'p2wpkh'] if kind == 'single' else ['bip48_2', 'p2wsh']
    for k in want:  # Coldcard generic export: {"bip84": {"xpub", "deriv", "_pub"}}, multisig export: {"p2wsh": "Zpub", "p2wsh_deriv"}
        v = j.get(k)
        if isinstance(v, dict) and (v.get('xpub') or v.get('_pub')):
            return {'fingerprint': norm_fp(v.get('xfp') or xfp), 'path': norm_path(v.get('deriv')), 'xpub': normalize_xpub(v.get('_pub') or v['xpub'], mainnet), 'label': label}
        if isinstance(v, str) and j.get(k + '_deriv'):
            return {'fingerprint': norm_fp(xfp), 'path': norm_path(j[k + '_deriv']), 'xpub': normalize_xpub(v, mainnet), 'label': label}
    for d in (j.get('descriptor'), j.get('desc')):
        if isinstance(d, str):
            m = KEY_RE.search(d)
            if m: return parse_key(m.group(0), kind, mainnet, label)
    if j.get('xpub') and (j.get('deriv') or j.get('derivation') or j.get('path')):
        return {'fingerprint': norm_fp(xfp), 'path': norm_path(j.get('deriv') or j.get('derivation') or j.get('path')), 'xpub': normalize_xpub(j['xpub'], mainnet), 'label': label}
    raise ValueError("Couldn't find a %s key in that file." % ('single-signature (BIP84)' if kind == 'single' else 'multisig (BIP48)'))

def key_str(k, multipath=True):
    p = ('/' + k['path']) if k['path'] else ''
    return f"[{k['fingerprint']}{p}]{k['xpub']}/" + ('<0;1>/*' if multipath else '0/*')

def build_descriptor(kind, threshold, keys):
    if kind == 'single':
        if len(keys) != 1: raise ValueError('A single-signature wallet uses one key.')
        return f"wpkh({key_str(keys[0])})"
    n = len(keys)
    if n < 2 or n > 15: raise ValueError('A shared wallet needs 2 to 15 keys.')
    if not 1 <= threshold <= n: raise ValueError('Signatures needed must be between 1 and the number of keys.')
    if len({k['fingerprint'] + k['xpub'] for k in keys}) != n: raise ValueError('The same key was added twice.')
    if len({k['xpub'] for k in keys}) != n: raise ValueError('The same key was added twice.')
    return f"wsh(sortedmulti({threshold},{','.join(key_str(k) for k in keys)}))"

DESC_KEY_RE = re.compile(r"\[([0-9a-fA-F]{8})((?:/\d+['hH]?)*)\]([1-9A-HJ-NP-Za-km-z]{100,120})(?:/(?:<0;1>|0|1|\{0,1\})/\*)?")

def parse_descriptor(text, mainnet):
    """Import a whole wallet from a descriptor another wallet exported."""
    t = re.sub(r'\s+', '', (text or '')).split('#')[0]
    if re.search(r'[xyzuvtYZUV]prv', t): raise ValueError('That descriptor contains a PRIVATE key. Use the public (watch-only) export.')
    keys = [{'fingerprint': norm_fp(m.group(1)), 'path': norm_path(m.group(2)), 'xpub': normalize_xpub(m.group(3), mainnet), 'label': ''}
            for m in DESC_KEY_RE.finditer(t)]
    if t.startswith('wpkh(') and len(keys) == 1: return 'single', 1, keys
    m = re.match(r'wsh\(sortedmulti\((\d+),', t)
    if m and keys: return 'multi', int(m.group(1)), keys
    raise ValueError('Patriot Wallet can import native SegWit wallets: wpkh(...) for one key or wsh(sortedmulti(...)) for shared wallets.')

def coldcard_file(name, threshold, keys, mainnet):
    """Text file a Coldcard imports to learn a shared wallet (Settings > Multisig Wallets > Import from File)."""
    safe = re.sub(r'[^A-Za-z0-9 _-]', '', name)[:20] or 'Patriot Wallet'
    lines = [f'# Patriot Wallet setup file for Coldcard', f'Name: {safe}', f'Policy: {threshold} of {len(keys)}', 'Format: P2WSH', '']
    for k in keys:
        lines.append(f"Derivation: m/{k['path'].replace('h', chr(39))}")
        lines.append(f"{k['fingerprint'].upper()}: {k['xpub']}")
        lines.append('')
    return '\n'.join(lines)
