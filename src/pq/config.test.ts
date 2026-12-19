import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { LOCAL_ALG_ID } from "./alg";
import { CLASSICAL_PQ_CONFIG, pqConfigFromGenesis } from "./config";

const SEED = "ab".repeat(32);

describe("pqCrypto genesis gate", () => {
    test("absent or disabled gate is classical", () => {
        expect(pqConfigFromGenesis({})).toEqual(CLASSICAL_PQ_CONFIG);
        expect(pqConfigFromGenesis({ pqCrypto: { enabled: false } })).toEqual(CLASSICAL_PQ_CONFIG);
        expect(pqConfigFromGenesis({ pqCrypto: { enabled: false, vrfParamsSeed: "not-valid" } })).toEqual(
            CLASSICAL_PQ_CONFIG,
        );
        expect(pqConfigFromGenesis(null).enabled).toBe(false);
    });

    test("enabled with defaults: sum6 KES, no Leios votes, opcert reuse off", () => {
        const cfg = pqConfigFromGenesis({ pqCrypto: { enabled: true, vrfParamsSeed: SEED } });
        expect(cfg.enabled).toBe(true);
        expect(cfg.kesAlgId).toBe(LOCAL_ALG_ID.SUM6KES_FN_DSA_512);
        expect(cfg.leiosVotesAlgId).toBeNull();
        expect(cfg.opcertReuse).toBe(false);
        expect(cfg.vrfSeed).toEqual(new Uint8Array(Buffer.from(SEED, "hex")));
        expect(cfg.vrfSeed?.length).toBe(32);
    });

    test("explicit KES, Leios votes and opcert reuse parse", () => {
        const cfg = pqConfigFromGenesis({
            pqCrypto: {
                enabled: true,
                vrfParamsSeed: SEED,
                kes: "hashed-compact-sum6-fn-dsa-512",
                leiosVotes: "fn-dsa-512",
                opcertReuse: true,
            },
        });
        expect(cfg.kesAlgId).toBe(LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512);
        expect(cfg.leiosVotesAlgId).toBe(LOCAL_ALG_ID.FN_DSA_512);
        expect(cfg.opcertReuse).toBe(true);

        const sum6 = pqConfigFromGenesis({ pqCrypto: { enabled: true, vrfParamsSeed: SEED, kes: "sum6-fn-dsa-512" } });
        expect(sum6.kesAlgId).toBe(LOCAL_ALG_ID.SUM6KES_FN_DSA_512);
        const emptyVotes = pqConfigFromGenesis({ pqCrypto: { enabled: true, vrfParamsSeed: SEED, leiosVotes: "" } });
        expect(emptyVotes.leiosVotesAlgId).toBeNull();
    });

    test("bad seeds are errors when enabled", () => {
        expect(() => pqConfigFromGenesis({ pqCrypto: { enabled: true } })).toThrow();
        expect(() => pqConfigFromGenesis({ pqCrypto: { enabled: true, vrfParamsSeed: "ab".repeat(31) } })).toThrow();
        expect(() => pqConfigFromGenesis({ pqCrypto: { enabled: true, vrfParamsSeed: "ab".repeat(33) } })).toThrow();
        expect(() => pqConfigFromGenesis({ pqCrypto: { enabled: true, vrfParamsSeed: "zz".repeat(32) } })).toThrow();
    });

    test("unknown kes / leiosVotes names are errors", () => {
        expect(() =>
            pqConfigFromGenesis({ pqCrypto: { enabled: true, vrfParamsSeed: SEED, kes: "ed25519" } }),
        ).toThrow();
        expect(() =>
            pqConfigFromGenesis({ pqCrypto: { enabled: true, vrfParamsSeed: SEED, leiosVotes: "bls" } }),
        ).toThrow();
        expect(() => pqConfigFromGenesis({ pqCrypto: "yes" as any })).toThrow();
    });

    test("classical genesis files carry no gate", () => {
        const raw = JSON.parse(
            readFileSync(new URL("../config/preview/shelley-genesis.json", import.meta.url), "utf8"),
        ) as Record<string, unknown>;
        expect("pqCrypto" in raw).toBe(false);
        expect(pqConfigFromGenesis(raw as any).enabled).toBe(false);

        // A gate added to the same genesis object parses enabled (JSON round-trip).
        const gated = JSON.parse(JSON.stringify({ ...raw, pqCrypto: { enabled: true, vrfParamsSeed: SEED } }));
        expect(pqConfigFromGenesis(gated).enabled).toBe(true);
    });
});
