import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { Cbor, CborArray, CborBytes, CborMap, CborSimple, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
import { Address, Credential, CredentialType, DijkstraTx, PubKeyHash, ValidatorHash, Value } from "@harmoniclabs/cardano-ledger-ts";
import { DataConstr, hashData } from "@harmoniclabs/plutus-data";
import { fromHex, toHex } from "@harmoniclabs/uint8array-utils";
import { evaluateShelleyBlockWithInputs, ruleParams, type BlockRuleInputs } from "./blockRulesPure";
import { evaluateTxRules } from "./txRules";
import type { ResolvedUtxo } from "./resolvedUtxo";
import { setExperimentalHardForks } from "../hfc/experimental";
beforeAll(() => setExperimentalHardForks(true));
afterAll(() => setExperimentalHardForks(false));

/** Dingo parity (A7): Dijkstra always-run rules for invalid txs, sub-tx spending datums and child metadata. */
const SCRIPT = "bb".repeat(28), TXH = "cd".repeat(32), SUBH = "ef".repeat(32);
const VKEY = new Uint8Array(32).fill(0x55);
const SIGNER = toHex(blake2b_224(VKEY));
const addrOf = (keyHex: string) => Address.mainnet(new Credential({ type: CredentialType.KeyHash, hash: new PubKeyHash(fromHex(keyHex)) })).toString();
const scriptAddr = Address.mainnet(new Credential({ type: CredentialType.Script, hash: new ValidatorHash(fromHex(SCRIPT)) })).toString();
const utxo = (ref: string, address: string, lovelace: bigint, extra: Partial<ResolvedUtxo> = {}): ResolvedUtxo => ({ ref, address, value: new Map([["lovelace", lovelace]]), referenceScriptHash: null, hasDatum: false, ...extra });
const input = (ref: string) => { const [id, idx] = ref.split(":"); return { utxoRef: { id, index: Number(idx) } }; };
const out = (address: string, lovelace: bigint) => ({ address: Address.fromString(address), value: Value.lovelaces(lovelace) });
const h = (x: string) => ({ toString: () => x });
const datum = new DataConstr(0, []);
const DATUM_HASH = toHex(hashData(datum));
const header = { body: { slot: 1000, protocolVersion: { major: 12 }, leiosCertified: false } };
const blockOf = (body: any, witnessSet: any, valid: boolean): any => ({
    era: 8,
    block: { header, transactionBodies: [body], transactionWitnessSets: [witnessSet], auxiliaryDataSet: {}, invalidTransactions: valid ? [] : [0], transactions: [body], leiosCertificate: null, perasCertificate: null },
});
const ctx = (preVerified: boolean[] | null = [true]): any => ({
    config: { network: "mainnet" }, pool: null, params: { raw: { protocol_major_ver: 12 } }, genesis: { protocolParams: {} }, slot: 1000n, preVerified, phase: "rules" as const,
});
const ruleInputs = (resolved: Map<string, ResolvedUtxo>): BlockRuleInputs => ({ resolved, pools: new Set(), rewardBalances: new Map(), exactness: { exact: true, why: "" } });

// ---------------------------------------------------------------- invalid tx always-run rules

const scriptIn = `${TXH}:0`, keyIn = `${TXH}:1`, collIn = `${TXH}:2`, childIn = `${TXH}:3`;
const scopingResolved = (): Map<string, ResolvedUtxo> => new Map([
    [scriptIn, utxo(scriptIn, scriptAddr, 10_000_000n, { datumHash: DATUM_HASH, hasDatum: true })],
    [keyIn, utxo(keyIn, addrOf(SIGNER), 5_000_000n)],
    [collIn, utxo(collIn, addrOf(SIGNER), 5_000_000n)],
]);
const scopingBody = (extra: any = {}) => ({
    hash: h(TXH),
    inputs: [input(scriptIn), input(keyIn)],
    collateralInputs: [input(collIn)],
    outputs: [out(addrOf(SIGNER), 14_800_000n)],
    fee: 200_000n,
    scriptDataHash: "00".repeat(32),
    ...extra,
});
const scopingWitness = (extra: any = {}) => ({
    vkeyWitnesses: [{ vkey: VKEY, signature: new Uint8Array(64) }],
    plutusV2Scripts: [{ hash: SCRIPT }],
    datums: [datum],
    redeemers: [{ tag: 0, index: 0, execUnits: { mem: 1000n, steps: 1000n } }],
    ...extra,
});

describe("TestValidateTxDijkstraInvalidTransactionStillFailsAlwaysRunRules", () => {
    const run = (body: any, witnessSet: any, preVerified: boolean[] = [true]) =>
        evaluateShelleyBlockWithInputs(blockOf(body, witnessSet, false) as any, ctx(preVerified) as any, ruleInputs(scopingResolved()));

    test("the untouched invalid transaction passes", async () => {
        expect((await run(scopingBody(), scopingWitness())).failures).toEqual([]);
    });
    test("missing collateral", async () => {
        const r = await run(scopingBody({ collateralInputs: [] }), scopingWitness());
        expect(r.failures.some((f) => f.toLowerCase().includes("collateral"))).toBe(true);
    });
    test("missing redeemer", async () => {
        const r = await run(scopingBody(), scopingWitness({ redeemers: [] }));
        expect(r.failures.some((f) => f.toLowerCase().includes("redeemer"))).toBe(true);
    });
    test("missing vkey witness", async () => {
        const r = await run(scopingBody(), scopingWitness({ vkeyWitnesses: [] }), []);
        expect(r.failures.some((f) => f.toLowerCase().includes("witness"))).toBe(true);
    });
    test("fee below the minimum still fails", () => {
        const params = ruleParams(ctx().params, ctx().genesis, 8, "mainnet");
        const r = evaluateTxRules({
            era: 8,
            body: scopingBody({ fee: 1n, outputs: [out(addrOf(SIGNER), 14_999_999n)] }),
            witnessSet: scopingWitness(),
            slot: 1000n,
            resolved: scopingResolved(),
            provenKeys: new Set([SIGNER]),
            provenRoots: new Set(),
            isPoolRegistered: () => false,
            params,
            txSizeBytes: 402,
            isValid: false,
        });
        expect(r.failures.some((f) => f.startsWith("fee 1 below minimum"))).toBe(true);
    });
});

// ---------------------------------------------------------------- sub-transaction spending datums

const datumResolved = (): Map<string, ResolvedUtxo> => {
    const m = scopingResolved();
    m.set(childIn, utxo(childIn, scriptAddr, 7_000_000n, { datumHash: DATUM_HASH, hasDatum: true }));
    return m;
};
const datumBody = (childDatums: boolean) => ({
    ...scopingBody(),
    outputs: [out(addrOf(SIGNER), 21_800_000n)],
    subTransactions: [{ body: { hash: h(SUBH), inputs: [input(childIn)], outputs: [] }, witnessSet: { plutusV1Scripts: [{ hash: SCRIPT }], datums: childDatums ? [datum] : [] } }],
});

describe("TestValidateTxDijkstraRequiresSubtransactionSpendingDatums", () => {
    for (const witnessDatum of [false, true]) {
        for (const valid of [true, false]) {
            const name = `${witnessDatum ? "child datum present" : "missing child datum"} isValid=${valid}`;
            test(name, async () => {
                const r = await evaluateShelleyBlockWithInputs(
                    blockOf(datumBody(witnessDatum), scopingWitness(), valid) as any,
                    ctx() as any,
                    ruleInputs(datumResolved()),
                );
                if (witnessDatum) {
                    expect(r.failures).toEqual([]);
                    return;
                }
                expect(r.failures).toHaveLength(1);
                expect(r.failures[0]).toBe(`tx[0].sub[0]: input ${childIn} needs datum ${DATUM_HASH.slice(0, 12)}… in the sub-transaction's witness set`);
            });
        }
    }
});

// ---------------------------------------------------------------- child metadata binding

function dijkstraMetadataBatch(childHash: Uint8Array | null, childAux: Uint8Array | null, topAux: Uint8Array | null): DijkstraTx {
    const childBodyEntries: Array<{ k: CborUInt; v: any }> = [
        { k: new CborUInt(0), v: new CborArray([]) },
        { k: new CborUInt(1), v: new CborArray([]) },
    ];
    if (childHash) childBodyEntries.push({ k: new CborUInt(7), v: new CborBytes(childHash) });
    const child = new CborArray([new CborMap(childBodyEntries), new CborMap([]), childAux ? Cbor.parse(childAux) : new CborSimple(null)]);
    const topBodyEntries: Array<{ k: CborUInt; v: any }> = [
        { k: new CborUInt(0), v: new CborArray([]) },
        { k: new CborUInt(1), v: new CborArray([]) },
        { k: new CborUInt(2), v: new CborUInt(0) },
        { k: new CborUInt(23), v: new CborTag(258, new CborArray([child])) },
    ];
    let topAuxElem: any = new CborSimple(null);
    if (topAux) {
        topBodyEntries.push({ k: new CborUInt(7), v: new CborBytes(blake2b_256(topAux)) });
        topAuxElem = Cbor.parse(topAux);
    }
    const txCbor = Cbor.encode(new CborArray([new CborMap(topBodyEntries), new CborMap([]), new CborSimple(true), topAuxElem]));
    return DijkstraTx.fromCbor(txCbor);
}

const metadataRuleFailure = (failures: string[]): boolean => failures.some((f) =>
    /^tx\[0\]: (MissingTxMetadata|MissingTxBodyMetadataHash|ConflictingMetadataHash|InvalidMetadata)/.test(f) ||
    /^tx\[0\]\.sub\[0\]: (aux data hash .* without child metadata|child metadata does not match its aux data hash|child metadata without an aux data hash|InvalidMetadata)/.test(f));

function metadataBlock(tx: DijkstraTx, valid: boolean): any {
    return {
        era: 8,
        block: { header, transactionBodies: [tx.body], transactionWitnessSets: [tx.witnesses], auxiliaryDataSet: tx.auxiliaryData ? { 0: tx.auxiliaryData } : {}, invalidTransactions: valid ? [] : [0], transactions: [tx], leiosCertificate: null, perasCertificate: null },
    };
}

describe("TestValidateTxDijkstraChecksChildMetadataAgainstChildBody", () => {
    const childAux = new Uint8Array([0xa1, 0x00, 0x01]);
    const childHash = blake2b_256(childAux);
    const topAux = new Uint8Array([0xa1, 0x00, 0x02]);
    const wrongHash = new Uint8Array(32).fill(0xff);
    const longAux = new Uint8Array([0xa1, 0x00, 0x78, 0x41, ...Array(65).fill(0x78)]);
    const longHash = blake2b_256(longAux);

    const cases: Array<{ name: string; childHash: Uint8Array | null; childAux: Uint8Array | null; topAux: Uint8Array | null; reject: boolean }> = [
        { name: "valid distinct child and top-level metadata", childHash, childAux, topAux, reject: false },
        { name: "valid child metadata without top-level metadata", childHash, childAux, topAux: null, reject: false },
        { name: "child metadata without a hash", childHash: null, childAux, topAux: null, reject: true },
        { name: "child hash without metadata", childHash, childAux: null, topAux: null, reject: true },
        { name: "child hash mismatching its metadata", childHash: wrongHash, childAux, topAux: null, reject: true },
        { name: "top-level metadata does not satisfy child hash", childHash, childAux: null, topAux: childAux, reject: true },
    ];
    for (const tc of cases) {
        for (const valid of [true, false]) {
            const name = valid ? tc.name : `${tc.name} in a phase-2-invalid batch`;
            test(name, async () => {
                const tx = dijkstraMetadataBatch(tc.childHash, tc.childAux, tc.topAux);
                const r = await evaluateShelleyBlockWithInputs(metadataBlock(tx, valid), ctx([]) as any, ruleInputs(new Map()));
                expect(metadataRuleFailure(r.failures)).toBe(tc.reject);
            });
        }
    }
    for (const valid of [true, false]) {
        const name = valid ? "malformed child metadata" : "malformed child metadata in a phase-2-invalid batch";
        test(name, async () => {
            const body: any = {
                hash: h(TXH), inputs: [], outputs: [], fee: 0n,
                subTransactions: [{ body: { hash: h(SUBH), inputs: [], outputs: [], auxDataHash: toHex(longHash) }, witnessSet: {}, auxiliaryData: { toCborBytes: () => longAux } }],
            };
            const r = await evaluateShelleyBlockWithInputs(blockOf(body, {}, valid) as any, ctx([]) as any, ruleInputs(new Map()));
            expect(metadataRuleFailure(r.failures)).toBe(true);
        });
    }
});
