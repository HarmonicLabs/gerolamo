import { describe, expect, test } from "bun:test";
import { toHex } from "@harmoniclabs/uint8array-utils";
import {
    decodeMsgBlock,
    decodeMsgBlockRequest,
    decodeMsgBlockTxs,
    decodeMsgBlockTxsRequest,
    encodeMsgBlock,
    encodeMsgBlockRequest,
    encodeMsgBlockTxs,
    encodeMsgBlockTxsFull,
    encodeMsgBlockTxsRequest,
} from "./leiosFetchCodec";

const hash = new Uint8Array(32).fill(0x01);
const point = { slot: 12345, hash };
const bitmaps = new Map<number, bigint>([
    [0, 0xff00000000000000n],
    [64, 0x00ff000000000000n],
]);
const txs = [new Uint8Array([0x82, 0x01, 0x02]), new Uint8Array([0x82, 0x03, 0x04])];

function manifestTrailing(): Uint8Array {
    return Uint8Array.from(Buffer.from("820102ff", "hex"));
}

describe("leios-fetch codec", () => {
    test("MsgBlockTxsRequest encodes sorted indefinite bitmaps and round-trips", () => {
        // Encoding order is ascending even when the caller's map has 64 before 0.
        const unsorted = new Map<number, bigint>([
            [64, 0x00ff000000000000n],
            [0, 0xff00000000000000n],
        ]);
        const encoded = encodeMsgBlockTxsRequest(point, unsorted);
        const hex = toHex(encoded);
        expect(hex.startsWith("8302821930395820")).toBe(true);
        expect(hex.slice(80, 84)).toBe("bf00");
        expect(hex).toBe(
            "8302821930395820" +
                "01".repeat(32) +
                "bf001bff0000000000000018401b00ff000000000000ff",
        );

        const decoded = decodeMsgBlockTxsRequest(encoded);
        expect(decoded.point.slot).toBe(12345);
        expect(toHex(decoded.point.hash)).toBe("01".repeat(32));
        expect(decoded.bitmaps).toEqual(bitmaps);
    });

    test("MsgBlockTxsRequest encodes origin point as an empty definite array", () => {
        const encoded = encodeMsgBlockTxsRequest({ slot: 0, hash: new Uint8Array() }, new Map([[0, 1n]]));
        expect(toHex(encoded).slice(0, 6)).toBe("830280");
        expect(decodeMsgBlockTxsRequest(encoded).point).toEqual({ slot: 0, hash: new Uint8Array() });
    });

    test("MsgBlockTxs accepts the dingo [3, tx_list] reply shape", () => {
        const encoded = encodeMsgBlockTxs(txs);
        expect(toHex(encoded)).toBe("8203824382010243820304");
        const decoded = decodeMsgBlockTxs(encoded);
        expect(decoded.point).toBeUndefined();
        expect(decoded.bitmaps).toBeUndefined();
        expect(decoded.txs.map(toHex)).toEqual(["820102", "820304"]);
    });

    test("MsgBlockTxs accepts the prototype [3, point, bitmaps, tx_list] reply shape", () => {
        const encoded = encodeMsgBlockTxsFull(point, bitmaps, txs);
        const hex = toHex(encoded);
        expect(hex.startsWith("8403821930395820")).toBe(true);
        // Outer array+tag (2 bytes) + point (38 bytes) = 40 bytes; bitmaps start with 0xbf here.
        expect(hex.slice(80, 84)).toBe("bf00");
        expect(hex.endsWith("ff824382010243820304")).toBe(true);

        const decoded = decodeMsgBlockTxs(encoded);
        expect(decoded.point).toEqual(point);
        expect(decoded.bitmaps).toEqual(bitmaps);
        expect(decoded.txs.map(toHex)).toEqual(["820102", "820304"]);
    });

    test("decodeMsgBlockTxs accepts an indefinite tx_list array", () => {
        // [3, 9f 43 820102 ff]
        const bytes = new Uint8Array([0x82, 0x03, 0x9f, 0x43, 0x82, 0x01, 0x02, 0xff]);
        expect(decodeMsgBlockTxs(bytes).txs.map(toHex)).toEqual(["820102"]);
    });

    test("rejects a request-shaped message as a reply", () => {
        const encoded = encodeMsgBlockTxsRequest(point, bitmaps);
        expect(() => decodeMsgBlockTxs(encoded)).toThrow(/expected message tag 3/);
    });
    test("MsgBlockRequest encodes [0, point] and round-trips; origin is []", () => {
        const encoded = encodeMsgBlockRequest(point);
        const hex = toHex(encoded);
        expect(hex.startsWith("820082193039582001")).toBe(true);
        expect(hex.length).toBe(80); // 82 00 82 193039 5820 + 32 bytes
        expect(decodeMsgBlockRequest(encoded)).toEqual({ point });
        expect(toHex(decodeMsgBlockRequest(encodeMsgBlockRequest(point)).point.hash)).toBe(toHex(hash));

        const origin = encodeMsgBlockRequest({ slot: 0, hash: new Uint8Array() });
        expect(toHex(origin)).toBe("820080");
        expect(decodeMsgBlockRequest(origin)).toEqual({ point: { slot: 0, hash: new Uint8Array() } });
    });
    test("MsgBlock encodes [1, raw manifest] with the manifest embedded, not byte-wrapped", () => {
        const manifest = new Uint8Array([0x82, 0x01, 0x02]);
        const encoded = encodeMsgBlock(manifest);
        expect(toHex(encoded)).toBe("8201820102");
        expect(decodeMsgBlock(encoded)).toEqual({ manifestRaw: manifest });

        const indef = Uint8Array.from(Buffer.from("9f01820102ff", "hex"));
        expect(decodeMsgBlock(indef)).toEqual({ manifestRaw: manifest });
    });
    test("MsgBlockRequest / MsgBlock reject wrong tags, extra elements and trailing bytes", () => {
        expect(() => decodeMsgBlockRequest(Uint8Array.from(Buffer.from("8202820102", "hex")))).toThrow();
        expect(() => decodeMsgBlockRequest(Uint8Array.from(Buffer.from("8100", "hex")))).toThrow();
        expect(() => encodeMsgBlock(new Uint8Array(0))).toThrow();
        expect(() => encodeMsgBlock(manifestTrailing())).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("8202820102", "hex")))).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("8201", "hex")))).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("830101820102", "hex")))).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("8201820102ff", "hex")))).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("9f01820102", "hex")))).toThrow();
    });
});
