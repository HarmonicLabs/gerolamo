/**
 * N2N leios-fetch (protocol 19) wire codec for BlockTxsRequest / BlockTxs.
 * Wire contracts: ref-gouroboros/protocol/leiosfetch/messages.go:143-280 and
 * ref-dingo/ouroboros/tests_test.go:2582-2607. See docs/leios-eb-fetch.md.
 */
import { Cbor, CborArray, CborBytes, CborMap, CborUInt, type CborObj } from "@harmoniclabs/cbor";

export const LEIOS_FETCH_PROTOCOL_ID = 19;
export const LEIOS_FETCH_PROTOCOL_NAME = "leios-fetch";

/** pcommon.Point: definite-length `[]` for origin or `[slot, hash]` with a 32-byte hash. */
export interface LeiosPoint {
    slot: number;
    hash: Uint8Array;
}

/** 16-bit window offset -> 64-bit MSB-first transaction bitmap. */
export type LeiosBitmaps = ReadonlyMap<number, bigint>;

export interface MsgBlockTxsRequest {
    point: LeiosPoint;
    bitmaps: Map<number, bigint>;
}

export interface MsgBlockTxs {
    txs: Uint8Array[];
    /** Set only for the prototype `[3, point, bitmaps, tx_list]` reply shape. */
    point?: LeiosPoint;
    bitmaps?: Map<number, bigint>;
}

function asUint(o: CborObj, what: string): bigint {
    if (!(o instanceof CborUInt)) throw new Error(`leios-fetch: ${what}: expected uint`);
    return o.num;
}

