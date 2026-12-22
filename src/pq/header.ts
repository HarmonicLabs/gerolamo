/**
 * Post-quantum Dijkstra header codec (Phase 5): the same 12-field CPraos header
 * body as classical Dijkstra, but the issuer / VRF / opcert / KES fields carry
 * CIP-0206 objects and variable lengths. Conformance: gouroboros `pq-prototype`
 * `consensus/pq.go`, `ledger/dijkstra` and `ledger/pq_block_test.go`.
 *
 *   header      = [header_body, kes_signature (0xF101 / 0xF102 signature object)]
 *   header_body = [block_number, slot, prev_hash / null,
 *                  issuer_vkey (signature pk object), vrf_vkey (LaV pk object),
 *                  [vrf_output (128), vrf_proof (LaV proof object)],
 *                  block_body_size, block_body_hash,
 *                  [kes_vkey (32), counter, kes_period, cold_signature (signature object)],
 *                  [major, minor], block_body_contains_leios_cert, eb_announcement / null]
 */
import { Cbor, CborArray, CborBytes, CborSimple, CborUInt } from "@harmoniclabs/cbor";
import { LOCAL_ALG_ID, OBJ_KIND } from "./alg";
import type { PQConfig } from "./config";
import { decodeAs, isSignatureObject, isSignaturePublicKeyObject } from "./object";

export const PQ_VRF_OUTPUT_SIZE = 128;
export const PQ_DIJKSTRA_HEADER_BODY_FIELDS = 12;

export interface PqVrfResult {
    /** The LaV VRF output, 128 bytes (gouroboros `common.VrfResult.Output`). */
    readonly proofHash: Uint8Array;
    /** The LaV proof, full CIP-0206 VRF-proof object bytes. */
    readonly proof: Uint8Array;
}

export interface PqOpCert {
    readonly kesPubKey: Uint8Array;
    readonly sequenceNumber: bigint;
    readonly kesPeriod: bigint;
    readonly signature: Uint8Array;
}

export interface PqEbAnnouncement {
    readonly hash: Uint8Array;
    readonly size: number;
}

export interface PqHeaderBody {
    readonly blockNumber: bigint;
    readonly slot: bigint;
    readonly prevHash: Uint8Array | null;
    readonly issuerPubKey: Uint8Array;
    readonly vrfPubKey: Uint8Array;
    readonly vrfResult: PqVrfResult;
    readonly blockBodySize: number;
    readonly blockBodyHash: Uint8Array;
    readonly opCert: PqOpCert;
    readonly protocolVersion: { readonly major: number; readonly minor: number };
    readonly leiosCertified: boolean;
    readonly ebAnnouncement: PqEbAnnouncement | null;
}

export interface PqHeader {
    readonly body: PqHeaderBody;
    readonly kesSignature: Uint8Array;
}

const u32 = (n: number, what: string): number => {
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error(`${what}: expected a uint32, got ${n}`);
    return n;
};

const U64_MAX = 0xffffffffffffffffn;

const uintObj = (c: unknown, what: string): bigint => {
    if (!(c instanceof CborUInt)) throw new Error(`PQ header: ${what} is not a uint`);
    if (c.num < 0n || c.num > U64_MAX) throw new Error(`PQ header: ${what} out of uint64 range`);
    return c.num;
};

const bytesObj = (c: unknown, what: string): Uint8Array => {
    if (!(c instanceof CborBytes)) throw new Error(`PQ header: ${what} is not bytes`);
    return c.bytes;
};

const fixedBytes = (c: unknown, what: string, len: number): Uint8Array => {
    const bytes = bytesObj(c, what);
    if (bytes.length !== len) throw new Error(`PQ header: ${what} must be ${len} bytes, got ${bytes.length}`);
    return bytes;
};

const arrObj = (c: unknown, what: string, len?: number): CborArray => {
    if (!(c instanceof CborArray)) throw new Error(`PQ header: ${what} is not an array`);
    if (len !== undefined && c.array.length !== len) {
        throw new Error(`PQ header: ${what} must have ${len} fields, got ${c.array.length}`);
    }
    return c;
};

