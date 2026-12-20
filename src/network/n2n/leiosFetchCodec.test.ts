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

describe("leios-fetch codec (w51 blueprint: tags 0..4, definite 8-byte bitmap chunks, #6.24 wrappers)", () => {
    test("MsgLeiosBlockTxsRequest encodes [3, point, definite map of 8-byte chunks] and round-trips", () => {
        const unsorted = new Map<number, bigint>([
            [64, 0x00ff000000000000n],
            [0, 0xff00000000000000n],
        ]);
        const encoded = encodeMsgBlockTxsRequest(point, unsorted);
        const hex = toHex(encoded);
        expect(hex).toBe(
            "8303" +
                "821930395820" +
                "01".repeat(32) +
                "a2" +
                "00" + "48ff00000000000000" +
                "1840" + "4800ff000000000000",
        );

        const decoded = decodeMsgBlockTxsRequest(encoded);
        expect(decoded.point.slot).toBe(12345);
        expect(toHex(decoded.point.hash)).toBe("01".repeat(32));
        expect(decoded.bitmaps).toEqual(bitmaps);
    });

    test("MsgLeiosBlockTxsRequest encodes a slot-0 point as [0, hash] (no origin form)", () => {
        const encoded = encodeMsgBlockTxsRequest({ slot: 0, hash }, new Map([[0, 1n]]));
        expect(toHex(encoded).slice(0, 12)).toBe("830382005820");
        expect(decodeMsgBlockTxsRequest(encoded).point).toEqual({ slot: 0, hash });
    });

    test("MsgLeiosBlockTxs encodes [4, [tx]] with #6.24 CBOR-in-CBOR txs", () => {
        const encoded = encodeMsgBlockTxs(txs);
        expect(toHex(encoded)).toBe("820482d81843820102d81843820304");
        const decoded = decodeMsgBlockTxs(encoded);
        expect(decoded.txs.map(toHex)).toEqual(["820102", "820304"]);
    });

    test("decodeMsgBlockTxs rejects the old prototype [3, …] and 4-element reply shapes", () => {
        // old MsgBlockTxs [3, tx_list]: tag 3 is now MsgLeiosBlockTxsRequest
        expect(() => decodeMsgBlockTxs(Uint8Array.from(Buffer.from("8203824382010243820304", "hex")))).toThrow(/expected message tag 4/);
        expect(() => decodeMsgBlockTxs(Uint8Array.from(Buffer.from("8404820102a0820102", "hex")))).toThrow();
        expect(() => decodeMsgBlockTxs(Uint8Array.from(Buffer.from("82048143820102", "hex")))).toThrow(/CBOR-in-CBOR/);
    });

    test("MsgLeiosBlockRequest encodes [1, point] and rejects an empty hash", () => {
        const encoded = encodeMsgBlockRequest(point);
        const hex = toHex(encoded);
        expect(hex.slice(0, 12)).toBe("820182193039");
        expect(hex.length).toBe(80); // 82 01 82 193039 5820 + 32 hash bytes
        expect(decodeMsgBlockRequest(encoded)).toEqual({ point });
        expect(toHex(decodeMsgBlockRequest(encodeMsgBlockRequest(point)).point.hash)).toBe(toHex(hash));

        expect(() => encodeMsgBlockRequest({ slot: 0, hash: new Uint8Array() })).toThrow(/32 bytes/);
    });

    test("MsgLeiosBlock encodes [2, #6.24(manifest)] and round-trips; manifest stays byte-identical", () => {
        const manifest = new Uint8Array([0x82, 0x01, 0x02]);
        const encoded = encodeMsgBlock(manifest);
        expect(toHex(encoded)).toBe("8202d81843820102");
        expect(decodeMsgBlock(encoded)).toEqual({ manifestRaw: manifest });

        // an indefinite outer array is still a valid CBOR array of 2 elements
        const indef = Uint8Array.from(Buffer.from("9f02d81843820102ff", "hex"));
        expect(decodeMsgBlock(indef)).toEqual({ manifestRaw: manifest });
    });

    test("MsgLeiosBlockRequest / MsgLeiosBlock reject wrong tags, old shapes, extra elements and trailing bytes", () => {
        expect(() => decodeMsgBlockRequest(Uint8Array.from(Buffer.from("8202820102", "hex")))).toThrow();
        expect(() => decodeMsgBlockRequest(Uint8Array.from(Buffer.from("8100", "hex")))).toThrow();
        expect(() => encodeMsgBlock(new Uint8Array(0))).toThrow();
        expect(() => encodeMsgBlock(manifestTrailing())).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("8202820102", "hex")))).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("8201", "hex")))).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("8302d81843820102", "hex")))).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("8202d81843820102ff", "hex")))).toThrow();
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("9f02d81843820102", "hex")))).toThrow();
        // old embedded-raw manifest shape [1, raw]
        expect(() => decodeMsgBlock(Uint8Array.from(Buffer.from("8201820102", "hex")))).toThrow();
    });
});
