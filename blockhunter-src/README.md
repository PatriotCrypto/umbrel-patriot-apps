# Block Hunter

A private dashboard for your solo Bitcoin mining pool, running on your Umbrel.

Block Hunter watches a [Public Pool](https://github.com/benjamin-wilson/public-pool) server and turns its public stats into something you can check from your phone: how fast the pool is, who is mining, how your own miners are doing, and the honest odds of finding a block.

## What you see

- **Pool hashrate** now, plus 24 hour, 7 day and 30 day charts. Block Hunter keeps its own history, and fills the first day from the pool's own chart so it is never empty.
- **The hunt:** expected time to a block, the chance in a day and in a year, the pool's slice of all mining, and how close the best share ever came to being a block.
- **Your miners:** add the Bitcoin address your miners use as their username. Each worker shows its speed, best share, uptime and when it was last seen. A worker that goes quiet turns red.
- **Miners on the pool** by type (NerdAxe, Bitaxe, cgminer and so on), the best shares ever, blocks found, and a short list of recent alerts.

## Alerts (optional)

Turn on [ntfy](https://ntfy.sh) in Settings, pick a private topic, and Block Hunter sends a phone notification when:

- a block is found
- one of your miners goes quiet, and when it comes back
- the pool's hashrate falls well below its own 24 hour average
- the pool sets a new best share
- the pool stops answering

Every alert can be switched off, and the quiet time and drop size are yours to set. The first time it runs it only learns what is normal, so installing it never fires a pile of old news.

## Setup

1. Install Block Hunter from the Patriot Apps store.
2. Open it, tap the gear, and add your mining address.
3. If your pool is not the Patriot Crypto Pool, change the pool address to your own Public Pool server (for example `https://pool.example.com`).

## Privacy and safety

Block Hunter is read-only. It asks the pool only for public numbers (`/api/pool`, `/api/network`, `/api/info`, `/api/info/chart` and `/api/client/<address>`). It never touches keys, wallets or your node, and it stores its settings and history in its own folder on your Umbrel. The only other thing it can contact is the ntfy server you choose. Umbrel's own sign-in protects the page.

## Building

Zero runtime dependencies, Node 22.

```
cd app
node --test test/*.test.js     # runs against a built-in fake pool
node test/demo.js              # the whole app on http://127.0.0.1:3999 with fake data
```

## License

MIT. An independent community app, not affiliated with Public Pool, ntfy or Umbrel.
