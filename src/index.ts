import {
    createElectrumClient,
    createNewWallet,
    getBalanceByScriptHash,
    subscribeScriptHash,
    toElectrumScriptHash,
} from './utils/bitcoin.utils.js';
import { appendFile } from 'fs/promises';
import chalk from 'chalk';

const formatMb = (value: number) => `${(value / (1024 * 1024)).toFixed(1)} MB`;

const ELECTRUM_HOST = '127.0.0.1';
const ELECTRUM_PORT = 50001;

const WINDOW_MS = 1_000;

const clearTerminal = () => {
    // ANSI clear screen + cursor home only when attached to a real TTY.
    // This prevents "refresh" escape sequences from hiding updates in logs.
    if (!process.stdout.isTTY) return;
    process.stdout.write('\x1b[2J\x1b[H');
};

const MENU_LINES = [
    'CTRL+C: stop',
    'balance.txt: output append-only',
    'Recap auto-refresh',
];

let lastEvent = '---';
let lastHeaderRenderAt = 0;

const renderHeader = (opts: {
    checkedThisWindow: number;
    totalChecked: number;
    walletCount: number;
    hitCount: number;
    mem: NodeJS.MemoryUsage;
    lastEvent?: string;
}) => {
    const rss = formatMb(opts.mem.rss);
    const heapUsed = formatMb(opts.mem.heapUsed);
    const heapTotal = formatMb(opts.mem.heapTotal);

    const addressesPerMin = Math.round(
        (opts.checkedThisWindow * 60_000) / WINDOW_MS,
    );

    clearTerminal();

    console.log(chalk.cyanBright.bold('Wallet Hound'));
    console.log(
        chalk.gray(
            `Electrum: ${ELECTRUM_HOST}:${ELECTRUM_PORT} (tcp) | output: balance.txt`,
        ),
    );
    console.log(chalk.gray('---'));

    console.log(chalk.cyanBright.bold('[RESOURCES]'));
    console.log(
        [
            chalk.blueBright('STATS'),
            `${chalk.bold('Addresses/min')}: ${chalk.yellow(
                addressesPerMin.toString(),
            )}`,
            `${chalk.bold('RAM RSS')}: ${chalk.magenta(rss)}`,
            `${chalk.bold('Heap')}: ${chalk.cyan(`${heapUsed} / ${heapTotal}`)}`,
        ].join(chalk.gray(' | ')),
    );
    console.log(chalk.gray('---'));

    console.log(chalk.cyanBright.bold('[RECAP]'));
    console.log(
        [
            `${chalk.bold('Wallets processed')}: ${chalk.yellow(
                opts.walletCount.toString(),
            )}`,
            `${chalk.bold('Addresses checked')}: ${chalk.yellow(
                opts.totalChecked.toString(),
            )}`,
            `${chalk.bold('Hits')}: ${chalk.greenBright(opts.hitCount.toString())}`,
        ].join(chalk.gray(' | ')),
    );

    const event = (opts.lastEvent ?? lastEvent).trim();
    const time = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
    console.log(chalk.gray(`Event: ${event} @ ${time}`));

    console.log(chalk.gray('---'));

    console.log(chalk.cyanBright.bold('[MENU]'));
    for (const line of MENU_LINES) {
        console.log(chalk.gray(`- ${line}`));
    }
};

async function main() {
    let client = createElectrumClient();
    await client.connect();

    let checkedThisWindow = 0;
    let totalChecked = 0;
    let walletCount = 0;
    let hitCount = 0;

    setInterval(() => {
        renderHeader({
            checkedThisWindow,
            totalChecked,
            walletCount,
            hitCount,
            mem: process.memoryUsage(),
            lastEvent,
        });
        checkedThisWindow = 0;
    }, WINDOW_MS);

    // Initial render immediately (do not wait for the interval).
    renderHeader({
        checkedThisWindow: 0,
        totalChecked,
        walletCount,
        hitCount,
        mem: process.memoryUsage(),
        lastEvent,
    });

    // Non-blocking file write queue (avoids appendFileSync).
    let writeQueue = Promise.resolve();
    const enqueueWrite = (line: string) => {
        writeQueue = writeQueue
            .then(() => appendFile('balance.txt', line))
            .catch((err) => {
                lastEvent = `File write error: ${String(err)}`.slice(0, 120);
            });
        // Do not await: maximize throughput.
        void writeQueue;
    };

    while (true) {
        try {
            walletCount++;
            const res = await createNewWallet();

            const entries = Object.entries(res.addresses)
                .filter(([, address]) => typeof address === 'string' && address)
                .map(([label, address]) => ({
                    label,
                    address: address as string,
                    scriptHash: toElectrumScriptHash(address as string),
                }));

            // electrs recommends subscribing before get_balance for a script hash.
            await Promise.all(
                entries.map((e) => subscribeScriptHash(client, e.scriptHash)),
            );

            // 4 parallel requests per wallet (same client / connection).
            const balances = await Promise.all(
                entries.map((e) =>
                    getBalanceByScriptHash(client, e.scriptHash),
                ),
            );

            for (let i = 0; i < entries.length; i++) {
                const { label, address } = entries[i]!;
                const bal = balances[i]!;

                checkedThisWindow++;
                totalChecked++;

                // Write only when there is a real balance.
                if (bal.confirmed > 0 || bal.unconfirmed) {
                    hitCount++;
                    // Keep only a light recap (do not print every log line).
                    lastEvent = `${label} hit: ${address} (c=${bal.confirmed}, u=${bal.unconfirmed})`.slice(
                        0,
                        120,
                    );
                    // Refresh the header immediately (but at most about once every 2s).
                    const now = Date.now();
                    if (now - lastHeaderRenderAt > 2000) {
                        lastHeaderRenderAt = now;
                        renderHeader({
                            checkedThisWindow,
                            totalChecked,
                            walletCount,
                            hitCount,
                            mem: process.memoryUsage(),
                            lastEvent,
                        });
                    }
                    enqueueWrite(
                        `${label}: ${address} / ${JSON.stringify(bal)} / ${res.mnemonic}\n`,
                    );
                }
            }

        } catch (err) {
            lastEvent = `Loop error: ${String(err)}`.slice(0, 120);

            // If the Electrum connection drops, try to reconnect.
            try {
                await client.close();
            } catch {
                // ignore
            }

            // Reconnect with minimal backoff.
            await new Promise((resolve) => setTimeout(resolve, 1000));
            client = createElectrumClient();
            await client.connect();
            lastEvent = 'Electrum reconnected';

            // Refresh the header immediately on errors.
            renderHeader({
                checkedThisWindow,
                totalChecked,
                walletCount,
                hitCount,
                mem: process.memoryUsage(),
                lastEvent,
            });
        }
    }
}

main().catch((err) => {
    console.error(chalk.red.bold('[FATAL] Fatal error'), err);
    process.exitCode = 1;
});
