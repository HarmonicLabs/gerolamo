import {
    KES_ALG_IDS,
    OBJ_KIND,
    OBJECT_HEADER_SIZE,
    OBJECT_VERSION,
    PQ_ALGS,
    type BodyBounds,
    type PqAlgSpec,
    type PqObjectKind,
} from "./alg";

export interface PqObject {
    readonly version: number;
    readonly algId: number;
    readonly kind: PqObjectKind;
    readonly body: Uint8Array;
}

const hex4 = (n: number): string => `0x${n.toString(16).padStart(4, "0")}`;

function requireAlg(algId: number): PqAlgSpec {
    const spec = PQ_ALGS.get(algId);
    if (spec === undefined) {
        throw new Error(`CIP-0206: unassigned alg id ${hex4(algId)}`);
    }
    return spec;
}

function requireBounds(spec: PqAlgSpec, kind: number): BodyBounds {
    const bounds = spec.sizes[kind as PqObjectKind];
    if (bounds === undefined) {
        throw new Error(
            `CIP-0206: alg ${hex4(spec.algId)} (${spec.scheme}) does not allow kind 0x${kind.toString(16).padStart(2, "0")}`,
        );
    }
    return bounds;
}

function checkBodyLength(spec: PqAlgSpec, kind: PqObjectKind, length: number, bounds: BodyBounds): void {
    const [min, max] = bounds;
    if (length < min || length > max) {
        const expected = min === max ? `${min}` : `${min}..${max}`;
        throw new Error(
            `CIP-0206: alg ${hex4(spec.algId)} (${spec.scheme}) kind 0x${kind.toString(16).padStart(2, "0")} body must be ${expected} byte(s), got ${length}`,
        );
    }
}

/**
 * Encode one CIP-0206 versioned object: version(0x01) || algId(u16 BE) || kind(u8) || body.
 * Throws when the alg is unassigned, the kind is not allowed for the alg, or the body
 * length is outside the table bounds.
 */
export function encodeObject(algId: number, kind: PqObjectKind | number, body: Uint8Array): Uint8Array {
    if (!Number.isInteger(algId) || algId < 0 || algId > 0xffff) {
        throw new Error(`CIP-0206: alg id out of uint16 range: ${algId}`);
    }
    if (!Number.isInteger(kind) || kind < 0 || kind > 0xff) {
        throw new Error(`CIP-0206: kind out of uint8 range: ${kind}`);
    }
    const spec = requireAlg(algId);
    const bounds = requireBounds(spec, kind);
    checkBodyLength(spec, kind as PqObjectKind, body.length, bounds);

    const out = new Uint8Array(OBJECT_HEADER_SIZE + body.length);
    out[0] = OBJECT_VERSION;
    out[1] = (algId >>> 8) & 0xff;
    out[2] = algId & 0xff;
    out[3] = kind;
    out.set(body, OBJECT_HEADER_SIZE);
    return out;
}

/**
 * Decode and strictly validate one CIP-0206 object. Malformed input throws
 * (never returns a false-y object).
 */
export function decodeObject(bytes: Uint8Array): PqObject {
    if (bytes.length < OBJECT_HEADER_SIZE) {
        throw new Error(
            `CIP-0206: object shorter than its ${OBJECT_HEADER_SIZE}-byte header (${bytes.length} byte(s))`,
        );
    }
    const version = bytes[0];
    if (version !== OBJECT_VERSION) {
        throw new Error(`CIP-0206: unsupported version 0x${version.toString(16).padStart(2, "0")} (expected 0x01)`);
    }
    const algId = (bytes[1] << 8) | bytes[2];
    const kind = bytes[3];
    const spec = requireAlg(algId);
    const bounds = requireBounds(spec, kind);
    const bodyLength = bytes.length - OBJECT_HEADER_SIZE;
    checkBodyLength(spec, kind as PqObjectKind, bodyLength, bounds);

    return {
        version,
        algId,
        kind: kind as PqObjectKind,
        body: bytes.subarray(OBJECT_HEADER_SIZE),
    };
}

/** Decode and additionally require an expected alg id (and optionally an expected kind). */
export function decodeAs(bytes: Uint8Array, expectedAlgId: number, expectedKind?: PqObjectKind | number): PqObject {
    const obj = decodeObject(bytes);
    if (obj.algId !== expectedAlgId) {
        throw new Error(
            `CIP-0206: expected alg ${hex4(expectedAlgId)}, got ${hex4(obj.algId)}`,
        );
    }
    if (expectedKind !== undefined && obj.kind !== expectedKind) {
        throw new Error(
            `CIP-0206: expected kind 0x${expectedKind.toString(16).padStart(2, "0")}, got 0x${obj.kind.toString(16).padStart(2, "0")}`,
        );
    }
    return obj;
}

function tryDecode(bytes: Uint8Array): PqObject | null {
    try {
        return decodeObject(bytes);
    } catch {
        return null;
    }
}

/** True when bytes are a well-formed CIP-0206 object. */
export function isObject(bytes: Uint8Array): boolean {
    return tryDecode(bytes) !== null;
}

/** True when bytes are a well-formed signature object (kind 0x02). */
export function isSignatureObject(bytes: Uint8Array): boolean {
    const obj = tryDecode(bytes);
    return obj !== null && obj.kind === OBJ_KIND.SIGNATURE;
}

/** True when bytes are a well-formed public-key object (kind 0x01). */
export function isSignaturePublicKeyObject(bytes: Uint8Array): boolean {
    const obj = tryDecode(bytes);
    return obj !== null && obj.kind === OBJ_KIND.PUBLIC_KEY;
}

/** True when bytes are a well-formed KES signature object (kind 0x02, KES alg id). */
export function isKESSignatureObject(bytes: Uint8Array): boolean {
    const obj = tryDecode(bytes);
    return obj !== null && obj.kind === OBJ_KIND.SIGNATURE && KES_ALG_IDS.includes(obj.algId);
}
