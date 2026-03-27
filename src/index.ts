import {
    createElectrumClient,
    createNewWallet,
    getBalanceByScriptHash,
    subscribeScriptHash,
    toElectrumScriptHash,
} from './utils/bitcoin.utils.js';
import { appendFile } from 'fs/promises';

async function main() {
    let client = createElectrumClient();
    await client.connect();

    // Indirizzi controllati nell'ultimo minuto.
    let checkedThisMinute = 0;
    let totalChecked = 0;
    let walletCount = 0;

    setInterval(() => {
        const mem = process.memoryUsage();
        const rssMb = (mem.rss / (1024 * 1024)).toFixed(1);
        const heapUsedMb = (mem.heapUsed / (1024 * 1024)).toFixed(1);
        const heapTotalMb = (mem.heapTotal / (1024 * 1024)).toFixed(1);

        console.log(
            `Addresses/min: ${checkedThisMinute} | RAM RSS: ${rssMb} MB | Heap: ${heapUsedMb}/${heapTotalMb} MB`,
        );
        checkedThisMinute = 0;
    }, 60_000);

    // Coda scritture su file non bloccante (evita `appendFileSync`).
    let writeQueue = Promise.resolve();
    const enqueueWrite = (line: string) => {
        writeQueue = writeQueue
            .then(() => appendFile('balance.txt', line))
            .catch((err) => console.error('File write error', err));
        // Non `await`-are: vogliamo massimizzare throughput.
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

            // electrs consiglia subscribe prima di get_balance su uno scripthash.
            await Promise.all(
                entries.map((e) => subscribeScriptHash(client, e.scriptHash)),
            );

            // 4 richieste per wallet in parallelo (stesso client/connessione).
            const balances = await Promise.all(
                entries.map((e) =>
                    getBalanceByScriptHash(client, e.scriptHash),
                ),
            );

            for (let i = 0; i < entries.length; i++) {
                const { label, address } = entries[i]!;
                const bal = balances[i]!;

                checkedThisMinute++;
                totalChecked++;

                // Scrivi solo quando c'e' un saldo reale.
                if (bal.confirmed > 0 || bal.unconfirmed > 0) {
                    enqueueWrite(
                        `${label}: ${address} / ${JSON.stringify(bal)} / ${res.mnemonic}\n`,
                    );
                }
            }

            // Evita di fare log eccessivi: la metrica `Addresses/min` basta.
            if (walletCount % 10 === 0) {
                // Mantiene un minimo di feedback senza rallentare troppo.
                console.log(`Wallets processed: ${walletCount} (totalChecked=${totalChecked})`);
            }
        } catch (err) {
            console.error('Loop error', err);

            // Se la connessione electrum cade, prova a riconnettere.
            try {
                await client.close();
            } catch {
                // ignore
            }

            // Riconnessione con backoff minimo.
            await new Promise((resolve) => setTimeout(resolve, 1000));
            client = createElectrumClient();
            await client.connect();
        }
    }
}

main().catch((err) => {
    console.error('Fatal error', err);
    process.exitCode = 1;
});
