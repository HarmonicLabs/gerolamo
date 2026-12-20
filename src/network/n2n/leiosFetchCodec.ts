/**
 * N2N leios-fetch (protocol 19) wire codec — cardano-blueprint / CIP-0164 messages as
 * served by the current (2026w51) node: MsgDone [0], MsgLeiosBlockRequest [1, point],
 * MsgLeiosBlock [2, #6.24(bytes .cbor eb_references)], MsgLeiosBlockTxsRequest
 * [3, point, { uint16 => bytes .size 8 }], MsgLeiosBlockTxs [4, [ #6.24(bytes .cbor tx) ]].
 * The older prototype tags (0=BlockRequest, 1=Block raw embedded manifest, 2/3 Txs,
 * indefinite bitmaps with uint64 values) are rejected by w51 nodes: [0, point] now
 * decodes as MsgDone with an extra element and the peer resets the connection.
 */
import { Cbor, CborArray, CborBytes, CborMap, CborTag, CborUInt, type CborObj } from "@harmoniclabs/cbor";

export const LEIOS_FETCH_PROTOCOL_ID = 19;
export const LEIOS_FETCH_PROTOCOL_NAME = "leios-fetch";

/** Point = [slot, eb_hash]; 32-byte hash. */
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
    if (!Number.isSafeInteger(p.slot) || p.slot < 0) throw new Error("leios-fetch: point slot must be a non-negative integer");
    if (p.hash.length !== 32) throw new Error(`leios-fetch: point hash must be 32 bytes, got ${p.hash.length}`);
    return new CborArray([new CborUInt(BigInt(p.slot)), new CborBytes(p.hash)]);
}

function decodePoint(o: CborObj): LeiosPoint {
    if (!(o instanceof CborArray) || o.indefinite) throw new Error("leios-fetch: point must be a definite-length array");
    if (o.array.length !== 2) throw new Error(`leios-fetch: point must have 2 elements, got ${o.array.length}`);
    const slot = Number(asUint(o.array[0], "point slot"));
    if (!Number.isSafeInteger(slot) || slot < 0) throw new Error("leios-fetch: point slot out of safe integer range");
    const hash = o.array[1];
    if (!(hash instanceof CborBytes) || hash.bytes.length !== 32) {
        throw new Error("leios-fetch: point hash must be a 32-byte CBOR byte string");
    }
    return { slot, hash: hash.bytes };
}

function bitmapBytes(value: bigint): Uint8Array {
    if (value <= 0n || value >= (1n << 64n)) throw new Error(`leios-fetch: bitmap value ${value} is not a non-zero uint64`);
    const out = new Uint8Array(8);
    let v = value;
    for (let i = 7; i >= 0; i--) {
        out[i] = Number(v & 0xffn);
        v >>= 8n;
    }
    return out;
}

function bytesToBitmap(b: Uint8Array): bigint {
    let v = 0n;
    for (const x of b) v = (v << 8n) | BigInt(x);
    return v;
}

/** `{ uint16 => bytes .size 8 }`: definite map, strictly ascending offsets, non-zero chunks. */
function bitmapsCbor(bitmaps: LeiosBitmaps): CborMap {
    if (bitmaps.size === 0) throw new Error("leios-fetch: bitmaps must name at least one transaction offset");
    const entries = [...bitmaps.entries()].sort((a, b) => a[0] - b[0]);
    const mapEntries = entries.map(([offset, value], i) => {
        if (!Number.isInteger(offset) || offset < 0 || offset > 0xffff) {
            throw new Error(`leios-fetch: bitmap offset ${offset} is not a uint16`);
        }
        if (i > 0 && offset === entries[i - 1]![0]) throw new Error("leios-fetch: bitmap offsets must be strictly ascending");
        return { k: new CborUInt(BigInt(offset)), v: new CborBytes(bitmapBytes(value)) };
    });
    return new CborMap(mapEntries);
}

function decodeBitmaps(o: CborObj): Map<number, bigint> {
    if (!(o instanceof CborMap)) throw new Error("leios-fetch: bitmaps must be a CBOR map");
    const out = new Map<number, bigint>();
    let prev = -1;
    for (const { k, v } of o.map) {
        const offset = Number(asUint(k, "bitmap offset"));
        if (offset > 0xffff) throw new Error(`leios-fetch: bitmap offset ${offset} is not a uint16`);
        if (offset <= prev) throw new Error("leios-fetch: bitmap offsets must be strictly ascending");
        prev = offset;
        if (!(v instanceof CborBytes) || v.bytes.length !== 8) {
            throw new Error("leios-fetch: bitmap value must be an 8-byte CBOR byte string");
        }
        const value = bytesToBitmap(v.bytes);
        if (value === 0n) throw new Error("leios-fetch: bitmap value must be non-zero");
        out.set(offset, value);
    }
    return out;
}

