# bitcoin-wallet-hound

Generates Bitcoin wallets (multiple addresses per derivation path) and queries an **Electrum** server for balances. The console shows a header with stats and a recap; addresses with a non-zero balance are written to `balance.txt`.

## Requirements

- Node.js
- Electrum listening on `127.0.0.1:50001` (TCP), as configured in the code

## Install and run

```bash
npm install
npm run build
npm run start
```

## Output

- `balance.txt`: append-only lines with address, balance, and mnemonic when there is a relevant balance.

## Stop

Press `Ctrl+C` in the terminal.
