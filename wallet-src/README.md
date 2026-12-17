# Patriot Wallet for Umbrel

**A Bitcoin wallet for your own node and the hardware wallets you already own.** Patriot Wallet runs on your Umbrel next
to the Bitcoin Node, Electrs and Mempool apps. Your hardware wallet keeps the keys. Patriot Wallet builds each
transaction, your device signs it, and your own node sends it.

![Patriot Wallet home screen in the Aurora look](docs/screenshots/home.png)

*Screenshots are from a test network, so the addresses start with `bcrt1` and the balances are test coins.*

## What it does

- **Built on your node.** Bitcoin Node broadcasts your transactions. Electrs finds your history. Mempool supplies live fee
  estimates and the bitcoin price, and every transaction links to it. The three apps' status sits on every screen.
- **Never holds a key.** Patriot Wallet stores public keys only. Anything that looks like a private key is refused.
- **One-key and shared wallets.** Make an everyday wallet signed by one device, or a shared (multisig) wallet such as
  2 of 3 for a business treasury or family savings. You can also import a wallet from Sparrow, Specter or Nunchuk by
  pasting its descriptor.
- **Sign on the device or with a file.** Plug the hardware wallet into the Umbrel and press Sign on device, or download
  the transaction, sign it air-gapped, and load the signed file back.
- **Signatures that wait for each other.** A shared-wallet payment shows on the home screen until enough people have
  signed, with who has signed and who is left.
- **Receive with confidence.** Fresh address each time, a QR code, the first and last four characters in bold, and a
  button that shows the address on your hardware wallet so you can check it's really yours.
- **Backups.** Every wallet has a backup file (its descriptor, no private keys). Shared wallets also get a Coldcard setup
  file.
- **Four looks**, amounts in BTC, sats or dollars, hide balances for screen sharing, and a phone layout.

| | |
|---|---|
| ![Reviewing and signing a 2 of 3 payment](docs/screenshots/sign-multisig.png) | ![Receiving, in the Umbrel look](docs/screenshots/receive.png) |
| **Review and sign.** One of two signatures is in; the other two keys can sign on a device or with a file. | **Receive.** QR code, grouped address and an on-device check. Shown in the Umbrel look. |
| ![Setting up a shared wallet, in the Cold Storage look](docs/screenshots/new-multisig.png) | ![Settings and the four looks, in Daylight](docs/screenshots/looks.png) |
| **Shared wallets.** Pick how many signatures are needed out of how many keys. Shown in Cold Storage. | **Looks.** Aurora, Daylight, Umbrel and Cold Storage. |

<p><img src="docs/screenshots/phone.png" alt="Patriot Wallet on a phone" width="260"></p>

There's something etched into the logo, if you knock enough times.

## Hardware wallets

| Device | How it connects |
|---|---|
| Trezor (Model One, Model T, Safe 3, Safe 5) | USB |
| OneKey (models that speak the Trezor protocol over USB) | USB |
| Coldcard (Mk4, Q) | USB, or microSD file |
| Jade, Jade Plus | USB, or file |
| BitBox02, Ledger, KeepKey | USB |
| Passport, Keystone, SeedSigner and any device that signs a PSBT file | File |

USB support comes from [HWI](https://github.com/bitcoin-core/HWI), the Bitcoin Core project's hardware wallet library.
Plug the device into a USB port on the Umbrel (the Umbrel Pro's ports are USB-C, so you may need an adapter) and unlock
it.

**Shared wallets on each device.** Trezor and OneKey need nothing extra. A Jade learns the shared wallet the first time
you check an address on it. A Coldcard needs the wallet's setup file: put it on the microSD card and go to Settings ›
Multisig Wallets › Import from File.

## Get started

1. Install **Bitcoin Node**, **Electrs** and **Mempool** from the Umbrel App Store and let them finish syncing.
2. Add the Patriot Apps community store and install **Patriot Wallet**:
   ```
   https://github.com/PatriotCrypto/umbrel-patriot-apps
   ```
3. Open Patriot Wallet, press **Add your first wallet**, and add the key from a plugged-in device or from the file your
   device exports (Coldcard: Advanced › Export Wallet › Generic JSON).
4. Download the backup file when asked. For a shared wallet, give every key holder a copy: to recover a shared wallet
   you need enough of the keys **and** this file.

## Privacy and security

- Public keys and descriptors only. No seed words, no private keys, nothing that can spend on its own.
- Everything runs on your Umbrel and talks only to the Bitcoin Node, Electrs and Mempool apps. The one exception is a
  Jade unlocked over USB, which checks its PIN with Blockstream's PIN server, as it does in every wallet app.
- Behind your Umbrel login. Changes need a header only the app's own page sends, and must come from the same address.
- The container can open only USB devices and USB serial ports. Nothing else in `/dev` is reachable.

## Building

The image is built for x86-64 and ARM64. On x86-64 it uses the published BDK wheel. On ARM64 it compiles BDK from
source (there is no ready-made ARM wheel), which takes a while the first time.

```
cd app
docker buildx build --platform linux/amd64,linux/arm64 -t ghcr.io/patriotcrypto/patriot-wallet:0.1.0 --push .
```

## Credits

[BDK](https://bitcoindevkit.org) (MIT or Apache-2.0), [HWI](https://github.com/bitcoin-core/HWI) (MIT),
[segno](https://github.com/heuer/segno) (BSD), FastAPI, and the Inter font (SIL Open Font License). Not affiliated with
or endorsed by Umbrel, Trezor, OneKey, Coinkite, Blockstream or any other company named here.

MIT license.