function parseMessage(bytes: Uint8Array, what: string): CborArray {
    let parsed: { parsed: CborObj; offset: number };
    try {
        parsed = Cbor.parseWithOffset(bytes);
    } catch (e) {
        throw new Error(`leios-fetch: ${what}: malformed CBOR: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (parsed.offset !== bytes.length) throw new Error(`leios-fetch: ${what}: trailing CBOR bytes`);
    if (!(parsed.parsed instanceof CborArray)) throw new Error(`leios-fetch: ${what}: expected array`);
    return parsed.parsed;
}

function requireTag(msg: CborArray, tag: bigint, what: string): void {
    if (msg.array[0] instanceof CborUInt && msg.array[0].num === tag) return;
    throw new Error(`leios-fetch: ${what}: expected message tag ${tag}`);
}

function pointCbor(p: LeiosPoint): CborArray {
    if (p.slot === 0 && p.hash.length === 0) return new CborArray([]);
    if (!Number.isSafeInteger(p.slot) || p.slot < 0) throw new Error("leios-fetch: point slot must be a non-negative integer");
    if (p.hash.length !== 32) throw new Error(`leios-fetch: point hash must be 32 bytes, got ${p.hash.length}`);
    return new CborArray([new CborUInt(BigInt(p.slot)), new CborBytes(p.hash)]);
}

function decodePoint(o: CborObj): LeiosPoint {
    if (!(o instanceof CborArray) || o.indefinite) throw new Error("leios-fetch: point must be a definite-length array");
    if (o.array.length === 0) return { slot: 0, hash: new Uint8Array() };
    if (o.array.length !== 2) throw new Error(`leios-fetch: point must have 0 or 2 elements, got ${o.array.length}`);
    const slot = Number(asUint(o.array[0], "point slot"));
    if (!Number.isSafeInteger(slot) || slot < 0) throw new Error("leios-fetch: point slot out of safe integer range");
    const hash = o.array[1];
    if (!(hash instanceof CborBytes) || hash.bytes.length !== 32) {
        throw new Error("leios-fetch: point hash must be a 32-byte CBOR byte string");
    }
    return { slot, hash: hash.bytes };
}

function bitmapsCbor(bitmaps: LeiosBitmaps): CborMap {
    const entries = [...bitmaps.entries()].sort((a, b) => a[0] - b[0]);
    const mapEntries = entries.map(([offset, value]) => {
        if (!Number.isInteger(offset) || offset < 0 || offset > 0xffff) {
            throw new Error(`leios-fetch: bitmap offset ${offset} is not a uint16`);
        }
        if (value < 0n || value >= (1n << 64n)) {
            throw new Error(`leios-fetch: bitmap value ${value} is not a uint64`);
        }
        return { k: new CborUInt(BigInt(offset)), v: new CborUInt(value) };
    });
    // The IOG prototype relay rejects a definite-length map and resets the connection.
    return new CborMap(mapEntries, { indefinite: true });
}

function decodeBitmaps(o: CborObj): Map<number, bigint> {
    if (!(o instanceof CborMap)) throw new Error("leios-fetch: bitmaps must be a CBOR map");
    const out = new Map<number, bigint>();
    for (const { k, v } of o.map) {
        const offset = asUint(k, "bitmap offset");
        if (offset > 0xffffn) throw new Error(`leios-fetch: bitmap offset ${offset} is not a uint16`);
        const value = asUint(v, "bitmap value");
        if (value >= (1n << 64n)) throw new Error(`leios-fetch: bitmap value ${value} is not a uint64`);
        out.set(Number(offset), value);
    }
    return out;
}

function txsCbor(txs: readonly Uint8Array[]): CborArray {
    // Each transaction is CBOR-in-CBOR: its CBOR bytes wrapped in a byte string.
    return new CborArray(txs.map((tx) => new CborBytes(tx)));
}

function decodeTxs(o: CborObj): Uint8Array[] {
    if (!(o instanceof CborArray)) throw new Error("leios-fetch: tx_list must be a CBOR array");
    return o.array.map((item, i) => {
        if (!(item instanceof CborBytes)) {
            throw new Error(`leios-fetch: tx_list[${i}] must be a CBOR byte string`);
        }
        return item.bytes;
    });
}

/** MsgBlockTxsRequest = [2, point, indefinite bitmaps map] */
export function encodeMsgBlockTxsRequest(point: LeiosPoint, bitmaps: LeiosBitmaps): Uint8Array {
    return Cbor.encode(new CborArray([new CborUInt(2n), pointCbor(point), bitmapsCbor(bitmaps)]));
}

export function decodeMsgBlockTxsRequest(bytes: Uint8Array): MsgBlockTxsRequest {
    const msg = parseMessage(bytes, "msgBlockTxsRequest");
    requireTag(msg, 2n, "msgBlockTxsRequest");
    if (msg.array.length !== 3) {
        throw new Error(`leios-fetch: msgBlockTxsRequest: expected 3 elements, got ${msg.array.length}`);
    }
    return { point: decodePoint(msg.array[1]), bitmaps: decodeBitmaps(msg.array[2]) };
}

/** Dingo reply shape: MsgBlockTxs = [3, tx_list] */
export function encodeMsgBlockTxs(txs: readonly Uint8Array[]): Uint8Array {
    return Cbor.encode(new CborArray([new CborUInt(3n), txsCbor(txs)]));
}

/** Prototype reply shape: MsgBlockTxs = [3, point, bitmaps, tx_list] */
export function encodeMsgBlockTxsFull(
    point: LeiosPoint,
    bitmaps: LeiosBitmaps,
    txs: readonly Uint8Array[],
): Uint8Array {
    return Cbor.encode(new CborArray([new CborUInt(3n), pointCbor(point), bitmapsCbor(bitmaps), txsCbor(txs)]));
}

/** Accepts both reply shapes: `[3, tx_list]` (dingo) and `[3, point, bitmaps, tx_list]` (prototype). */
export function decodeMsgBlockTxs(bytes: Uint8Array): MsgBlockTxs {
    const msg = parseMessage(bytes, "msgBlockTxs");
    requireTag(msg, 3n, "msgBlockTxs");
    if (msg.array.length === 2) return { txs: decodeTxs(msg.array[1]) };
    if (msg.array.length === 4) {
        return {
            point: decodePoint(msg.array[1]),
            bitmaps: decodeBitmaps(msg.array[2]),
            txs: decodeTxs(msg.array[3]),
        };
    }
    throw new Error(`leios-fetch: msgBlockTxs: expected 2 or 4 elements, got ${msg.array.length}`);
}

/** MsgBlockRequest = [0, point] — ask a leios-fetch peer for the EB manifest at `point`. */
export function encodeMsgBlockRequest(point: LeiosPoint): Uint8Array {
    return Cbor.encode(new CborArray([new CborUInt(0n), pointCbor(point)]));
}

export interface MsgBlockRequestMsg {
    point: LeiosPoint;
}

export function decodeMsgBlockRequest(bytes: Uint8Array): MsgBlockRequestMsg {
    const msg = parseMessage(bytes, "msgBlockRequest");
    requireTag(msg, 0n, "msgBlockRequest");
    if (msg.array.length !== 2) {
        throw new Error(`leios-fetch: msgBlockRequest: expected 2 elements, got ${msg.array.length}`);
    }
    return { point: decodePoint(msg.array[1]) };
}

/**
 * MsgBlock = [1, <manifest raw CBOR>] — the manifest is embedded raw CBOR, not a
 * byte string (gouroboros `NewMsgBlock(cbor.RawMessage)`).
 */
export function encodeMsgBlock(manifestRaw: Uint8Array): Uint8Array {
    if (manifestRaw.length === 0) throw new Error("leios-fetch: msgBlock: manifest is empty");
    const parsed = Cbor.parseWithOffset(manifestRaw);
    if (parsed.offset !== manifestRaw.length) throw new Error("leios-fetch: msgBlock: manifest has trailing CBOR bytes");
    const out = new Uint8Array(2 + manifestRaw.length);
    out[0] = 0x82; // definite 2-element array
    out[1] = 0x01; // message tag MsgBlock
    out.set(manifestRaw, 2);
    return out;
}

export interface MsgBlockMsg {
    manifestRaw: Uint8Array;
}

export function decodeMsgBlock(bytes: Uint8Array): MsgBlockMsg {
    if (bytes.length < 3) throw new Error("leios-fetch: msgBlock: too short");
    const indefinite = bytes[0] === 0x9f;
    if (bytes[0] !== 0x82 && !indefinite) {
        throw new Error(`leios-fetch: msgBlock: expected 2-element array, got head 0x${bytes[0].toString(16)}`);
    }
    if (bytes[1] !== 0x01) throw new Error("leios-fetch: msgBlock: expected message tag 1");
    const end = indefinite ? bytes.length - 1 : bytes.length;
    if (indefinite && bytes[end] !== 0xff) throw new Error("leios-fetch: msgBlock: missing indefinite-array break");
    const manifestRaw = bytes.subarray(2, end);
    if (manifestRaw.length === 0) throw new Error("leios-fetch: msgBlock: manifest is empty");
    const parsed = Cbor.parseWithOffset(manifestRaw);
    if (parsed.offset !== manifestRaw.length) throw new Error("leios-fetch: msgBlock: manifest has trailing CBOR bytes");
    return { manifestRaw };
}
