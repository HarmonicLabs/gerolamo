import { describe, expect, test } from "bun:test";
import { NonceEvolver } from "../utils/nonceEvolver";
import { setEpochNetwork } from "../utils/epochFromSlotCalculations";
import { checkEpochStartState, type EpochStartRow } from "./nonceStartCheck";

const bytes32 = (seed: number) => { const b = new Uint8Array(32); b.fill(seed); return b; };
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const genesis: any = { securityParam: 2160, activeSlotsCoeff: 0.05, epochLength: 432000, network: "preprod" };

const PREV_START: EpochStartRow = { etaVHex: hex(bytes32(0)), etaCHex: hex(bytes32(0)), startSlot: 100_000, labHex: null };
const PREV_NONCE = { nonce_hex: hex(bytes32(0x11)) };
const FIRST_SLOT_E = 100_200;

function replay(ev: NonceEvolver, from: number, to: number): Promise<number> {
    let n = 0;
    for (let s = from; s <= to; s += 20) { ev.processBlock(BigInt(s), bytes32(s & 0xff), null); n++; }
    return Promise.resolve(n);
}

function expectedState(): { etaV: string; etaC: string } {
    const ev = new NonceEvolver(genesis);
    ev.bootstrap(4, PREV_NONCE.nonce_hex, { etaVHex: PREV_START.etaVHex, etaCHex: PREV_START.etaCHex, etaHHex: null, atSlot: PREV_START.startSlot });
    // bootstrap at the row's slot, then the same fold the check performs
    void replay(ev, PREV_START.startSlot! + 1, FIRST_SLOT_E - 1);
    const s = ev.snapshot();
    return { etaV: s.etaVHex, etaC: s.etaCHex };
}

function deps(stored: EpochStartRow | null) {
    return {
        epoch: 5,
        readStart: async (e: number) => (e === 5 ? stored : e === 4 ? PREV_START : null),
        readNonce: async (e: number) => (e === 4 ? PREV_NONCE : null),
        firstSlotOf: () => FIRST_SLOT_E,
        makeEvolver: () => new NonceEvolver(genesis),
        replay,
    };
}

describe("checkEpochStartState", () => {
    setEpochNetwork("preprod");

    test("the stored state that the replay reproduces is ok", async () => {
        const want = expectedState();
        const r = await checkEpochStartState(deps({ etaVHex: want.etaV, etaCHex: want.etaC, startSlot: null, labHex: null }));
        expect(r.status).toBe("ok");
        expect(r.replayed).toEqual(want);
    });

    test("a one-bit difference in the stored evolving nonce is a mismatch", async () => {
        const want = expectedState();
        const bad = (want.etaV[0] === "0" ? "1" : "0") + want.etaV.slice(1);
        const r = await checkEpochStartState(deps({ etaVHex: bad, etaCHex: want.etaC, startSlot: null, labHex: null }));
        expect(r.status).toBe("mismatch");
        expect(r.stored?.etaV).toBe(bad);
        expect(r.replayed?.etaV).toBe(want.etaV);
    });

    test("no replayable epoch-1 start row is skipped, not a mismatch", async () => {
        const r = await checkEpochStartState({ ...deps(null), readStart: async (e: number) => (e === 5 ? { etaVHex: "aa".repeat(32), etaCHex: "bb".repeat(32), startSlot: null, labHex: null } : { ...PREV_START, startSlot: null }) });
        expect(r.status).toBe("skipped");
    });
});
