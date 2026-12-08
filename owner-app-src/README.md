# Minute Book

A private corporate record book and owner-governance tool for a small closely held company. It is built for one person who keeps the records on behalf of all the owners and attaches the signed documents as evidence.

It runs on your own Umbrel, has a single login, and makes **no outside network calls** (the only server it ever contacts is the Mempool app on your own Umbrel, if you use wallet tracking): no cloud, no analytics, no fonts or scripts from other sites. PDFs are generated on the server.

> **A record-keeping tool, not legal advice.** The signed documents are the legal record. Have an attorney review your agreements, resolutions and minutes, and have your attorney and CPA confirm any figure before you rely on it.

## No company data in the code

The app ships empty. The company name, owner names, share counts and every term from the shareholder agreement (prices, rates, day counts, thresholds) are entered inside the app after install and live only in the app's data folder. Nothing about a particular company is in this repository. The tests use made-up numbers.

## What it does

- **Share register.** Holders, issuances, transfers, redemptions and restatements. Each entry has a date, an optional certificate number and a link to the document that authorized it. The cap table can be shown as of any date and exported to CSV and PDF. Entries are never edited or deleted; a mistake is corrected by voiding the entry and recording the right one. The register refuses entries that would give anyone negative shares or exceed the authorized total.
- **Document vault.** PDF, Word, text, spreadsheet and image files, tagged by type, effective date and status (draft, signed, superseded). Every version is kept, a stored file is never overwritten, and a checksum can be re-checked at any time. Full-text search reads PDF (`pdftotext`), Word, OpenDocument and text files locally.
- **Amendments and written consents.** Log changes to the shareholder agreement, articles and bylaws with links to the old and new versions. Draft a written consent as a PDF to print and sign, record each owner's signature date, and attach the signed copy.
- **Meeting minutes.** Annual and special meeting templates with attendees, agenda, discussion, motions and votes, action items, a minutes PDF, and archiving that locks the record.
- **Votes.** One vote per owner. Decision types can be marked as needing a unanimous vote regardless of amount, with an optional dollar threshold. A motion can be marked passed only when every owner has voted yes and a document marked Signed is attached. If the owners disagree, a deadlock is recorded and the steps you define in Settings are added with due dates.
- **Compliance.** Reminders for annual and recurring items plus anything you add, a petty cash alert (manual entry or CSV import; the higher of a minimum and one week of payroll), and an emergency payroll draw log with a notice check and a repayment tracker.
- **Electronic signatures.** Each owner draws or types a signature on the record keeper's screen (in person or on a video call). Each signature stores the date and time, an agreement statement and a SHA-256 fingerprint of the record. Signed records lock, and a signed PDF is stored in the vault automatically. Signatures are permanent.
- **Line of credit.** Facility terms, withdrawals with purpose, a linked vote and each owner's signature, payments (principal, interest, fees) with a signature, running balance, statement PDF and CSV. Mistakes are voided with a reason, never deleted.
- **Bitcoin treasury.** Wallets (single, multisig, custodial), hardware devices, where seed backups, passphrases and PINs are kept, recovery tests and watch addresses. The app records locations only and refuses to save anything that looks like a seed phrase, key, passphrase or PIN. A Refresh button reads balances from the Mempool app on your own Umbrel (no outside service is contacted).
- **Emergency fund.** A goal of 3 to 6 months of expenses, set in Settings, counting recorded savings plus an optional percentage of the Bitcoin treasury and of the unused line of credit.
- **Buyout estimate.** A reference calculator for death and disability buyouts: price, up-front amounts, the note, the term extended in whole years to keep the annual payment under the cap, and a payment schedule. Clearly labeled as an estimate.
- **Audit log.** Every change is recorded with a date. The log is append-only (database triggers refuse updates and deletes) and each entry is chained to the one before it so tampering can be detected.
- **Encrypted backups.** One file holding the database and every document, encrypted with AES-256-GCM using a key derived from a passphrase you choose. Restore is verified before anything is replaced.

## Security

- Password hashed with scrypt, optional TOTP two-factor code, lock-out after repeated failures, sessions that end after two idle hours.
- Umbrel's own sign-in stays in front of the app (nothing is whitelisted). Reach it over your private network, for example Tailscale. Do not expose the port to the internet.
- Strict content security policy, cookies that are HttpOnly and SameSite=Strict, and a custom request header plus origin check on every change.
- The container runs read-only with all capabilities dropped after start-up and the app running as an unprivileged user.

## Setup

1. Open the app and create the login. Turn on two-factor sign-in in Settings if you like.
2. In Settings, enter the company name, add the owners, and enter the agreement terms.
3. Record the share issuances in the Share register and upload the signed agreements to the Document vault.
4. Set due dates on the Compliance reminders.
5. Download an encrypted backup and keep the passphrase somewhere safe. Without it a backup cannot be opened.

## Development

```
cd app
npm install
npm test
DATA_DIR=./data PORT=3000 node server.js
```

Node 22.13 or newer (uses the built-in `node:sqlite`). The only runtime packages are `pdfkit` and `qrcode`. PDF search needs `pdftotext` (poppler-utils) on the path; without it PDFs are stored but not text-indexed.

## License

[MIT](LICENSE). Copyright (c) 2026 PatriotCrypto.
