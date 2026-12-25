import { describe, expect, test } from "bun:test";
import { CborArray, CborBytes, CborMap, CborTag, CborUInt, type CborObj } from "@harmoniclabs/cbor";
import { poolStateOf, snapshotOf } from "./nesDecoder";

// cardano-node 11.2 shapes (cardano-ledger-core 1.22): the BLS key list after a pool's VRF hash and
// stake snapshots wrapped in their phase wrapper. All five arrays are read-only when empty/absent.

const u = (n: number) => new CborUInt(BigInt(n));
const bytes32 = (c: number) => new CborBytes(new Uint8Array(32).fill(c));
const bytes28 = (c: number) => new CborBytes(new Uint8Array(28).fill(c));
const rational = (n: number, d: number) => new CborTag(30, new CborArray([u(n), u(d)]));
const rewardAccount = () => new CborArray([u(0), bytes28(0xcd)]);
const poolFields = (): CborObj[] => [
    bytes32(1), u(1000), u(340000), rational(1, 2), rewardAccount(), new CborArray([]),
    new CborArray([]), new CborArray([]), u(500), new CborArray([]),
];
const snapPoolFields = (): CborObj[] => [
    u(50), rational(1, 2), new CborArray([]), u(0), bytes32(2), u(1000), u(340000), rational(1, 2),
    u(1), rewardAccount(),
];
const stakeMap = (): CborMap => new CborMap([{ k: new CborArray([u(0), bytes28(3)]), v: new CborArray([u(50), bytes28(0xa)]) }]);
const poolsMap = (): CborMap => new CborMap([{ k: bytes28(0xa), v: new CborArray(snapPoolFields()) }]);

describe("nesDecoder cardano-node 11.2 shapes", () => {
    test("a pool reads from both the 10-item and the 11-item (empty BLS key list) shapes", () => {
        const old = poolStateOf(new CborArray(poolFields()), "pool");
        const extraBls = new CborArray([poolFields()[0]!, new CborArray([]), ...poolFields().slice(1)!]);
        expect(poolStateOf(extraBls, "pool")).toEqual(old);
        const nonEmptyBls = new CborArray([poolFields()[0]!, new CborArray([bytes32(9)]), ...poolFields().slice(1)!]);
        expect(() => poolStateOf(nonEmptyBls, "pool")).toThrow(/expected 10 items, got 11/);
    });

    test("a stake snapshot reads from the old pair and every phase-wrapped form", () => {
        const want = snapshotOf(new CborArray([stakeMap(), poolsMap()]), "snap");
        // mark: [[stake, pools], 333, 0] · set: [[stake, pools], []] · go: [[stake, pools]]
        for (const tail of [[u(333), u(0)] as CborObj[], [new CborArray([])] as CborObj[], [] as CborObj[]]) {
            const wrapped = new CborArray([new CborArray([stakeMap(), poolsMap()]), ...tail]);
            expect(snapshotOf(wrapped, "snap")).toEqual(want);
        }
        expect(want.stake.get("03".repeat(28))).toEqual({ stake: 50n, pool: "0a".repeat(28) });
        expect(want.pools.get("0a".repeat(28))?.stake).toBe(50n);
    });

    test("a snapshot pool reads from the 11-item shape with the empty BLS list after its VRF hash", () => {
        const f = snapPoolFields();
        const eleven = new CborArray([...f.slice(0, 5), new CborArray([]), ...f.slice(5)]);
        const want = snapshotOf(new CborArray([stakeMap(), poolsMap()]), "snap").pools.get("0a".repeat(28))!;
        const map11 = new CborMap([{ k: bytes28(0xa), v: eleven }]);
        expect(snapshotOf(new CborArray([stakeMap(), map11]), "snap").pools.get("0a".repeat(28))).toEqual(want);
        expect(() => snapshotOf(new CborArray([stakeMap(), new CborMap([{ k: bytes28(0xa), v: new CborArray([...f.slice(0, 5), new CborArray([bytes32(9)]), ...f.slice(5)]) }])]), "snap")).toThrow(/expected 10 items, got 11/);
    });
});
