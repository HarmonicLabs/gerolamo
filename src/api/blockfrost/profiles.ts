/**
 * Blockfrost index profiles. One API, four index depths:
 *   tiny    — Kupo mode: pruned chain window, UTxO/address only, no tx history
 *   light   — full chain, recent-window utilities, no reward history
 *   medium  — full chain + full tx/block history + reward history (default)
 *   archive — db-sync-class depth, no pruning
 *
 * Phase 1 gates a curated set of history-dependent paths and publishes the capability document.
 * Storage writers/retention are wired per profile in the following slices (docs/PLAN_BLOCKFROST_PROFILES.md).
 */
export const INDEX_PROFILES = ["tiny", "light", "medium", "archive"] as const;
export type IndexProfile = (typeof INDEX_PROFILES)[number];
export const DEFAULT_INDEX_PROFILE: IndexProfile = "medium";

export interface ProfileFeatures {
    /** Full chain block store kept (false = tiny prunes to a window). */
    fullChain: boolean;
    /** tx-by-hash on demand from the block store (no extra index). */
    txByHash: boolean;
    /** indexed history: address transactions, asset history, metadata lookup. */
    indexedHistory: boolean;
    /** per-account reward history and reward-related aggregates. */
    rewardHistory: boolean;
    /** historical governance endpoints (current state is always served). */
    governanceHistory: boolean;
}

export function featuresFor(profile: IndexProfile): ProfileFeatures {
    switch (profile) {
        case "tiny":
            return { fullChain: false, txByHash: false, indexedHistory: false, rewardHistory: false, governanceHistory: false };
        case "light":
            return { fullChain: true, txByHash: true, indexedHistory: false, rewardHistory: false, governanceHistory: true };
        case "medium":
        case "archive":
            return { fullChain: true, txByHash: true, indexedHistory: true, rewardHistory: true, governanceHistory: true };
    }
}

const HISTORY_RULES: Array<{ re: RegExp; feature: Exclude<keyof ProfileFeatures, "fullChain"> }> = [
    { re: /^\/governance(\/|$)/, feature: "governanceHistory" },
    { re: /^\/txs(\/|$)/, feature: "txByHash" },
    { re: /^\/addresses\/[^/]+\/transactions(\/|$)/, feature: "indexedHistory" },
    { re: /^\/addresses\/credential\/[^/]+\/(utxos|transactions)(\/|$)/, feature: "indexedHistory" },
    { re: /^\/assets\/[^/]+\/(history|transactions)(\/|$)/, feature: "indexedHistory" },
    { re: /^\/accounts\/[^/]+\/(history|rewards)(\/|$)/, feature: "rewardHistory" },
    { re: /^\/metadata(\/|$)/, feature: "indexedHistory" },
];

/** Reason this path is not served by the profile, or null when it is served. */
export function maskedReason(path: string, profile: IndexProfile): string | null {
    const features = featuresFor(profile);
    for (const rule of HISTORY_RULES) {
        if (!rule.re.test(path)) continue;
        if (features[rule.feature]) continue;
        return `Endpoint requires ${rule.feature}, which indexProfile "${profile}" does not keep. ` +
            `Use indexProfile "medium" or "archive" for this endpoint.`;
    }
    return null;
}

export function isIndexProfile(value: unknown): value is IndexProfile {
    return typeof value === "string" && (INDEX_PROFILES as readonly string[]).includes(value);
}

export function capabilityDocument(profile: IndexProfile, paths: string[], baseUrl: string): Record<string, unknown> {
    const features = featuresFor(profile);
    const served = paths.filter((p) => maskedReason(p, profile) === null);
    const masked = paths.filter((p) => maskedReason(p, profile) !== null);
    return {
        url: baseUrl,
        version: "0.1.92",
        profile,
        profiles: INDEX_PROFILES,
        features,
        endpoints: { served: served.length, masked: masked.length, masked_paths: masked },
    };
}
