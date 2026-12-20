import { expect, test } from "bun:test";
import { Cbor, CborArray, CborMap, CborUInt } from "@harmoniclabs/cbor";
import { HandshakeClient, HandshakeProposeVersion } from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { buildN2NProposeTable } from "./proposeVersionTable";

test("NtN propose table offers v7..16 with per-version version-data shapes", () => {
    const table = buildN2NProposeTable({ networkMagic: 164, initiatorOnlyDiffusionMode: true, peerSharing: true, query: false });
    expect(Object.keys(table).map(Number).sort((a, b) => a - b)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

    const msg = new HandshakeProposeVersion({ versionTable: table as any }, true);
    const parsed = Cbor.parse(msg.toCbor()) as CborArray;
    const versions = parsed.array[1] as CborMap;
    const lenOf = (v: number) => {
        const entry = versions.map.find(({ k }) => k instanceof CborUInt && Number(k.num) === v);
        return (entry?.v as CborArray).array.length;
    };
    expect(lenOf(7)).toBe(2);
    expect(lenOf(10)).toBe(2);
    expect(lenOf(14)).toBe(4);
    expect(lenOf(15)).toBe(4);
    expect(lenOf(16)).toBe(5);

    // The v16 data ends with perasSupport = false: [164, true, 1, false, false].
    const v16 = versions.map.find(({ k }) => k instanceof CborUInt && Number(k.num) === 16)!.v as CborArray;
    expect(Buffer.from(Cbor.encode(v16)).toString("hex")).toBe("8518a4f501f4f4");
});

test("HandshakeClient.propose sends the custom table (the patched normalizer accepts it)", () => {
    const table = buildN2NProposeTable({ networkMagic: 164, initiatorOnlyDiffusionMode: true, peerSharing: true, query: false });
    const sent: Uint8Array[] = [];
    const fakeMux: any = {
        isN2N: true,
        send: (payload: Uint8Array) => sent.push(payload),
        on: () => {},
        off: () => {},
    };
    const fakeClient: any = { mplexer: fakeMux, on: () => {}, off: () => {} };
    // propose's Promise never settles here (no reply); the message is sent synchronously.
    HandshakeClient.prototype.propose.call(fakeClient, table as any, {});
    expect(sent.length).toBe(1);
    const msg = Cbor.parse(sent[0]!) as CborArray;
    const map = msg.array[1] as CborMap;
    const entry16 = map.map.find(({ k }) => k instanceof CborUInt && Number(k.num) === 16);
    expect((entry16!.v as CborArray).array.length).toBe(5);
});

