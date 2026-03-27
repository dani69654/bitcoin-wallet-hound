declare module 'electrum-client' {
    class ElectrumClient {
        constructor(port: number, host: string, protocol: 'tcp' | 'ssl');
        connect(): Promise<void>;
        close(): Promise<void>;
        blockchainScripthash_getBalance(scripthash: string): Promise<{ confirmed: number; unconfirmed: number }>;
        server_version(client_name: string, protocol_version: string): Promise<[string, string]>;
    }
    export = ElectrumClient;
}
