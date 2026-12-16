import { describe, expect, test } from "bun:test";
import { Address, Credential, CredentialType, PubKeyHash, ValidatorHash, Value } from "@harmoniclabs/cardano-ledger-ts";
import { blake2b_224 } from "@harmoniclabs/crypto";
import { DataConstr, hashData } from "@harmoniclabs/plutus-data";
import { fromHex, toHex } from "@harmoniclabs/uint8array-utils";
import { evaluateTxRules, type TxRuleInput } from "./txRules";
import { ruleParams } from "./blockRulesPure";
import type { ResolvedUtxo } from "./resolvedUtxo";

/** Dingo parity (A5): Dijkstra highs - CIP-23 margin floor, Ptr collateral return, Plutus V4 ref overlap. */
const SCRIPT = "bb".repeat(28);
const TXH = "cd".repeat(32);
const VKEY = new Uint8Array(32).fill(0x55);
const SIGNER = toHex(blake2b_224(VKEY));
const POOL = "aa".repeat(28);
const OWNER = "ee".repeat(28);
const addrOf = (keyHex: string) => Address.mainnet(new Credential({ type: CredentialType.KeyHash, hash: new PubKeyHash(fromHex(keyHex)) })).toString();
const scriptAddr = Address.mainnet(new Credential({ type: CredentialType.Script, hash: new ValidatorHash(fromHex(SCRIPT)) })).toString();
const utxo = (ref: string, address: string, lovelace: bigint, extra: Partial<ResolvedUtxo> = {}): ResolvedUtxo => ({ ref, address, value: new Map([["lovelace", lovelace]]), referenceScriptHash: null, hasDatum: false, ...extra });
const input = (ref: string) => { const [id, idx] = ref.split(":"); return { utxoRef: { id, index: Number(idx) } }; };
const out = (address: string, lovelace: bigint) => ({ address: Address.fromString(address), value: Value.lovelaces(lovelace) });
const datum = new DataConstr(0, []);
const DATUM_HASH = toHex(hashData(datum));
const params = (raw: Record<string, unknown> = {}) => ruleParams({ raw: { protocol_major_ver: 12, pool_deposit: "500000000", ...raw } } as any, {}, 8, "mainnet");

const baseInput = (body: any, witnessSet: any, resolved: Map<string, ResolvedUtxo>, extra: Partial<TxRuleInput> = {}): TxRuleInput => ({
    era: 8, body, witnessSet, slot: 1000n, resolved,
    provenKeys: new Set([SIGNER, POOL, OWNER]), provenRoots: new Set(),
    isPoolRegistered: () => false, params: params(), txSizeBytes: 400, ...extra,
});

const poolCert = (margin: { num: bigint; den: bigint }) => ({
    certType: 3,
    poolParams: { operator: POOL, owners: [OWNER], margin, pledge: 0n, cost: 0n, vrfKeyHash: "11".repeat(32), rewardAccount: { toString: () => "e0" + "22".repeat(28) }, relays: [] },
});

describe("Dijkstra CIP-23 pool margin floor", () => {
    const keyIn = `${TXH}:1`;
    const resolved = () => new Map([[keyIn, utxo(keyIn, addrOf(SIGNER), 600_000_000n)]]);
    const body = (margin: { num: bigint; den: bigint }) => ({
        hash: { toString: () => TXH },
        inputs: [input(keyIn)],
        outputs: [out(addrOf(SIGNER), 99_800_000n)],
        fee: 200_000n,
        certs: [poolCert(margin)],
    });
    const run = (margin: { num: bigint; den: bigint }, minPoolMargin?: unknown, isValid = true) => evaluateTxRules(
        baseInput(body(margin), {}, resolved(), { params: params(minPoolMargin === undefined ? {} : { min_pool_margin: minPoolMargin }), isValid }),
    );

    test("pool registration below minPoolMargin fails (CIP-23)", () => {
        const r = run({ num: 0n, den: 1n }, "3/200");
        expect(r.failures.some((f) => f.startsWith("PoolMarginTooLow"))).toBe(true);
    });
    test("margin at or above the floor passes", () => {
        expect(run({ num: 3n, den: 200n }, "3/200").failures.some((f) => f.startsWith("PoolMarginTooLow"))).toBe(false);
        expect(run({ num: 1n, den: 10n }, "3/200").failures.some((f) => f.startsWith("PoolMarginTooLow"))).toBe(false);
    });
    test("no minPoolMargin parameter: no floor", () => {
        expect(run({ num: 0n, den: 1n }, undefined).failures.some((f) => f.startsWith("PoolMarginTooLow"))).toBe(false);
    });
    test("phase-2-invalid tx skips the cert margin floor (ENTITIES valid-only, as Dingo)", () => {
        expect(run({ num: 0n, den: 1n }, "3/200", false).failures.some((f) => f.startsWith("PoolMarginTooLow"))).toBe(false);
    });
});

