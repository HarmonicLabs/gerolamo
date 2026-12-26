/**
 * Post-quantum Dijkstra block forging (Phase 4/5): `forgeBlock` for a PQ network.
 * Same block layout as classical Dijkstra; the header body carries the CIP-0206
 * objects (FN-DSA-512 issuer/opcert, LaV VRF key/proof, 128-byte output) and the
 * KES signature object, signed at the slot's KES evolution.
 */
import { Cbor, CborArray, CborBytes, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
import { praosVrfInput } from "../consensus/vrfInputs";
import type { PQConfig } from "../pq/config";
import { LOCAL_ALG_ID, OBJ_KIND } from "../pq/alg";
import { encodeObject } from "../pq/object";
import { encodePqHeader, encodePqHeaderBody, type PqHeaderBody } from "../pq/header";
import { pqKesSignObject, type PqOpcertFields } from "../pq/opcert";
import { lav128fs } from "../pq/schemes/lav";
import { dijkstraBlockBodyFromSegments, EMPTY_BODY, headerHash, type BodySegments, type ForgedBlock } from "./forge";
import { kesPeriodOfSlot } from "./keystore";

export interface PqForgeInput {
    blockNumber: bigint;
    slot: bigint;
    prevHash: Uint8Array | null;
    nonce: Uint8Array;
    /** Network gate: KES scheme and the genesis `vrfParamsSeed`. */
    cfg: Pick<PQConfig, "vrfSeed" | "kesAlgId"> & { opcertReuse?: boolean };
    /** LaV VRF key seed (32 B). */
    vrfKeySeed: Uint8Array;
    /** Compact (opcert-reuse) header: carry the cold auth every block when true; reuse auth `[]` when false. */
    introduce?: boolean;
    /** LaV proof coins (32 B); random when omitted (proving is randomized). */
    vrfCoins?: Uint8Array;
    /** Sum6KES seed (32 B); the scheme is `cfg.kesAlgId`. */
    kesSeed: Uint8Array;
    /** From `pqSignOpcert` (cold key object, KES root, period, counter, signature object). */
    opcert: PqOpcertFields;
    protocolVersion: { major: number; minor: number };
    slotsPerKESPeriod: bigint;
    body?: BodySegments;
}

const concat = (...parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
};

/** Assemble, prove and KES-sign a PQ Dijkstra block for `input.slot` (era 8). */
export function forgePqBlock(input: PqForgeInput): ForgedBlock {
    if (!input.cfg.vrfSeed) throw new Error("forgePqBlock: PQ gate has no vrfSeed");
    const blockBody = dijkstraBlockBodyFromSegments(input.body ?? EMPTY_BODY);
    const evolution = Number(kesPeriodOfSlot(input.slot, input.slotsPerKESPeriod) - input.opcert.kesPeriod);
    if (evolution < 0) throw new Error(`slot ${input.slot} is before the operational certificate's KES period ${input.opcert.kesPeriod}`);

    const vrfPk = lav128fs.publicKey(input.cfg.vrfSeed, input.vrfKeySeed);
    const proof = lav128fs.prove(input.cfg.vrfSeed, input.vrfKeySeed, praosVrfInput(input.slot, input.nonce), input.vrfCoins);
    const proofObj = encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, proof.proof);

    const compact = input.cfg.opcertReuse === true;
    const introduce = compact && input.introduce !== false;
    const body: PqHeaderBody = {
        blockNumber: input.blockNumber,
        slot: input.slot,
        prevHash: input.prevHash,
        issuerPubKey: compact ? new Uint8Array(blake2b_224(input.opcert.coldVkeyObj)) : input.opcert.coldVkeyObj,
        vrfPubKey: encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, vrfPk),
        vrfResult: { proofHash: proof.output, proof: proofObj },
        blockBodySize: blockBody.length,
        blockBodyHash: new Uint8Array(blake2b_256(blockBody)),
        opCert: compact
            ? {
                kesPubKey: input.opcert.kesVkey,
                sequenceNumber: input.opcert.counter,
                kesPeriod: input.opcert.kesPeriod,
                signature: introduce ? input.opcert.signatureObj : null,
                compact: true,
                ...(introduce ? { coldVkey: input.opcert.coldVkeyObj } : {}),
            }
            : {
                kesPubKey: input.opcert.kesVkey,
                sequenceNumber: input.opcert.counter,
                kesPeriod: input.opcert.kesPeriod,
                signature: input.opcert.signatureObj,
            },
        protocolVersion: input.protocolVersion,
        leiosCertified: false,
        ebAnnouncement: null,
        ...(compact ? { leiosFields: false } : {}),
    };
    const headerBytes = encodePqHeader({
        body,
        kesSignature: pqKesSignObject(input.cfg, input.kesSeed, evolution, encodePqHeaderBody(body)),
    }, input.cfg);
    // `[8, [header, block_body]]` from raw bytes so the body hashes exactly as committed
    const blockFetchBytes = concat(new Uint8Array([0x82]), Cbor.encode(new CborUInt(8n)), new Uint8Array([0x82]), headerBytes, blockBody);
    const rollForwardData = Cbor.encode(new CborArray([new CborUInt(7n), new CborTag(24, new CborBytes(headerBytes))]));
    return {
        headerBytes,
        headerHash: headerHash(headerBytes),
        blockFetchBytes,
        rollForwardData,
        vrf: { output: proof.output, proof: proofObj },
        kesEvolution: evolution,
    };
}
