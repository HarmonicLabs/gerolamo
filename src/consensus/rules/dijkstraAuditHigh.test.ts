import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { readFileSync } from "node:fs";
import { MultiEraBlock } from "@harmoniclabs/cardano-ledger-ts";
import { Address, Credential, CredentialType, PubKeyHash, ValidatorHash, Value } from "@harmoniclabs/cardano-ledger-ts";
import { blake2b_224 } from "@harmoniclabs/crypto";
import { DataConstr, hashData } from "@harmoniclabs/plutus-data";
import { fromHex, toHex } from "@harmoniclabs/uint8array-utils";
import { evaluateTxRules, type TxRuleInput } from "./txRules";
import { ruleParams } from "./blockRulesPure";
import { checkDijkstraTx } from "./dijkstraRules";
import type { ResolvedUtxo } from "./resolvedUtxo";
import { setExperimentalHardForks } from "../hfc/experimental";
beforeAll(() => setExperimentalHardForks(true));
afterAll(() => setExperimentalHardForks(false));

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

    test("pool registration below minPoolMargin is accepted at PV12 (clamped in rewards, not CERTS)", () => {
        // cardano-ledger #6197: Dijkstra accepts below-floor registrations/updates; the reward
        // calculation uses max(declared margin, minPoolMargin) (rewards.test.ts).
        const r = run({ num: 0n, den: 1n }, "3/200");
        expect(r.failures.some((f) => f.startsWith("PoolMarginTooLow"))).toBe(false);
    });
    test("Musashi block 194900: pool registration margin 0/1 passes with minPoolMargin 3/200", () => {
        const hex = readFileSync(new URL("../__fixtures__/dijkstra/musashi-block-194900.hex", import.meta.url), "utf8").trim();
        const m: any = MultiEraBlock.fromCbor(new Uint8Array(Buffer.from(hex, "hex")));
        const body = m.block.transactionBodies[0];
        const cert = (body.certs as any[]).find((c) => Number(c?.certType) === 3);
        expect(cert.poolParams.operator.toString()).toBe("56502e90973b3d4eee168452592b0f85bd3bfb1a9156c257353f7ef0");
        expect(`${cert.poolParams.margin.num}/${cert.poolParams.margin.den}`).toBe("0/1");
        const r = evaluateTxRules(baseInput(body, m.block.transactionWitnessSets?.[0] ?? {}, resolved(), {
            params: params({ min_pool_margin: "3/200" }),
            slot: 194900n,
        }));
        expect(r.failures.some((f) => f.startsWith("PoolMarginTooLow"))).toBe(false);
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

describe("Dijkstra deposit registration ordering across the batch", () => {
    const KEY_C = "cc".repeat(28);
    const regCert = { certType: 7, stakeCredential: { type: 0, hash: KEY_C } };
    const rewardMap = (amount: bigint) => ({ map: [{ rewardAccount: { type: "stakeKey", network: "mainnet", credentials: { toString: () => KEY_C } }, amount }] });
    const check = (body: any) => {
        const sink = { failures: [] as string[], reports: [] as string[] };
        checkDijkstraTx(sink, {
            body, network: "mainnet", stakeRegistered: () => false,
            providedScripts: new Map(), legacyMode: false, strict: true,
        });
        return sink.failures;
    };

    test("a later child deposit sees an earlier child's registration", () => {
        const body = { subTransactions: [
            { body: { certs: [regCert] } },
            { body: { directDeposits: rewardMap(5n) } },
        ] };
        expect(check(body).some((f) => f.startsWith("DirectDepositAccountsMissing"))).toBe(false);
    });
    test("a child deposit does not see a later top-level registration", () => {
        const body = { certs: [regCert], subTransactions: [{ body: { directDeposits: rewardMap(5n) } }] };
        expect(check(body).some((f) => f.startsWith("DirectDepositAccountsMissing"))).toBe(true);
    });
    test("a top-level deposit sees an earlier child registration", () => {
        const body = { subTransactions: [{ body: { certs: [regCert] } }], directDeposits: rewardMap(5n) };
        expect(check(body).some((f) => f.startsWith("DirectDepositAccountsMissing"))).toBe(false);
    });
});

describe("Dijkstra account-balance interval threading across the batch", () => {
    const KEY_B = "bb".repeat(28);
    const ra = fromHex("e1" + KEY_B);
    const at = (lo: bigint | null, hi: bigint | null) => ({ rewardAccount: ra, interval: { contains: (b: bigint) => (lo == null || b >= lo) && (hi == null || b < hi), toJson: () => ({ lo, hi }) } });
    const rewardMap = (keyHex: string, amount: bigint) => ({ map: [{ rewardAccount: { type: "stakeKey", network: "mainnet", credentials: { toString: () => keyHex } }, amount }] });
    const check = (body: any, opts: { rewardBalances?: Map<string, bigint>; stakeRegistered?: (k: string) => boolean } = {}) => {
        const sink = { failures: [] as string[], reports: [] as string[] };
        checkDijkstraTx(sink, {
            body, network: "mainnet", rewardBalances: opts.rewardBalances ?? new Map([[KEY_B, 5n]]),
            stakeRegistered: opts.stakeRegistered ?? (() => true),
            providedScripts: new Map(), legacyMode: false, strict: true,
        });
        return sink.failures;
    };

    test("a later child interval sees an earlier child deposit", () => {
        const body = { subTransactions: [
            { body: { directDeposits: rewardMap(KEY_B, 20n) } },
            { body: { accountBalanceIntervals: [at(25n, null)] } },
        ] };
        expect(check(body).some((f) => f.startsWith("BalancesOutsideAccountBalanceIntervals"))).toBe(false);
    });
    test("a child interval does not see its own deposit", () => {
        const body = { subTransactions: [{ body: { directDeposits: rewardMap(KEY_B, 20n), accountBalanceIntervals: [at(25n, null)] } }] };
        expect(check(body).some((f) => f.startsWith("BalancesOutsideAccountBalanceIntervals"))).toBe(true);
    });
    test("top-level ordinary intervals see child deposits, starting intervals do not", () => {
        const child = { body: { directDeposits: rewardMap(KEY_B, 20n) } };
        expect(check({ subTransactions: [child], accountBalanceIntervals: [at(25n, null)], startingAccountBalanceIntervals: [at(5n, null)] })).toEqual([]);
        expect(check({ subTransactions: [child], startingAccountBalanceIntervals: [at(25n, null)] }).some((f) => f.startsWith("BalancesOutsideStartingAccountBalanceIntervals"))).toBe(true);
    });
    test("a later child interval sees an earlier withdrawal", () => {
        const body = { subTransactions: [
            { body: { withdrawals: rewardMap(KEY_B, 5n) } },
            { body: { accountBalanceIntervals: [at(0n, null)] } },
        ] };
        expect(check(body).some((f) => f.startsWith("BalancesOutsideAccountBalanceIntervals"))).toBe(false);
    });
    test("a later child interval sees an earlier registration and deposit", () => {
        const KEY_C = "cc".repeat(28);
        const raC = fromHex("e1" + KEY_C);
        const body = { subTransactions: [
            { body: { certs: [{ certType: 7, stakeCredential: { type: 0, hash: KEY_C } }], directDeposits: rewardMap(KEY_C, 9n) } },
            { body: { accountBalanceIntervals: [{ rewardAccount: raC, interval: { contains: (b: bigint) => b === 9n, toJson: () => ({ lo: 9n, hi: 9n }) } }] } },
        ] };
        const failures = check(body, { rewardBalances: new Map([[KEY_C, 0n]]), stakeRegistered: () => false });
        expect(failures).toEqual([]);
    });
});
