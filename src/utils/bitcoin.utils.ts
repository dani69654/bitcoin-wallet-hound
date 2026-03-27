import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const ElectrumClient = require('electrum-client');
import * as bitcoin from 'bitcoinjs-lib';
import crypto from 'crypto';
import bip39 from 'bip39';
import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';

const bip32 = BIP32Factory(ecc);
bitcoin.initEccLib(ecc);

export const createNewWallet = async () => {
    const mnemonic = bip39.generateMnemonic();

    const seed = await bip39.mnemonicToSeed(mnemonic);
    const root = bip32.fromSeed(seed);

    const path = "m/84'/0'/0'/0/0";
    const child = root.derivePath(path);

    const pubkey = child.publicKey;

    // Legacy (P2PKH)
    const legacy = bitcoin.payments.p2pkh({
        pubkey,
    });

    // Nested SegWit (P2SH-P2WPKH)
    const nestedSegwit = bitcoin.payments.p2sh({
        redeem: bitcoin.payments.p2wpkh({ pubkey }),
    });

    // Native SegWit (bech32)
    const nativeSegwit = bitcoin.payments.p2wpkh({
        pubkey,
    });

    // Taproot (bech32m)
    const taproot = bitcoin.payments.p2tr({
        internalPubkey: pubkey.slice(1, 33),
    });

    return {
        mnemonic,
        addresses: {
            legacy: legacy.address,
            nestedSegwit: nestedSegwit.address,
            nativeSegwit:  nativeSegwit.address,
            taproot: taproot.address,
        },
    };
};

export const toElectrumScriptHash = (address: string) => {
    const script = bitcoin.address.toOutputScript(address);
    const hash = crypto.createHash('sha256').update(script).digest();
    return Buffer.from(hash.reverse()).toString('hex');
};

export const createElectrumClient = () => {
    return new ElectrumClient(50001, '127.0.0.1', 'tcp');
};

export const getBalanceByScriptHash = async (client: any, scriptHash: string) => {
    // Returns: { confirmed, unconfirmed }
    return client.blockchainScripthash_getBalance(scriptHash);
};

export const subscribeScriptHash = async (client: any, scriptHash: string) => {
    return client.blockchainScripthash_subscribe(scriptHash);
};

// Backwards-compatible helper (slower: crea una connessione per ogni indirizzo).
export const getBalance = async (address: string) => {
    const client = createElectrumClient();
    await client.connect();
    try {
        const scriptHash = toElectrumScriptHash(address);
        return await getBalanceByScriptHash(client, scriptHash);
    } finally {
        await client.close();
    }
};
