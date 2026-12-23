import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Cbor, CborArray, CborBytes, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { blockFetchHeaderIdentity, headerParser, isPqParsedHeader, localRollForwardMessage } from "./blockHeaderParser";
import { validateHeader } from "./BlockHeaderValidator";
import { CLASSICAL_PQ_CONFIG, setPqGate, type PQConfig } from "../pq/config";
import { setExperimentalHardForks } from "./hfc/experimental";
import { LOCAL_ALG_ID } from "../pq/alg";
import { pqGenerateColdKey, pqSignOpcert } from "../pq/opcert";
import { sum6KesFndsa512 } from "../pq/schemes/sum6kes";
import { forgePqBlock } from "../pool/forgePq";

const fill = (b: number, n = 32) => new Uint8Array(n).fill(b);

const VRF_SEED = fill(0x42); // genesis pqCrypto.vrfParamsSeed
const VRF_KEY_SEED = fill(0x33);
const KES_SEED = fill(0x11);
const COLD_SEED = fill(0x22);
const NONCE = fill(0x09);

const SLOT = 300n;
const SLOTS_PER_KES_PERIOD = 10n; // slot period 30
const OP_CERT_PERIOD = 30n;
const MAX_KES_EVOLUTIONS = 62n;

const PQ_CONFIG: PQConfig = {
    enabled: true,
    vrfSeed: VRF_SEED,
    kesAlgId: LOCAL_ALG_ID.SUM6KES_FN_DSA_512,
    leiosVotesAlgId: null,
    opcertReuse: false,
};

describe("headerParser + validateHeader + forgePqBlock: PQ Dijkstra header", () => {
    const genesisPath = join(tmpdir(), `pq-genesis-${process.pid}.json`);
    const cold = pqGenerateColdKey(COLD_SEED);
    const opcert = pqSignOpcert(sum6KesFndsa512.publicKey(KES_SEED), 0n, OP_CERT_PERIOD, cold);
    const forged = forgePqBlock({
        blockNumber: 10n,
        slot: SLOT,
        prevHash: fill(0xaa),
        nonce: NONCE,
        cfg: PQ_CONFIG,
        vrfKeySeed: VRF_KEY_SEED,
        kesSeed: KES_SEED,
        opcert,
        protocolVersion: { major: 12, minor: 0 },
        slotsPerKESPeriod: SLOTS_PER_KES_PERIOD,
    });
    const local = localRollForwardMessage(forged.blockFetchBytes);

    beforeAll(async () => {
        await Bun.write(genesisPath, JSON.stringify({
            activeSlotsCoeff: 1,
            maxKESEvolutions: Number(MAX_KES_EVOLUTIONS),
            slotsPerKESPeriod: Number(SLOTS_PER_KES_PERIOD),
            pqCrypto: { enabled: true, vrfParamsSeed: Buffer.from(VRF_SEED).toString("hex"), kes: "sum6-fn-dsa-512" },
        }));
        setPqGate(PQ_CONFIG);
        setExperimentalHardForks(true);
    });

    afterAll(() => {
        setPqGate(CLASSICAL_PQ_CONFIG);
        setExperimentalHardForks(false);
    });

    test("a forged PQ block's roll-forward parses in PQ mode", async () => {
        expect(local.era).toBe(8);
        expect(local.slot).toBe(SLOT);
        expect(local.hashHex).toBe(Buffer.from(forged.headerHash).toString("hex"));
        expect(Buffer.from(blockFetchHeaderIdentity(forged.blockFetchBytes).hash).toString("hex")).toBe(local.hashHex);

        const parsed = (await headerParser(local.bytes))!;
        expect(parsed).not.toBeNull();
        expect(parsed.era).toBe(8);
        expect(parsed.slot).toBe(SLOT);
        expect(parsed.prevHashHex).toBe("aa".repeat(32));
        expect(isPqParsedHeader(parsed.multiEraHeader.header)).toBe(true);
    });

    test("validateHeader verifies LaV VRF, FN-DSA opcert and KES object", async () => {
        const parsed = (await headerParser(local.bytes))!;
        const config = { shelleyGenesisFile: genesisPath };
        expect(await validateHeader(parsed.multiEraHeader, NONCE, config)).toBe(true);
        // wrong epoch nonce -> VRF fails
        expect(await validateHeader(parsed.multiEraHeader, fill(0x0a), config)).toBe(false);
        // VRF deferred (nonce unknown): opcert + KES still pass
        expect(await validateHeader(parsed.multiEraHeader, fill(0x0a), config, { skipVrf: true })).toBe(true);
    });

    test("a classical (non-PQ) Dijkstra header is not accepted on a PQ network", async () => {
        const notPq = Cbor.encode(new CborArray([new CborUInt(1), new CborUInt(1)]));
        const rf = Cbor.encode(new CborArray([
            new CborUInt(2),
            new CborArray([new CborUInt(7), new CborTag(24, new CborBytes(notPq))]),
            new CborArray([new CborArray([new CborUInt(3), new CborBytes(new Uint8Array(32))]), new CborUInt(1)]),
        ]));
        await expect(headerParser(rf)).rejects.toThrow();
    });
});