function tag24(raw: Uint8Array, what: string): CborTag {
    if (raw.length === 0) throw new Error(`leios-fetch: ${what}: empty CBOR-in-CBOR payload`);
    return new CborTag(24, new CborBytes(raw));
}

function unwrapTag24(o: CborObj, what: string): Uint8Array {
    if (!(o instanceof CborTag) || o.tag !== 24n || !(o.data instanceof CborBytes)) {
        throw new Error(`leios-fetch: ${what}: expected CBOR-in-CBOR (#6.24 byte string)`);
    }
    const bytes = o.data.bytes;
    if (bytes.length === 0) throw new Error(`leios-fetch: ${what}: empty CBOR-in-CBOR payload`);
    return bytes;
}

/** MsgLeiosBlockTxsRequest = [3, point, txs_bitmap] */
export function encodeMsgBlockTxsRequest(point: LeiosPoint, bitmaps: LeiosBitmaps): Uint8Array {
    return Cbor.encode(new CborArray([new CborUInt(3n), pointCbor(point), bitmapsCbor(bitmaps)]));
}

export function decodeMsgBlockTxsRequest(bytes: Uint8Array): MsgBlockTxsRequest {
    const msg = parseMessage(bytes, "msgBlockTxsRequest");
    requireTag(msg, 3n, "msgBlockTxsRequest");
    if (msg.array.length !== 3) {
        throw new Error(`leios-fetch: msgBlockTxsRequest: expected 3 elements, got ${msg.array.length}`);
    }
    return { point: decodePoint(msg.array[1]), bitmaps: decodeBitmaps(msg.array[2]) };
}

/** MsgLeiosBlockTxs = [4, [tx, ...]] with each tx as #6.24(bytes .cbor tx). */
export function encodeMsgBlockTxs(txs: readonly Uint8Array[]): Uint8Array {
    if (txs.length === 0) throw new Error("leios-fetch: msgBlockTxs: tx list must be non-empty");
    return Cbor.encode(new CborArray([new CborUInt(4n), new CborArray(txs.map((tx, i) => tag24(tx, `tx[${i}]`)))]));
}

export function decodeMsgBlockTxs(bytes: Uint8Array): MsgBlockTxs {
    const msg = parseMessage(bytes, "msgBlockTxs");
    requireTag(msg, 4n, "msgBlockTxs");
    if (msg.array.length !== 2) {
        throw new Error(`leios-fetch: msgBlockTxs: expected 2 elements, got ${msg.array.length}`);
    }
    const list = msg.array[1];
    if (!(list instanceof CborArray)) throw new Error("leios-fetch: msgBlockTxs: tx list must be a CBOR array");
    return { txs: list.array.map((item, i) => unwrapTag24(item, `tx[${i}]`)) };
}

/** MsgLeiosBlockRequest = [1, point] — ask a leios-fetch peer for the EB manifest at `point`. */
export function encodeMsgBlockRequest(point: LeiosPoint): Uint8Array {
    return Cbor.encode(new CborArray([new CborUInt(1n), pointCbor(point)]));
}

export interface MsgBlockRequestMsg {
    point: LeiosPoint;
}

export function decodeMsgBlockRequest(bytes: Uint8Array): MsgBlockRequestMsg {
    const msg = parseMessage(bytes, "msgBlockRequest");
    requireTag(msg, 1n, "msgBlockRequest");
    if (msg.array.length !== 2) {
        throw new Error(`leios-fetch: msgBlockRequest: expected 2 elements, got ${msg.array.length}`);
    }
    return { point: decodePoint(msg.array[1]) };
}

/** MsgLeiosBlock = [2, #6.24(bytes .cbor eb_references)] — manifest CBOR-in-CBOR. */
export function encodeMsgBlock(manifestRaw: Uint8Array): Uint8Array {
    if (manifestRaw.length === 0) throw new Error("leios-fetch: msgBlock: manifest is empty");
    const parsed = Cbor.parseWithOffset(manifestRaw);
    if (parsed.offset !== manifestRaw.length) throw new Error("leios-fetch: msgBlock: manifest has trailing CBOR bytes");
    return Cbor.encode(new CborArray([new CborUInt(2n), tag24(manifestRaw, "msgBlock manifest")]));
}

export interface MsgBlockMsg {
    manifestRaw: Uint8Array;
}

export function decodeMsgBlock(bytes: Uint8Array): MsgBlockMsg {
    const msg = parseMessage(bytes, "msgBlock");
    requireTag(msg, 2n, "msgBlock");
    if (msg.array.length !== 2) {
        throw new Error(`leios-fetch: msgBlock: expected 2 elements, got ${msg.array.length}`);
    }
    const manifestRaw = unwrapTag24(msg.array[1], "msgBlock manifest");
    const parsed = Cbor.parseWithOffset(manifestRaw);
    if (parsed.offset !== manifestRaw.length) throw new Error("leios-fetch: msgBlock: manifest has trailing CBOR bytes");
    return { manifestRaw };
}
