import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MultiEraBlock, ShelleyTx } from "@harmoniclabs/cardano-ledger-ts";
import { unitsOf } from "./value";
import { Cbor, CborArray, CborBytes, CborMap, CborTag, CborText, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { toHex } from "@harmoniclabs/uint8array-utils";
import {
    BlockRefScriptSize, blockSizesOf, bootstrapAddressAttrsSize, certDepositsAndRefunds, checkAuxiliaryData, checkBadCollateralAndRefInputs, checkBlockSizes, checkClassicProtocolParameterUpdates,
    checkDisjointRefInputs, checkHeaderProtVer, checkMirCertificates, checkOutputsTooBig, checkScriptWitnesses, checkSupplementalDatums, checkTreasuryValue, checkTxRefScriptsSize, checkValidityInterval,
    checkWithdrawalAccounts, checkWithdrawalsDelegated, decodeLegacyPpupUpdate, invalidMetadatum, minFeeTx, newSink, rationalOf, refScriptOriginalSize, rewardAccountKey, scriptExecutionFee,
    serializedValueSize, tierRefScriptFeeExact, txRefScriptsSize,
} from "./ledgerChecks";

const TX = "ab".repeat(32);
const inp = (i: number, id = TX) => ({ utxoRef: { id, index: i } });
const KEY = "11".repeat(28), SCRIPT = "22".repeat(28);
/** `[2, h'<n bytes>']` wrapper as the UTxO stores a PlutusV2 reference script. */
const plutusWrapper = (n: number) => Buffer.from(Cbor.encode(new CborArray([new CborUInt(2), new CborBytes(new Uint8Array(n))]))).toString("hex");

describe("exact rationals and fees (bug 175)", () => {
    test("float prices read back as the chain's decimals", () => {
        expect(rationalOf(0.0577)).toEqual({ num: 577n, den: 10000n });
        expect(rationalOf(0.0000721)).toEqual({ num: 721n, den: 10000000n });
        expect(rationalOf(7.21e-7)).toEqual({ num: 721n, den: 1000000000n });
        expect(rationalOf("1/3")).toEqual({ num: 1n, den: 3n });
        expect(rationalOf({ numerator: 4, denominator: 8 })).toEqual({ num: 1n, den: 2n });
        expect(rationalOf(15)).toEqual({ num: 15n, den: 1n });
        expect(rationalOf(null)).toBeNull();
    });
    test("script fee is ⌈·⌉ of the exact sum: float arithmetic overshot by one at integer boundaries", () => {
        const pm = rationalOf(0.0577)!, ps = rationalOf(0.0000721)!;
        // 10 000·0.0577 + 430 000 000·0.0000721 = 577 + 31 003 exactly; Math.ceil of the doubles gave 31 581
        expect(Math.ceil(10000 * 0.0577 + 430000000 * 0.0000721)).toBe(31581);
        expect(scriptExecutionFee(10000n, 430000000n, pm, ps)).toBe(31580n);
        expect(scriptExecutionFee(1n, 0n, pm, ps)).toBe(1n);
        expect(scriptExecutionFee(0n, 0n, pm, ps)).toBe(0n);
    });
    test("tiered reference-script fee, exact and floored once", () => {
        const base = { num: 15n, den: 1n };
        expect(tierRefScriptFeeExact(0, base)).toBe(0n);
        expect(tierRefScriptFeeExact(25600, base)).toBe(384_000n);
        expect(tierRefScriptFeeExact(25601, base)).toBe(384_018n);
        expect(tierRefScriptFeeExact(81920, base)).toBe(1_530_470n);
        // 200 KiB = 8 full tiers: 384 000 · Σ₀⁷ 1.2^k = 6 335 648.5632 → floor
        expect(tierRefScriptFeeExact(204800, base)).toBe(6_335_648n);
        expect(tierRefScriptFeeExact(204800, { num: 30n, den: 2n })).toBe(6_335_648n);
    });
    test("minFeeTx adds the ref-script fee only in Conway", () => {
        const p = { minFeeA: 44n, minFeeB: 155381n, priceMem: rationalOf(0.0577), priceStep: rationalOf(0.0000721), refScriptCostPerByte: rationalOf(15) };
        const conway = minFeeTx(p, 7, 1000, { mem: 10000n, steps: 430000000n }, 1000);
        expect(conway).toEqual({ total: 44n * 1000n + 155381n + 31580n + 15000n, sizeFee: 199381n, scriptFee: 31580n, refScriptFee: 15000n });
        expect(minFeeTx(p, 6, 1000, { mem: 0n, steps: 0n }, 1000).total).toBe(199381n);
    });
});

describe("reference-script sizes (bugs 170, 171, 172)", () => {
    test("originalBytesSize counts the script bytes, never the [lang, bytes] wrapper", () => {
        expect(refScriptOriginalSize(plutusWrapper(10))).toBe(10);
        expect(refScriptOriginalSize(plutusWrapper(300))).toBe(300);
        expect(refScriptOriginalSize(plutusWrapper(70000))).toBe(70000);
        // native: `[0, script]`, the script's own CBOR
        const native = Buffer.from(Cbor.encode(new CborArray([new CborUInt(0), new CborArray([new CborUInt(0), new CborBytes(new Uint8Array(28))])])));
        expect(refScriptOriginalSize(native)).toBe(native.length - 2);
        expect(refScriptOriginalSize(null)).toBe(0);
    });
    test("an input listed as spent and referenced counts once; two inputs with one script count twice", () => {
        const u = new Map([[`${TX}:0`, { referenceScriptCbor: plutusWrapper(100) }], [`${TX}:1`, { referenceScriptCbor: plutusWrapper(100) }]]);
        expect(txRefScriptsSize({ inputs: [inp(0)], refInputs: [inp(0)] }, (r) => u.get(r))).toBe(100);
        expect(txRefScriptsSize({ inputs: [inp(0)], refInputs: [inp(1)] }, (r) => u.get(r))).toBe(200);
    });
    test("per-tx limit 200 KiB, Conway only", () => {
        const s = newSink();
        checkTxRefScriptsSize(s, 7, 204800);
        expect(s.failures).toEqual([]);
        checkTxRefScriptsSize(s, 7, 204801);
        checkTxRefScriptsSize(s, 6, 999999);
        expect(s.failures.length).toBe(1);
        expect(s.failures[0]).toStartWith("ConwayTxRefScriptsSizeTooBig");
    });
    test("block limit: up to protocol 10 against the block-start UTxO, from 11 earlier outputs count", () => {
        const start = new Map([[`${TX}:0`, { referenceScriptCbor: plutusWrapper(600_000) }]]);
        const child = "cd".repeat(32);
        const run = (pv: number) => {
            const acc = new BlockRefScriptSize(start, pv);
            acc.add({ inputs: [inp(5)], refInputs: [inp(0)] }, false, child, [{ referenceScriptCbor: plutusWrapper(500_000) }]);
            acc.add({ inputs: [inp(6)], refInputs: [inp(0, child)] }, false, "ef".repeat(32), []);
            const s = newSink();
            acc.check(s, 7);
            return { total: acc.total, s };
        };
        expect(run(10).total).toBe(600_000);
        expect(run(10).s.failures).toEqual([]);
        expect(run(11).total).toBe(1_100_000);
        expect(run(11).s.failures[0]).toStartWith("BodyRefScriptsSizeTooBig");
    });
});

describe("inputs (bugs 173, 174)", () => {
    test("inputs ∩ reference inputs fails for protocol 9 and 10 only", () => {
        const body = { inputs: [inp(0)], refInputs: [inp(0)] };
        for (const [pv, fails] of [[8, false], [9, true], [10, true], [11, false]] as const) {
            const s = newSink();
            checkDisjointRefInputs(s, body, pv, pv >= 9 ? 7 : 6);
            expect(s.failures.length > 0).toBe(fails);
        }
        const s = newSink();
        checkDisjointRefInputs(s, body, null, 7);
        expect(s.reports.length).toBe(1);
    });
    test("collateral (Alonzo+) and reference inputs (Babbage+) must exist", () => {
        const s = newSink();
        checkBadCollateralAndRefInputs(s, { collateralInputs: [inp(1)], refInputs: [inp(2)] }, 7, new Map([[`${TX}:1`, 1]]));
        expect(s.failures[0]).toContain(`${TX}:2`);
        const alonzo = newSink();
        checkBadCollateralAndRefInputs(alonzo, { collateralInputs: [inp(1)] }, 5, new Map());
        expect(alonzo.failures.length).toBe(1);
    });
});

describe("outputs (bugs 177, 178)", () => {
    test("serialised value size: bare coin, or [coin, {policy: {name: qty}}]", () => {
        expect(serializedValueSize(new Map([["lovelace", 1_000_000n]]))).toBe(5);
        expect(serializedValueSize(new Map([["lovelace", 23n]]))).toBe(1);
        // 82 1a(4) a1 581c(28) a1 44(4 name) 01  → 1+5+1+30+1+5+1
        expect(serializedValueSize(new Map([["lovelace", 1_000_000n], ["cc".repeat(28) + "01020304", 1n]]))).toBe(44);
        const big = new Map<string, bigint>([["lovelace", 2_000_000n]]);
        for (let i = 0; i < 200; i++) big.set("cc".repeat(28) + i.toString(16).padStart(8, "0").repeat(8), 1n);
        const s = newSink();
        checkOutputsTooBig(s, 7, 5000, [{ label: "output 0", units: big }]);
        expect(s.failures[0]).toStartWith("OutputTooBigUTxO");
        // cardano-ledger measures maps with more than 23 entries as indefinite-length maps
        // (2 header bytes), not definite headers; a 300-asset map is the boundary case.
        const many = new Map<string, bigint>([["lovelace", 1_000_000n]]);
        for (let i = 0; i < 300; i++) many.set("cc".repeat(28) + i.toString(16).padStart(8, "0"), 1n);
        // 1 array + 5 coin + 1 policy map + (2 policy key head + 28 key + 2 asset map) + 300*(1+4+1)
        expect(serializedValueSize(many)).toBe(1 + 5 + 1 + (2 + 28 + 2) + 300 * 6);
        const strict = newSink();
        checkOutputsTooBig(strict, 7, serializedValueSize(many) - 1, [{ label: "output 0", units: many }]);
        expect(strict.failures[0]).toStartWith("OutputTooBigUTxO");
        const pre = newSink();
        checkOutputsTooBig(pre, 4, 5000, [{ label: "output 0", units: big }]);
        expect(pre.failures).toEqual([]);
    });
    test("preprod block 884ec6b9…: the ledger-measured value is 5000 and passes at maxValSize 5000", () => {
        const hex = readFileSync(join(import.meta.dir, "../__fixtures__/preprod-block-43488253.hex"), "utf8").trim();
        const blk: any = (MultiEraBlock.fromCbor(new Uint8Array(Buffer.from(hex, "hex"))) as any).block;
        const units = unitsOf(blk.transactionBodies[0].outputs[0].value);
        expect(serializedValueSize(units)).toBe(5000);
        const sink = newSink();
        checkOutputsTooBig(sink, 6, 5000, [{ label: "output 0", units }]);
        expect(sink.failures).toEqual([]);
    });
    test("bootstrap address attributes: derivation-path payload + unknown attributes, magic excluded", () => {
        const byron = (attrs: CborMap) => {
            const payload = Cbor.encode(new CborArray([new CborBytes(new Uint8Array(28)), attrs, new CborUInt(0)]));
            return Cbor.encode(new CborArray([new CborTag(24, new CborBytes(payload)), new CborUInt(0)]));
        };
        const path = (n: number) => new CborBytes(Cbor.encode(new CborBytes(new Uint8Array(n))));
        const magic = new CborBytes(Cbor.encode(new CborUInt(2)));
        expect(bootstrapAddressAttrsSize(byron(new CborMap([])))).toBe(0);
        expect(bootstrapAddressAttrsSize(byron(new CborMap([{ k: new CborUInt(1), v: path(28) }, { k: new CborUInt(2), v: magic }])))).toBe(28);
        expect(bootstrapAddressAttrsSize(byron(new CborMap([{ k: new CborUInt(1), v: path(60) }, { k: new CborUInt(7), v: new CborBytes(new Uint8Array(5)) }])))).toBe(65);
        expect(bootstrapAddressAttrsSize(new Uint8Array([0x61, ...new Uint8Array(28)]))).toBeNull();
    });
});

describe("validity interval (bug 179)", () => {
    test("Shelley ttl is inclusive, Allegra+ upper bound exclusive", () => {
        const s2 = newSink(); checkValidityInterval(s2, 2, { ttl: 100n }, 100n); expect(s2.failures).toEqual([]);
        const s3 = newSink(); checkValidityInterval(s3, 3, { ttl: 100n }, 100n); expect(s3.failures[0]).toStartWith("expired");
        const s7 = newSink(); checkValidityInterval(s7, 7, { ttl: 101n, validityIntervalStart: 100n }, 100n); expect(s7.failures).toEqual([]);
        const s8 = newSink(); checkValidityInterval(s8, 7, { validityIntervalStart: 101n }, 100n); expect(s8.failures[0]).toStartWith("not yet valid");
    });
});

describe("certificate deposits and refunds (bug 176)", () => {
    const p = { keyDeposit: 2_000_000n, poolDeposit: 500_000_000n, drepDeposit: 500_000_000n };
    const cred = { type: 0, hash: { toString: () => KEY } };
    test("a registration takes keyDeposit whatever its own field says", () => {
        expect(certDepositsAndRefunds([{ certType: 7, stakeCredential: cred, coin: 5_000_000n }], p, () => false)).toEqual({ deposits: 2_000_000n, refunds: 0n });
    });
    test("register then deregister in one tx refunds keyDeposit; otherwise the held deposit", () => {
        expect(certDepositsAndRefunds([{ certType: 7, stakeCredential: cred, coin: 2_000_000n }, { certType: 8, stakeCredential: cred, coin: 2_000_000n }], p, () => false)).toEqual({ deposits: 2_000_000n, refunds: 2_000_000n });
        expect(certDepositsAndRefunds([{ certType: 1, stakeCredential: cred }], p, () => false, () => 3_000_000n)).toEqual({ deposits: 0n, refunds: 3_000_000n });
        expect(certDepositsAndRefunds([{ certType: 1, stakeCredential: cred }], p, () => false, () => null).refunds).toBe(0n);
    });
    test("pool deposit once per new pool, DRep deposit from the parameter", () => {
        const pool = { certType: 3, poolParams: { operator: { toString: () => "aa".repeat(28) } } };
        expect(certDepositsAndRefunds([pool, pool], p, () => false).deposits).toBe(500_000_000n);
        expect(certDepositsAndRefunds([pool], p, () => true).deposits).toBe(0n);
        expect(certDepositsAndRefunds([{ certType: 16, coin: 1n }], p, () => false).deposits).toBe(500_000_000n);
        expect(certDepositsAndRefunds([{ certType: 17, coin: 400_000_000n }], p, () => false).refunds).toBe(400_000_000n);
    });
});

describe("Conway LEDGER withdrawals and treasury (bugs 180, 182)", () => {
    const wd = (type: "stakeKey" | "script", h: string) => ({ withdrawals: { map: [{ rewardAccount: { type, credentials: { toString: () => h } }, amount: 1n }] } });
    test("reward-account keys are typed from the address kind", () => {
        expect(rewardAccountKey({ type: "script", credentials: { toString: () => SCRIPT } })).toBe(`01${SCRIPT}`);
        expect(rewardAccountKey({ type: "stakeKey", credentials: { toString: () => KEY } })).toBe(KEY);
    });
    test("protocol ≥ 10: a key account must be DRep-delegated; scripts exempt; unknown reports", () => {
        const no = () => false;
        const s9 = newSink(); checkWithdrawalsDelegated(s9, wd("stakeKey", KEY), 7, 9, no); expect(s9.failures).toEqual([]);
        const s10 = newSink(); checkWithdrawalsDelegated(s10, wd("stakeKey", KEY), 7, 10, no); expect(s10.failures[0]).toStartWith("ConwayWdrlNotDelegatedToDRep");
        const ok = newSink(); checkWithdrawalsDelegated(ok, wd("stakeKey", KEY), 7, 11, () => true); expect(ok.failures).toEqual([]);
        const sc = newSink(); checkWithdrawalsDelegated(sc, wd("script", SCRIPT), 7, 11, no); expect(sc.failures).toEqual([]);
        const un = newSink(); checkWithdrawalsDelegated(un, wd("stakeKey", KEY), 7, 11, undefined); expect(un.failures).toEqual([]); expect(un.reports.length).toBe(1);
    });
    test("withdrawals need a registered account, judged before the tx's own certificates", () => {
        const body = { ...wd("stakeKey", KEY), certs: [{ certType: 1, stakeCredential: { type: 0, hash: { toString: () => KEY } } }] };
        const ok = newSink(); checkWithdrawalAccounts(ok, body, 6, () => true, true); expect(ok.failures).toEqual([]);
        const miss = newSink(); checkWithdrawalAccounts(miss, wd("stakeKey", KEY), 7, () => false, true); expect(miss.failures[0]).toStartWith("ConwayWithdrawalsMissingAccounts");
        const un = newSink(); checkWithdrawalAccounts(un, wd("stakeKey", KEY), 7, undefined, true); expect(un.reports.length).toBe(1);
    });
    test("current_treasury_value must equal the treasury; unknown treasury reports", () => {
        const s = newSink(); checkTreasuryValue(s, { currentTreasuryValue: 5n }, 6n, true); expect(s.failures[0]).toStartWith("ConwayTreasuryValueMismatch");
        const r = newSink(); checkTreasuryValue(r, { currentTreasuryValue: 5n }, null, true); expect(r.reports.length).toBe(1);
        const ok = newSink(); checkTreasuryValue(ok, { currentTreasuryValue: 5n }, 5n, true); expect(ok.failures).toEqual([]);
    });
});

describe("UTXOW scripts, datums, metadata (bugs 181, 183)", () => {
    test("Babbage+: a needed script available by reference must not also be a witness", () => {
        const s = newSink();
        checkScriptWitnesses(s, 7, new Set([SCRIPT]), new Set([SCRIPT]), new Set([SCRIPT]));
        expect(s.failures[0]).toStartWith("ExtraneousScriptWitnessesUTXOW");
        const alonzo = newSink();
        checkScriptWitnesses(alonzo, 5, new Set([SCRIPT]), new Set([SCRIPT]), new Set([SCRIPT]));
        expect(alonzo.failures).toEqual([]);
        const unneeded = newSink();
        checkScriptWitnesses(unneeded, 7, new Set(), new Set([SCRIPT]), new Set());
        expect(unneeded.failures[0]).toStartWith("ExtraneousScriptWitnessesUTXOW");
        const missing = newSink();
        checkScriptWitnesses(missing, 7, new Set([SCRIPT]), new Set(), new Set());
        expect(missing.failures[0]).toStartWith("MissingScriptWitnessesUTXOW");
    });
    test("a supplemental datum must match an output (or referenced output) datum hash", () => {
        const s = newSink();
        checkSupplementalDatums(s, new Set(["d1", "d2", "d3"]), new Set(["d1"]), new Set(["d2"]));
        expect(s.failures.length).toBe(1);
        expect(s.failures[0]).toContain("1 witness datum");
    });
    test("auxiliary data hash binding and 64-byte metadata", () => {
        const md = (text: string) => Cbor.encode(new CborMap([{ k: new CborUInt(674), v: new CborText(text) }]));
        const good = md("hello");
        const h = toHex(blake2b_256(good));
        const ok = newSink(); checkAuxiliaryData(ok, { auxDataHash: h }, good, 10); expect(ok.failures).toEqual([]);
        const bad = newSink(); checkAuxiliaryData(bad, { auxDataHash: "00".repeat(32) }, good, 10); expect(bad.failures[0]).toStartWith("ConflictingMetadataHash");
        const none = newSink(); checkAuxiliaryData(none, { auxDataHash: h }, null, 10); expect(none.failures[0]).toStartWith("MissingTxMetadata");
        const nohash = newSink(); checkAuxiliaryData(nohash, {}, good, 10); expect(nohash.failures[0]).toStartWith("MissingTxBodyMetadataHash");
        const long = md("x".repeat(65));
        const inv = newSink(); checkAuxiliaryData(inv, { auxDataHash: toHex(blake2b_256(long)) }, long, 10); expect(inv.failures[0]).toStartWith("InvalidMetadata");
        expect(invalidMetadatum(md("x".repeat(64)))).toBeNull();
        // Alonzo form: #6.259({0: metadata})
        const alonzo = Cbor.encode(new CborTag(259, new CborMap([{ k: new CborUInt(0), v: new CborMap([{ k: new CborUInt(1), v: new CborBytes(new Uint8Array(65)) }]) }])));
        expect(invalidMetadatum(alonzo)).toContain("65");
        const unknown = newSink(); checkAuxiliaryData(unknown, { auxDataHash: h }, undefined, 10); expect(unknown.failures).toEqual([]);
    });
    test("header protocol version: mainnet only, at most one above the ledger's", () => {
        const s = newSink(); checkHeaderProtVer(s, 7, "mainnet", 12, 10); expect(s.failures.length).toBe(1);
        const t = newSink(); checkHeaderProtVer(t, 7, "testnet", 12, 10); expect(t.failures).toEqual([]);
        const ok = newSink(); checkHeaderProtVer(ok, 7, "mainnet", 11, 10); expect(ok.failures).toEqual([]);
    });
});

describe("BBODY block size and header limits (audit slice 3)", () => {
    const bytesOf = (name: string): { meb: any; bytes: Uint8Array } => {
        const hex = readFileSync(join(import.meta.dir, "../__fixtures__/" + name), "utf8").trim();
        const meb: any = MultiEraBlock.fromCbor(new Uint8Array(Buffer.from(hex, "hex")));
        return { meb, bytes: meb.block.cborRef.toBuffer() };
    };
    test("real preprod/preview blocks: actual body size equals header blockBodySize, header ≤ 1100", () => {
        const preprod = bytesOf("preprod-block-518600.hex");
        const sizes = blockSizesOf(preprod.bytes)!;
        expect(sizes).toEqual({ headerSize: 1002, bodySize: 1193 });
        expect(Number(preprod.meb.block.header.body.blockBodySize)).toBe(sizes.bodySize);
        const preview = bytesOf("preview-block-11663879.hex");
        const pv = blockSizesOf(preview.bytes)!;
        expect(pv.headerSize).toBe(858);
        expect(pv.bodySize).toBe(30849);
        for (const [era, sizes2, declared] of [
            [preprod.meb.era, sizes, Number(preprod.meb.block.header.body.blockBodySize)],
            [preview.meb.era, pv, Number(preview.meb.block.header.body.blockBodySize)],
        ] as const) {
            const s = newSink();
            checkBlockSizes(s, { era: Number(era), blockBytes: preprod.bytes, declaredBodySize: declared, maxBlockHeaderSize: 1100, maxBlockBodySize: 90112 });
            if (sizes2.headerSize > 1100 || sizes2.bodySize > 90112) expect(s.failures.length).toBeGreaterThan(0);
        }
    });
    test("WrongBlockBodySizeBBODY: declared != actual; BlockHeaderSizeTooBig; BlockBodySizeTooBig", () => {
        const { meb, bytes } = bytesOf("preprod-block-518600.hex");
        const sizes = blockSizesOf(bytes)!;
        const mismatch = newSink();
        checkBlockSizes(mismatch, { era: 3, blockBytes: bytes, declaredBodySize: sizes.bodySize - 1, maxBlockHeaderSize: 1100, maxBlockBodySize: 65536 });
        expect(mismatch.failures).toEqual(["WrongBlockBodySizeBBODY: header declares 1192, actual body size is 1193"]);
        const big = newSink();
        checkBlockSizes(big, { era: 3, blockBytes: bytes, declaredBodySize: sizes.bodySize, maxBlockHeaderSize: 1001, maxBlockBodySize: 1192 });
        expect(big.failures[0]).toStartWith("BlockHeaderSizeTooBig");
        expect(big.failures[1]).toStartWith("BlockBodySizeTooBig");
        const ok = newSink();
        checkBlockSizes(ok, { era: Number(meb.era), blockBytes: bytes, declaredBodySize: sizes.bodySize, maxBlockHeaderSize: 1100, maxBlockBodySize: 65536 });
        expect(ok.failures).toEqual([]);
        const unknown = newSink();
        checkBlockSizes(unknown, { era: 3, declaredBodySize: sizes.bodySize, maxBlockHeaderSize: 1100, maxBlockBodySize: 65536 });
        expect(unknown.reports.length).toBe(1);
    });
});

describe("classic PPUP rules (audit slice 3)", () => {
    const delegFor = (i: number): string => "d".repeat(54) + i.toString(16).padStart(2, "0");
    const fixtureUpdate = (name: string) => {
        const hex = readFileSync(join(import.meta.dir, "../__fixtures__/" + name), "utf8").trim();
        const meb: any = MultiEraBlock.fromCbor(new Uint8Array(Buffer.from(hex, "hex")));
        const blk = meb.block;
        const body = blk.transactionBodies.find((t: any) => t.protocolUpdate);
        const update = decodeLegacyPpupUpdate(body.cborRef.toBuffer())!;
        const genesisDelegs = new Map<string, string>();
        let i = 0;
        for (const gk of update.updates.keys()) genesisDelegs.set(gk, delegFor(i++));
        return { era: Number(meb.era), slot: BigInt(String(blk.header.body.slot)), update, genesisDelegs, provenKeys: new Set(genesisDelegs.values()) };
    };
    test("real preprod epoch-5 proposal: target 5, pv 4.0 follows 3.0, delegates signed", () => {
        const f = fixtureUpdate("preprod-block-518600.hex");
        expect(f.era).toBe(3);
        expect(f.slot).toBe(518600n);
        expect(f.update.targetEpoch).toBe(5);
        expect(f.update.updates.size).toBe(7);
        for (const entry of f.update.updates.values()) expect(entry.protocolVersion).toEqual({ major: 4, minor: 0 });
        const s = newSink();
        checkClassicProtocolParameterUpdates(s, {
            era: f.era, slot: f.slot, currentEpoch: 5, protocolMajor: 3, protocolMinor: 0,
            update: f.update, genesisDelegs: f.genesisDelegs, provenKeys: f.provenKeys, network: "preprod",
        });
        expect(s.failures).toEqual([]);
        expect(s.reports).toEqual([]);
    });
    test("real preprod Vasil proposal: Babbage cost models V1=166/V2=175 pass", () => {
        const f = fixtureUpdate("preprod-block-3543021.hex");
        expect(f.era).toBe(6);
        expect(f.update.targetEpoch).toBe(12);
        const first: any = [...f.update.updates.values()][0];
        expect(first.costModels).toEqual([{ language: 0, length: 166 }, { language: 1, length: 175 }]);
        const s = newSink();
        checkClassicProtocolParameterUpdates(s, {
            era: f.era, slot: f.slot, currentEpoch: 12, protocolMajor: 7, protocolMinor: 0,
            update: f.update, genesisDelegs: f.genesisDelegs, provenKeys: f.provenKeys, network: "preprod",
        });
        expect(s.failures).toEqual([]);
        expect(s.reports).toEqual([]);
    });
    test("NonGenesisUpdatePPUP: forged proposal without the delegate witness, or unknown genesis key", () => {
        const f = fixtureUpdate("preprod-block-518600.hex");
        const forged = newSink();
        checkClassicProtocolParameterUpdates(forged, {
            era: 3, slot: 518600n, currentEpoch: 5, protocolMajor: 3, protocolMinor: 0,
            update: f.update, genesisDelegs: f.genesisDelegs, provenKeys: new Set(), network: "preprod",
        });
        expect(forged.failures.length).toBe(7);
        for (const msg of forged.failures) expect(msg).toStartWith("NonGenesisUpdatePPUP");
        const rogueKey = "f".repeat(56);
        const rogue = new Map(f.update.updates);
        rogue.set(rogueKey, { protocolVersion: { major: 4, minor: 0 } });
        const s = newSink();
        checkClassicProtocolParameterUpdates(s, {
            era: 3, slot: 518600n, currentEpoch: 5, protocolMajor: 3, protocolMinor: 0,
            update: { targetEpoch: 5, updates: rogue }, genesisDelegs: f.genesisDelegs, provenKeys: f.provenKeys, network: "preprod",
        });
        expect(s.failures[0]).toStartWith("NonGenesisUpdatePPUP");
    });
    test("PPUpdateWrongEpoch: no-return boundary is 2×stabilityWindow before the next epoch", () => {
        const f = fixtureUpdate("preprod-block-518600.hex");
        // preprod epoch 5: next epoch starts 950 400, no-return 950 400 − 2·129 600 = 691 200
        const earlyWrong = newSink();
        checkClassicProtocolParameterUpdates(earlyWrong, {
            era: 3, slot: 518600n, currentEpoch: 5, protocolMajor: 3, protocolMinor: 0,
            update: { targetEpoch: 6, updates: f.update.updates }, genesisDelegs: f.genesisDelegs, provenKeys: f.provenKeys, network: "preprod",
        });
        expect(earlyWrong.failures[0]).toStartWith("PPUpdateWrongEpoch");
        expect(earlyWrong.failures[0]).toContain("VoteForThisEpoch");
        const late = newSink();
        checkClassicProtocolParameterUpdates(late, {
            era: 3, slot: 691200n, currentEpoch: 5, protocolMajor: 3, protocolMinor: 0,
            update: { targetEpoch: 6, updates: f.update.updates }, genesisDelegs: f.genesisDelegs, provenKeys: f.provenKeys, network: "preprod",
        });
        expect(late.failures).toEqual([]);
        const lateWrong = newSink();
        checkClassicProtocolParameterUpdates(lateWrong, {
            era: 3, slot: 691200n, currentEpoch: 5, protocolMajor: 3, protocolMinor: 0,
            update: f.update, genesisDelegs: f.genesisDelegs, provenKeys: f.provenKeys, network: "preprod",
        });
        expect(lateWrong.failures[0]).toStartWith("PPUpdateWrongEpoch");
        expect(lateWrong.failures[0]).toContain("VoteForNextEpoch");
    });
    test("PVCannotFollowPPUP: major+1/minor 0 or same major/minor+1 only", () => {
        const [gk] = ["a".repeat(56)];
        const genesisDelegs = new Map([[gk!, delegFor(0)]]);
        const provenKeys = new Set([delegFor(0)]);
        const check = (curM: number, curMin: number, newM: number, newMin: number) => {
            const s = newSink();
            checkClassicProtocolParameterUpdates(s, {
                era: 3, slot: 518600n, currentEpoch: 5, protocolMajor: curM, protocolMinor: curMin,
                update: { targetEpoch: 5, updates: new Map([[gk!, { protocolVersion: { major: newM, minor: newMin } }]]) },
                genesisDelegs, provenKeys, network: "preprod",
            });
            return s.failures;
        };
        expect(check(3, 0, 4, 0)).toEqual([]);
        expect(check(3, 0, 3, 1)).toEqual([]);
        expect(check(3, 0, 3, 0)[0]).toStartWith("PVCannotFollowPPUP");
        expect(check(3, 0, 5, 0)[0]).toStartWith("PVCannotFollowPPUP");
        expect(check(3, 0, 4, 1)[0]).toStartWith("PVCannotFollowPPUP");
    });
    test("ProtocolParameterUpdateCostModelError: wrong parameter count and unknown language", () => {
        const f = fixtureUpdate("preprod-block-3543021.hex");
        const baseCheck = (era: number, update: typeof f.update) => {
            const s = newSink();
            checkClassicProtocolParameterUpdates(s, {
                era, slot: f.slot, currentEpoch: 12, protocolMajor: 7, protocolMinor: 0,
                update, genesisDelegs: f.genesisDelegs, provenKeys: f.provenKeys, network: "preprod",
            });
            return s.failures;
        };
        expect(baseCheck(6, f.update)).toEqual([]);
        const wrongCount = new Map([...f.update.updates].map(([k, e]) => [k, { costModels: e.costModels!.map((cm, i) => (i === 0 ? { ...cm, length: 165 } : cm)) }]));
        expect(baseCheck(6, { targetEpoch: 12, updates: wrongCount })[0]).toStartWith("ProtocolParameterUpdateCostModelError");
        const unknownLang = new Map([...f.update.updates].map(([k, e]) => [k, { costModels: [...e.costModels!, { language: 3, length: 166 }] }]));
        expect(baseCheck(6, { targetEpoch: 12, updates: unknownLang })[0]).toStartWith("ProtocolParameterUpdateCostModelError");
        const alonzoV2 = new Map([...f.update.updates].map(([k, e]) => [k, { costModels: [{ language: 1, length: 175 }] }]));
        expect(baseCheck(5, { targetEpoch: 12, updates: alonzoV2 })[0]).toStartWith("ProtocolParameterUpdateCostModelError");
    });
});

describe("MIR certificate rules (audit slice 3)", () => {
    const KEY = "11".repeat(28);
    const cred = (h = KEY) => ({ type: "key", hash: h });
    const mirGenesis = (signed = 5) => {
        const genesisDelegs = new Map<string, string>();
        const provenKeys = new Set<string>();
        for (let i = 0; i < 7; i++) {
            const gk = "1".repeat(54) + i.toString(16).padStart(2, "0");
            const d = "d".repeat(54) + i.toString(16).padStart(2, "0");
            genesisDelegs.set(gk, d);
            if (i < signed) provenKeys.add(d);
        }
        return { genesisDelegs, provenKeys };
    };
    const run = (overrides: Record<string, unknown>) => {
        const g = mirGenesis();
        const s = newSink();
        checkMirCertificates(s, {
            era: 2, slot: 518600n, currentEpoch: 5, protocolMajor: 2,
            certs: [{ certType: 6, source: 0, destination: 42n }],
            genesisDelegs: g.genesisDelegs, quorum: 5, provenKeys: g.provenKeys, network: "preprod",
            ...overrides,
        } as any);
        return s;
    };
    test("pre-Alonzo: pot-to-pot transfer and negative deltas are rejected", () => {
        expect(run({}).failures[0]).toStartWith("MIRTransferNotCurrentlyAllowed");
        expect(run({ certs: [{ certType: 6, source: 1, destination: [{ stakeCredentials: cred(), amount: -5n }] }] }).failures[0])
            .toStartWith("MIRNegativesNotCurrentlyAllowed");
        expect(run({ certs: [{ certType: 6, source: 0, destination: [{ stakeCredentials: cred(), amount: 10n }] }] }).failures).toEqual([]);
    });
    test("Alonzo+: MIRProducesNegativeUpdate uses pending rewards, including earlier certs in the tx", () => {
        const pending = new Map<string, bigint>();
        const neg = run({ era: 5, protocolMajor: 5, pendingMir: pending, certs: [{ certType: 6, source: 0, destination: [{ stakeCredentials: cred(), amount: -5n }] }] });
        expect(neg.failures[0]).toStartWith("MIRProducesNegativeUpdate");
        const covered = new Map([[`0:${KEY}`, 10n]]);
        const ok = run({ era: 5, protocolMajor: 5, pendingMir: covered, certs: [{ certType: 6, source: 0, destination: [{ stakeCredentials: cred(), amount: -7n }] }] });
        expect(ok.failures).toEqual([]);
        expect(covered.get(`0:${KEY}`)).toBe(3n);
        const unavailable = run({ era: 5, protocolMajor: 5, pendingMir: null, certs: [{ certType: 6, source: 0, destination: [{ stakeCredentials: cred(), amount: -1n }] }] });
        expect(unavailable.failures[0]).toStartWith("PendingInstantaneousRewardsUnavailableError");
        const sequential = new Map<string, bigint>();
        const cum = run({
            era: 5, protocolMajor: 5, pendingMir: sequential,
            certs: [
                { certType: 6, source: 0, destination: [{ stakeCredentials: cred(), amount: 10n }] },
                { certType: 6, source: 0, destination: [{ stakeCredentials: cred(), amount: -15n }] },
            ],
        });
        expect(cum.failures[0]).toStartWith("MIRProducesNegativeUpdate");
    });
    test("MIRCertificateTooLateinEpochDELEG: cutoff is stabilityWindow before the next epoch", () => {
        // preprod epoch 5: next epoch starts 950 400, cutoff 950 400 − 129 600 = 820 800
        const certs = [{ certType: 6, source: 0, destination: 10n }];
        expect(run({ slot: 820800n, protocolMajor: 5, era: 5, certs }).failures[0]).toStartWith("MIRCertificateTooLateinEpochDELEG");
        expect(run({ slot: 820799n, protocolMajor: 5, era: 5, certs }).failures).toEqual([]);
    });
    test("MIRInsufficientGenesisSigsUTXOW: quorum counts distinct current delegate keys", () => {
        const g4 = mirGenesis(4);
        const certs = [{ certType: 6, source: 0, destination: [{ stakeCredentials: cred(), amount: 10n }] }];
        const s = newSink();
        checkMirCertificates(s, {
            era: 2, slot: 518600n, currentEpoch: 5, protocolMajor: 2,
            certs,
            genesisDelegs: g4.genesisDelegs, quorum: 5, provenKeys: g4.provenKeys, network: "preprod",
        });
        expect(s.failures).toEqual(["MIRInsufficientGenesisSigsUTXOW: provided 4 genesis delegate signature(s), required 5"]);
        expect(run({ certs }).failures).toEqual([]);
    });
    test("real mainnet Shelley MIR tx 35d2728e…: 200 positive credits pass pre-Alonzo DELEG + quorum", () => {
        const hex = readFileSync(join(import.meta.dir, "../__fixtures__/shelley-mainnet-mir-tx-35d2728e.hex"), "utf8").trim();
        const tx: any = ShelleyTx.fromCbor(Buffer.from(hex, "hex"));
        const g = mirGenesis();
        const s = newSink();
        checkMirCertificates(s, {
            era: 2, slot: 4492800n, currentEpoch: 208, protocolMajor: 2,
            certs: tx.body.certs, genesisDelegs: g.genesisDelegs, quorum: 5, provenKeys: g.provenKeys, network: "mainnet",
        });
        expect(s.failures).toEqual([]);
        expect(s.reports).toEqual([]);
    });
});
