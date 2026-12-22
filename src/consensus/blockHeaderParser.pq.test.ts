import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Cbor, CborArray, CborBytes, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { headerParser, isPqParsedHeader } from "./blockHeaderParser";
import { validateHeader } from "./BlockHeaderValidator";
import { CLASSICAL_PQ_CONFIG, setPqGate, type PQConfig } from "../pq/config";
import { setExperimentalHardForks } from "./hfc/experimental";
import { praosVrfInput } from "./vrfInputs";
import { LOCAL_ALG_ID, OBJ_KIND } from "../pq/alg";
import { encodeObject } from "../pq/object";
import { pqGenerateColdKey, pqKesSignObject, pqSignOpcert } from "../pq/opcert";
import { lav128fs } from "../pq/schemes/lav";
import { sum6KesFndsa512 } from "../pq/schemes/sum6kes";
import { decodePqHeaderBody, encodePqHeader, encodePqHeaderBody } from "../pq/header";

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

function buildHeader(): { headerBytes: Uint8Array } {
    const cold = pqGenerateColdKey(COLD_SEED);
    const kesRoot = sum6KesFndsa512.publicKey(KES_SEED);
    const opcert = pqSignOpcert(kesRoot, 0n, OP_CERT_PERIOD, cold);
    const vrfPk = lav128fs.publicKey(VRF_SEED, VRF_KEY_SEED);
    const vrfProof = lav128fs.prove(VRF_SEED, VRF_KEY_SEED, praosVrfInput(SLOT, NONCE));
    const bodyBytes = encodePqHeaderBody({
        blockNumber: 10n,
        slot: SLOT,
        prevHash: fill(0xaa),
        issuerPubKey: cold.vkeyObj,
        vrfPubKey: encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, vrfPk),
        vrfResult: {
            proofHash: vrfProof.output,
            proof: encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, vrfProof.proof),
        },
        blockBodySize: 0,
        blockBodyHash: fill(0xbb),
        opCert: {
            kesPubKey: opcert.kesVkey,
            sequenceNumber: opcert.counter,
            kesPeriod: opcert.kesPeriod,
            signature: opcert.signatureObj,
        },
        protocolVersion: { major: 12, minor: 0 },
        leiosCertified: false,
        ebAnnouncement: null,
    });
    const body = decodePqHeaderBody(Cbor.parse(bodyBytes));
    const kesSignature = pqKesSignObject({ kesAlgId: LOCAL_ALG_ID.SUM6KES_FN_DSA_512 }, KES_SEED, 0, bodyBytes);
    return { headerBytes: encodePqHeader({ body, kesSignature }) };
}

/** ChainSync MsgRollForward carrying a Dijkstra header (HFC index 7, ledger era 8). */
const rollForward = (headerBytes: Uint8Array) => Cbor.encode(new CborArray([
    new CborUInt(2),
    new CborArray([new CborUInt(7), new CborTag(24, new CborBytes(headerBytes))]),
    new CborArray([new CborArray([new CborUInt(3), new CborBytes(new Uint8Array(32))]), new CborUInt(1)]),
]));

describe("headerParser + validateHeader: PQ Dijkstra header", () => {
    const genesisPath = join(tmpdir(), `pq-genesis-${process.pid}.json`);
    const { headerBytes } = buildHeader();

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

    test("parses a PQ Dijkstra header in PQ mode", async () => {
        const parsed = (await headerParser(rollForward(headerBytes)))!;
        expect(parsed).not.toBeNull();
        expect(parsed.era).toBe(8);
        expect(parsed.slot).toBe(SLOT);
        expect(parsed.prevHashHex).toBe("aa".repeat(32));
        expect(isPqParsedHeader(parsed.multiEraHeader.header)).toBe(true);
    });

    test("validateHeader verifies LaV VRF, FN-DSA opcert and KES object", async () => {
        const parsed = (await headerParser(rollForward(headerBytes)))!;
        const config = { shelleyGenesisFile: genesisPath };
        expect(await validateHeader(parsed.multiEraHeader, NONCE, config)).toBe(true);
        // wrong epoch nonce -> VRF fails
        expect(await validateHeader(parsed.multiEraHeader, fill(0x0a), config)).toBe(false);
        // VRF deferred (nonce unknown): opcert + KES still pass
        expect(await validateHeader(parsed.multiEraHeader, fill(0x0a), config, { skipVrf: true })).toBe(true);
    });

    test("a classical (non-PQ) Dijkstra header is not accepted on a PQ network", async () => {
        // gate on but the parser sees a header whose body is not a PQ body -> parse throws
        const notPq = Cbor.encode(new CborArray([new CborUInt(1), new CborUInt(1)]));
        await expect(headerParser(rollForward(notPq))).rejects.toThrow();
    });
});