function decodeOpcert(c: unknown): PqOpCert {
    const a = arrObj(c, "operational_cert", 4);
    const kesPubKey = fixedBytes(a.array[0], "operational_cert.kes_vkey", 32);
    const sequenceNumber = uintObj(a.array[1], "operational_cert.counter");
    const kesPeriod = uintObj(a.array[2], "operational_cert.kes_period");
    const signature = bytesObj(a.array[3], "operational_cert.cold_signature");
    if (!isSignatureObject(signature)) {
        throw new Error("PQ header: operational_cert cold_signature is not a signature object");
    }
    return { kesPubKey, sequenceNumber, kesPeriod, signature };
}

function decodeVrfResult(c: unknown): PqVrfResult {
    const a = arrObj(c, "vrf_result", 2);
    const proofHash = fixedBytes(a.array[0], "vrf_result.output", PQ_VRF_OUTPUT_SIZE);
    const proof = bytesObj(a.array[1], "vrf_result.proof");
    decodeAs(proof, LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF);
    return { proofHash, proof };
}

function decodeEbAnnouncement(c: unknown): PqEbAnnouncement | null {
    if (c instanceof CborSimple && c.simple === null) return null;
    const a = arrObj(c, "eb_references_announcement", 2);
    const hash = fixedBytes(a.array[0], "eb_references_announcement.hash", 32);
    const size = uintObj(a.array[1], "eb_references_announcement.size");
    if (size > 0xffffffffn) throw new Error("PQ header: eb_references_announcement.size out of uint32 range");
    return { hash, size: Number(size) };
}

/** Strict decoder for the body array (already parsed). Validates the PQ objects it carries. */
export function decodePqHeaderBody(c: unknown): PqHeaderBody {
    const a = arrObj(c, "header_body", PQ_DIJKSTRA_HEADER_BODY_FIELDS);
    const blockNumber = uintObj(a.array[0], "block_number");
    const slot = uintObj(a.array[1], "slot");
    const prevHash = a.array[2] instanceof CborSimple && (a.array[2] as CborSimple).simple === null
        ? null
        : fixedBytes(a.array[2], "prev_hash", 32);
    const issuerPubKey = bytesObj(a.array[3], "issuer_vkey");
    if (!isSignaturePublicKeyObject(issuerPubKey)) {
        throw new Error("PQ header: issuer_vkey is not a signature public-key object");
    }
    const vrfPubKey = bytesObj(a.array[4], "vrf_vkey");
    decodeAs(vrfPubKey, LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY);
    const vrfResult = decodeVrfResult(a.array[5]);
    const blockBodySizeN = uintObj(a.array[6], "block_body_size");
    if (blockBodySizeN > 0xffffffffn) throw new Error("PQ header: block_body_size out of uint32 range");
    const blockBodyHash = fixedBytes(a.array[7], "block_body_hash", 32);
    const opCert = decodeOpcert(a.array[8]);
    const ver = arrObj(a.array[9], "header_version_info", 2);
    const major = uintObj(ver.array[0], "header_version_info.major");
    const minor = uintObj(ver.array[1], "header_version_info.minor");
    if (major > 0xffffffffn || minor > 0xffffffffn) throw new Error("PQ header: header_version_info out of uint32 range");
    const lc = a.array[10];
    if (!(lc instanceof CborSimple && typeof lc.simple === "boolean")) {
        throw new Error("PQ header: block_body_contains_leios_cert is not a bool");
    }
    const ebAnnouncement = decodeEbAnnouncement(a.array[11]);
    return {
        blockNumber,
        slot,
        prevHash,
        issuerPubKey,
        vrfPubKey,
        vrfResult,
        blockBodySize: Number(blockBodySizeN),
        blockBodyHash,
        opCert,
        protocolVersion: { major: Number(major), minor: Number(minor) },
        leiosCertified: lc.simple,
        ebAnnouncement,
    };
}

/**
 * Decode a PQ Dijkstra header `[header_body, kes_signature]`. `cfg` names the
 * network's KES scheme (0xF101 default, 0xF102 hashed compact); the KES
 * signature object must be that scheme's signature object.
 */
export function decodePqHeader(raw: Uint8Array, cfg?: Pick<PQConfig, "kesAlgId">): PqHeader {
    const top = Cbor.parse(raw);
    if (!(top instanceof CborArray) || top.array.length !== 2) {
        throw new Error("PQ header: expected [header_body, kes_signature]");
    }
    const body = decodePqHeaderBody(top.array[0]);
    const kesSignature = bytesObj(top.array[1], "kes_signature");
    decodeAs(kesSignature, cfg?.kesAlgId ?? LOCAL_ALG_ID.SUM6KES_FN_DSA_512, OBJ_KIND.SIGNATURE);
    return { body, kesSignature };
}

