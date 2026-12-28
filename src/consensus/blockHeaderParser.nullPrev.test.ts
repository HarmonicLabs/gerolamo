import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { Cbor, CborArray, CborBytes, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { MultiEraBlock } from "@harmoniclabs/cardano-ledger-ts";
import { BlockFetchBlock } from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { fromHex, toHex } from "@harmoniclabs/uint8array-utils";
import { blockFetchHeaderIdentity, blockParser, headerParser, nullPrevHashOffset } from "./blockHeaderParser";
import vector from "../conformance/__vectors__/consensus/intersect_origin_one_rollforward.json";

/** The ChainSync MsgRollForward carrying `header` (Conway: header era index 6). */
const rollForward = (header: Uint8Array) => Cbor.encode(new CborArray([
    new CborUInt(2), new CborArray([new CborUInt(6), new CborTag(24, new CborBytes(header))]),
    new CborArray([new CborArray([new CborUInt(3), new CborBytes(new Uint8Array(32))]), new CborUInt(1)]),
]));

describe("headerParser: Conway header with a null prev_hash (bug 402)", () => {
    // block 0 of the captured devnet (ouroboros-mock intersect_origin_one_rollforward): the first
    // block of a chain that starts in Conway has `prev_hash = null`, which ledger-ts 0.5.13's
    // Babbage/Conway header decoders rejected ("invalid cbor for ConwayHeaderBody")
    const raw = Uint8Array.from(Buffer.from(vector.capture.peers[0]!.served[1]!.header_cbor!, "hex"));

    test("finds the null and parses the header with the original hash, slot and no parent", async () => {
        expect(nullPrevHashOffset(raw)).toBe(4); // 82 8a 00 02 | f6
        const p = (await headerParser(rollForward(raw)))!;
        expect(p.slot).toBe(2n);
        expect(p.prevHashHex).toBeNull();
        expect(toHex(p.blockHeaderHash)).toBe(toHex(blake2b_256(raw)));
        expect(p.rawHeaderBytes).toEqual(raw);
    });

    test("the KES-signed body bytes re-encode to the original (the null comes back as f6)", async () => {
        const p = (await headerParser(rollForward(raw)))!;
        const body = (p.multiEraHeader.header as any).body.toCborBytes() as Uint8Array;
        const original = Cbor.parseLazy(raw) as any;
        expect(toHex(body)).toBe(toHex(original.array[0]));
    });

    test("headers with a parent are untouched", () => {
        const withParent = Uint8Array.from(Buffer.from(vector.capture.peers[0]!.served[1]!.header_cbor!, "hex"));
        withParent[4] = 0x40; // prev_hash = h'' instead of null: not the null case
        expect(nullPrevHashOffset(withParent)).toBe(-1);
    });
});

// The saved Musashi genesis block (blockNo 0, slot 41): its Conway header body carries `prev_hash = null`.
const block41 = fromHex(
    readFileSync(new URL("./__fixtures__/musashi-block-41.hex", import.meta.url), "utf8").trim(),
);

describe("blockParser: Conway block 0 with a null prev_hash (Musashi slot 41)", () => {
    test("decodes the header body through the ledger-ts block path with no parent hash", async () => {
        expect(toHex(blockFetchHeaderIdentity(block41).hash))
            .toBe("36e11924661020acc39f0314b8e2e9d8e51a9e921f1395dbfeb2b211a31fa585");

        const parsed = (await blockParser(new BlockFetchBlock({ blockData: block41 })))!;
        expect(parsed).toBeInstanceOf(MultiEraBlock);
        expect(parsed.era).toBe(7);
        expect((parsed.block.header as any).body.slot).toBe(41n);
        expect((parsed.block.header as any).body.blockNumber).toBe(0n);
        expect((parsed.block.header as any).body.prevHash).toBeUndefined();
        expect(toHex((parsed.block.header as any).toCborBytes()))
            .toBe(toHex((MultiEraBlock.fromCbor(block41).block.header as any).toCborBytes()));
    });
});