describe("Dijkstra collateral return pointer address", () => {
    const keyIn = `${TXH}:1`;
    const resolved = () => new Map([[keyIn, utxo(keyIn, addrOf(SIGNER), 10_000_000n)]]);
    const ptrAddr = Address.fromBytes(new Uint8Array([0x41, ...fromHex(SIGNER), 0, 0, 0]));
    const run = (collateralReturn: any) => evaluateTxRules(baseInput({
        hash: { toString: () => TXH },
        inputs: [input(keyIn)],
        outputs: [out(addrOf(SIGNER), 9_800_000n)],
        fee: 200_000n,
        collateralReturn,
    }, {}, resolved()));

    test("a Ptr address in collateral return is rejected (PtrPresentInCollateralReturn)", () => {
        const r = run({ address: ptrAddr, value: Value.lovelaces(5_000_000n) });
        expect(r.failures.some((f) => f.startsWith("PtrPresentInCollateralReturn"))).toBe(true);
    });
    test("a key-hash collateral return is accepted", () => {
        const r = run({ address: Address.fromString(addrOf(SIGNER)), value: Value.lovelaces(5_000_000n) });
        expect(r.failures.some((f) => f.startsWith("PtrPresentInCollateralReturn"))).toBe(false);
    });
});

describe("Dijkstra Plutus V4 spend/reference overlap", () => {
    const scriptIn = `${TXH}:0`, collIn = `${TXH}:2`;
    const resolved = () => new Map([
        [scriptIn, utxo(scriptIn, scriptAddr, 10_000_000n, { datumHash: DATUM_HASH, hasDatum: true })],
        [collIn, utxo(collIn, addrOf(SIGNER), 5_000_000n)],
    ]);
    const run = (scriptKey: "plutusV4Scripts" | "plutusV3Scripts", overlap: boolean) => evaluateTxRules(baseInput({
        hash: { toString: () => TXH },
        inputs: [input(scriptIn)],
        ...(overlap ? { refInputs: [input(scriptIn)] } : { refInputs: [`${TXH}:9`] }),
        collateralInputs: [input(collIn)],
        outputs: [out(addrOf(SIGNER), 9_800_000n)],
        fee: 200_000n,
    }, {
        [scriptKey]: [{ hash: SCRIPT }],
        datums: [datum],
        redeemers: [{ tag: 0, index: 0, execUnits: { mem: 1000n, steps: 1000n } }],
    }, resolved()));

    test("spend+reference overlap with a Plutus V4 script fails (ScriptContextConstructionError)", () => {
        const r = run("plutusV4Scripts", true);
        expect(r.failures.some((f) => f.startsWith("ScriptContextConstructionError"))).toBe(true);
    });
    test("disjoint spend/reference inputs pass", () => {
        const r = run("plutusV4Scripts", false);
        expect(r.failures.some((f) => f.startsWith("ScriptContextConstructionError"))).toBe(false);
    });
    test("Plutus V3 script does not trigger the V4 overlap rule", () => {
        const r = run("plutusV3Scripts", true);
        expect(r.failures.some((f) => f.startsWith("ScriptContextConstructionError"))).toBe(false);
    });
});