function encodeVrfResult(v: PqVrfResult): CborArray {
    if (v.proofHash.length !== PQ_VRF_OUTPUT_SIZE) {
        throw new Error(`PQ header: vrf_result.output must be ${PQ_VRF_OUTPUT_SIZE} bytes`);
    }
    decodeAs(v.proof, LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF);
    return new CborArray([new CborBytes(v.proofHash), new CborBytes(v.proof)]);
}

function encodeOpcert(oc: PqOpCert): CborArray {
    if (oc.kesPubKey.length !== 32) throw new Error("PQ header: operational_cert.kes_vkey must be 32 bytes");
    if (oc.sequenceNumber < 0n || oc.sequenceNumber > U64_MAX) throw new Error("PQ header: operational_cert.counter out of uint64 range");
    if (oc.kesPeriod < 0n || oc.kesPeriod > U64_MAX) throw new Error("PQ header: operational_cert.kes_period out of uint64 range");
    if (!isSignatureObject(oc.signature)) throw new Error("PQ header: operational_cert cold_signature is not a signature object");
    return new CborArray([
        new CborBytes(oc.kesPubKey),
        new CborUInt(oc.sequenceNumber),
        new CborUInt(oc.kesPeriod),
        new CborBytes(oc.signature),
    ]);
}

/** Encode the 12-field PQ Dijkstra header body to its CBOR array object. */
export function encodePqHeaderBodyObj(b: PqHeaderBody): CborArray {
    if (b.blockNumber < 0n || b.blockNumber > U64_MAX) throw new Error("PQ header: block_number out of uint64 range");
    if (b.slot < 0n || b.slot > U64_MAX) throw new Error("PQ header: slot out of uint64 range");
    if (b.prevHash !== null && b.prevHash.length !== 32) throw new Error("PQ header: prev_hash must be 32 bytes");
    if (!isSignaturePublicKeyObject(b.issuerPubKey)) {
        throw new Error("PQ header: issuer_vkey is not a signature public-key object");
    }
    decodeAs(b.vrfPubKey, LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY);
    if (b.blockBodyHash.length !== 32) throw new Error("PQ header: block_body_hash must be 32 bytes");
    const bodySize = u32(b.blockBodySize, "block_body_size");
    const major = u32(b.protocolVersion.major, "header_version_info.major");
    const minor = u32(b.protocolVersion.minor, "header_version_info.minor");
    let eb: CborSimple | CborArray = new CborSimple(null);
    if (b.ebAnnouncement !== null) {
        if (b.ebAnnouncement.hash.length !== 32) throw new Error("PQ header: eb_references_announcement.hash must be 32 bytes");
        eb = new CborArray([
            new CborBytes(b.ebAnnouncement.hash),
            new CborUInt(BigInt(u32(b.ebAnnouncement.size, "eb_references_announcement.size"))),
        ]);
    }
    return new CborArray([
        new CborUInt(b.blockNumber),
        new CborUInt(b.slot),
        b.prevHash === null ? new CborSimple(null) : new CborBytes(b.prevHash),
        new CborBytes(b.issuerPubKey),
        new CborBytes(b.vrfPubKey),
        encodeVrfResult(b.vrfResult),
        new CborUInt(BigInt(bodySize)),
        new CborBytes(b.blockBodyHash),
        encodeOpcert(b.opCert),
        new CborArray([new CborUInt(BigInt(major)), new CborUInt(BigInt(minor))]),
        new CborSimple(b.leiosCertified),
        eb,
    ]);
}

export function encodePqHeaderBody(b: PqHeaderBody): Uint8Array {
    return Cbor.encode(encodePqHeaderBodyObj(b));
}

/** Encode `[header_body, kes_signature]`. */
export function encodePqHeader(h: PqHeader, cfg?: Pick<PQConfig, "kesAlgId">): Uint8Array {
    decodeAs(h.kesSignature, cfg?.kesAlgId ?? LOCAL_ALG_ID.SUM6KES_FN_DSA_512, OBJ_KIND.SIGNATURE);
    return Cbor.encode(new CborArray([encodePqHeaderBodyObj(h.body), new CborBytes(h.kesSignature)]));
}
