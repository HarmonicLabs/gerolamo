import { afterAll, describe, expect, test } from "bun:test";
import { Cbor, CborArray, CborBytes, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_256 } from "@harmoniclabs/crypto";
import type { BlockRecord, BlockStore } from "../../../storage/blockStore";
import { configureBlockStoreMode, setNodeBlockStore } from "../../../storage/nodeBlockStore";
import { praosNonceValue } from "../../../utils/nonceEvolver";
import { epochStartSlot, answerConwayQuery } from "./queries";
import type { LsqView } from "./view";

const H = (n: number) => new Uint8Array(32).fill(n);

function blockBytes(slot: number, blockNo: number, prev: Uint8Array, vrfOutput: Uint8Array): Uint8Array {
    const headerBody = new CborArray([
        new CborUInt(BigInt(blockNo)), new CborUInt(BigInt(slot)), new CborBytes(prev),
        new CborBytes(new Uint8Array(32).fill(7)), new CborBytes(new Uint8Array(32).fill(8)),
        new CborArray([new CborBytes(vrfOutput), new CborBytes(new Uint8Array(80).fill(10))]),
    ]);
    const header = new CborArray([headerBody, new CborBytes(new Uint8Array(0))]);
    return Uint8Array.from(Cbor.encode(new CborArray([new CborUInt(6n), new CborArray([header, new CborArray([])])])));
}

function rec(slot: number, blockNo: number, prev: Uint8Array, vrf: Uint8Array, hash: Uint8Array): BlockRecord {
    return { slot, hash, bytes: blockBytes(slot, blockNo, prev, vrf), headerOffset: 0, headerSize: 0, immutable: true };
}

afterAll(() => setNodeBlockStore(null));

describe("chainDepState after a Mithril snapshot import (issue #31)", () => {
    test("replays headers after startSlot, not from the epoch's first slot, and keeps startLabHex", async () => {
        configureBlockStoreMode("primary");
        const E = 170; // preprod Conway
        const start = epochStartSlot("preprod", E);
        const snapshot = start + 1000;
        const preSnap = rec(start + 100, 1, H(0), H(0x11), H(0x31));
        const snapBlock = rec(snapshot, 2, preSnap.hash, H(0x12), H(0x32));
        const tipBlock = rec(snapshot + 1000, 3, snapBlock.hash, H(0x99), H(0x33));

        const fakeStore = {
            chunks: {
                async *iterate(from: number, to?: number) {
                    for (const b of [preSnap, snapBlock]) if (b.slot >= from && (to === undefined || b.slot <= to)) yield b;
                },
            },
            async immutableTip() { return { slot: snapBlock.slot, hash: snapBlock.hash }; },
            async byHash(h: Uint8Array) { return [preSnap, snapBlock, tipBlock].find((b) => Buffer.from(b.hash).equals(Buffer.from(h))); },
            volatileChain(tipHash: Uint8Array) { return Buffer.from(tipHash).equals(Buffer.from(tipBlock.hash)) ? [tipBlock] : []; },
        } as unknown as BlockStore;
        setNodeBlockStore(fakeStore);

        const startEtaV = H(0xaa), startEtaC = H(0xbb), lab = H(0xcc);
        const rows = new Map<number, any>([
            [E, { nonceHex: Buffer.from(H(0xdd)).toString("hex"), source: "local", evolvingHex: Buffer.from(startEtaV).toString("hex"), candidateHex: Buffer.from(startEtaC).toString("hex"), startEvolvingHex: Buffer.from(startEtaV).toString("hex"), startCandidateHex: Buffer.from(startEtaC).toString("hex"), startSlot: snapshot, startLabHex: Buffer.from(lab).toString("hex") }],
            [E - 1, { nonceHex: Buffer.from(H(0xee)).toString("hex"), source: "local", evolvingHex: null, candidateHex: null, startEvolvingHex: null, startCandidateHex: null, startSlot: null, startLabHex: null }],
        ]);
        const gov = { nonce: (epoch: number) => rows.get(epoch) ?? null };
        const stake = { s: { range: () => [] as Array<[Uint8Array, Uint8Array]> } };
        const view = {
            point: { slot: BigInt(tipBlock.slot), hash: Buffer.from(tipBlock.hash).toString("hex"), blockNo: 3n, era: 6 },
            stake, gov, utxo: null, atTip: true, volatileHashes: [], anchorKey: "test:snapshot",
        } as unknown as LsqView;

        const ans = await answerConwayQuery(view, { network: "preprod", magic: 1 }, [new CborUInt(13)]);
        const state = (Cbor.parse(ans) as CborArray).array[1] as CborArray;
        const arr = state.array;
        const nonce = (o: any) => (o instanceof CborArray && o.array.length === 2 ? Buffer.from((o.array[1] as CborBytes).bytes).toString("hex") : null);
        const concat = (a: Uint8Array, b: Uint8Array) => Uint8Array.from([...a, ...b]);
        // the snapshot state advanced only by tipBlock's VRF, not by the blocks before the snapshot
        const wantEta = blake2b_256(concat(startEtaV, blake2b_256(praosNonceValue(H(0x99)))));
        expect(nonce(arr[2])).toBe(Buffer.from(wantEta).toString("hex"));
        expect(nonce(arr[3])).toBe(Buffer.from(wantEta).toString("hex"));
        // the frozen previous-epoch lab nonce is the snapshot's, not derived from a pre-snapshot block
        expect(nonce(arr[7])).toBe(Buffer.from(lab).toString("hex"));
    });
});
