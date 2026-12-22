import { LOCAL_ALG_ID } from "./alg";
import type { ShelleyPqCryptoConfig } from "../types/ShelleyGenesisTypes";

/** Per-network post-quantum gate, parsed from Shelley genesis `pqCrypto`. */
export interface PQConfig {
    readonly enabled: boolean;
    /** 32-byte LaV-128-FS setup seed (`vrfParamsSeed`); null when classical. */
    readonly vrfSeed: Uint8Array | null;
    /** KES alg id (`0xF101` default sum6, `0xF102` hashed compact); null when classical. */
    readonly kesAlgId: number | null;
    /** Leios votes alg id (`0xF001` fn-dsa-512); null keeps BLS. */
    readonly leiosVotesAlgId: number | null;
    readonly opcertReuse: boolean;
}

export const CLASSICAL_PQ_CONFIG: PQConfig = {
    enabled: false,
    vrfSeed: null,
    kesAlgId: null,
    leiosVotesAlgId: null,
    opcertReuse: false,
} as const;

const KES_BY_NAME: Readonly<Record<string, number>> = {
    "sum6-fn-dsa-512": LOCAL_ALG_ID.SUM6KES_FN_DSA_512,
    "hashed-compact-sum6-fn-dsa-512": LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512,
};

const LEIOS_VOTES_BY_NAME: Readonly<Record<string, number>> = {
    "fn-dsa-512": LOCAL_ALG_ID.FN_DSA_512,
};

const SEED_HEX = /^[0-9a-fA-F]{64}$/;

/**
 * Parse Shelley genesis `pqCrypto` (docs/pq/PLAN.md §2.2).
 * Absent or `enabled:false` -> classical. Enabled requires a 32-byte hex seed;
 * unknown `kes` / `leiosVotes` names are errors (never silently classical).
 */
export function pqConfigFromGenesis(
    genesis: { pqCrypto?: ShelleyPqCryptoConfig } | null | undefined,
): PQConfig {
    const raw = genesis?.pqCrypto;
    if (raw === undefined || raw === null) return CLASSICAL_PQ_CONFIG;
    if (typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error("pqCrypto: expected an object");
    }
    const enabled = raw.enabled ?? false;
    if (typeof enabled !== "boolean") {
        throw new Error("pqCrypto.enabled: expected a boolean");
    }
    if (!enabled) return CLASSICAL_PQ_CONFIG;

    const seedHex = raw.vrfParamsSeed;
    if (typeof seedHex !== "string" || !SEED_HEX.test(seedHex)) {
        throw new Error(
            `pqCrypto.vrfParamsSeed: expected 64 hex chars (32 bytes), got ${typeof seedHex === "string" ? `${seedHex.length} chars` : typeof seedHex}`,
        );
    }
    const vrfSeed = Uint8Array.from(Buffer.from(seedHex, "hex"));
    const kesName = raw.kes ?? "sum6-fn-dsa-512";
    const kesAlgId = KES_BY_NAME[kesName];
    if (kesAlgId === undefined) {
        throw new Error(`pqCrypto.kes: unknown KES scheme ${JSON.stringify(kesName)}`);
    }
    const leiosName = raw.leiosVotes ?? "";
    const leiosVotesAlgId = leiosName === "" ? null : LEIOS_VOTES_BY_NAME[leiosName];
    if (leiosName !== "" && leiosVotesAlgId === undefined) {
        throw new Error(`pqCrypto.leiosVotes: unknown vote scheme ${JSON.stringify(leiosName)}`);
    }
    const opcertReuse = raw.opcertReuse ?? false;
    if (typeof opcertReuse !== "boolean") {
        throw new Error("pqCrypto.opcertReuse: expected a boolean");
    }
    return { enabled: true, vrfSeed, kesAlgId, leiosVotesAlgId: leiosVotesAlgId ?? null, opcertReuse };
}

/**
 * Process-wide active gate, set when a network's Shelley genesis is loaded
 * (`getShelleyGenesisConfig`). Classical until then, so tests and classical
 * networks are unaffected; the header parser reads it to choose the Dijkstra
 * classical vs PQ decoder.
 */
let activeGate: PQConfig = CLASSICAL_PQ_CONFIG;

export function setPqGate(cfg: PQConfig): void {
    activeGate = cfg;
}

export function pqGate(): PQConfig {
    return activeGate;
}
