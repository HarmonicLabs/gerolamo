/** First-run choices for the desktop app. Pure so the UI and tests share one source. */
export const FIRST_RUN_NETWORKS = [
    { id: "preprod", label: "Preprod", note: "Testnet. Recommended for a first node: no real ADA." },
    { id: "preview", label: "Preview", note: "Testnet, faster epochs. Useful for experiments." },
    { id: "mainnet", label: "Mainnet", note: "Real ADA. Only if you know what you are doing." },
] as const;

export type FirstRunNetwork = (typeof FIRST_RUN_NETWORKS)[number]["id"];

export const DEFAULT_FIRST_RUN_NETWORK: FirstRunNetwork = "preprod";
export const DEFAULT_FIRST_RUN_PORT = 3030;

export function defaultFirstRun(): { network: FirstRunNetwork; port: number } {
    return { network: DEFAULT_FIRST_RUN_NETWORK, port: DEFAULT_FIRST_RUN_PORT };
}

/** Accepts the ports the node can bind; rejects 0, negatives, fractions and >65535. */
export function isValidPort(port: number): boolean {
    return Number.isInteger(port) && port > 0 && port < 65536;
}

export function firstRunNetworkNote(network: FirstRunNetwork): string {
    return FIRST_RUN_NETWORKS.find((n) => n.id === network)?.note ?? "";
}
