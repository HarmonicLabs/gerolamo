import { describe, expect, test } from "bun:test";
import { Cbor, CborArray, CborBytes, CborMap, CborSimple, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { fromHex, toHex } from "@harmoniclabs/uint8array-utils";
import { blockGovModels, checkBlockGovernance } from "./govValidate";
import type { GovLedgerView } from "./govRules";

/** Dingo parity (A5): governance validation covers Dijkstra key-23 sub-transactions. */
const RET = "42".repeat(28);
const DREP = "51".repeat(28);
const rewardAccount = new Uint8Array([0xe0, ...fromHex(RET)]);
const u = (n: number) => new CborUInt(n);

const proposal = (deposit: bigint = 0n) => new CborArray([
    new CborUInt(deposit),
    new CborBytes(rewardAccount),
    new CborArray([u(6)]), // Info action
    new CborArray([new CborBytes(new Uint8Array([0x61, 0x78])), new CborBytes(new Uint8Array(32))]),
]);
const proposeBody = (deposit: bigint = 0n) => new CborMap([
    { k: u(20), v: new CborTag(258, new CborArray([proposal(deposit)])) },
]);
const voteProcedures = (actionId: string) => {
    const [tx, ix] = actionId.split(":");
    return new CborMap([{
        k: new CborArray([u(2), new CborBytes(fromHex(DREP))]), // DRep key voter
        v: new CborMap([{
            k: new CborArray([new CborBytes(fromHex(tx!)), u(Number(ix))]),
            v: new CborArray([u(1)]),
        }]),
    }]);
};
const voteBody = (actionId: string) => new CborMap([{ k: u(19), v: voteProcedures(actionId) }]);
const subTx = (body: CborMap) => new CborArray([body, new CborMap([]), new CborSimple(null)]);
const topBodyBytes = (subs: CborArray[], extraEntries: Array<{ k: CborUInt; v: any }> = []) => Cbor.encode(new CborMap([
    { k: u(0), v: new CborArray([]) },
    { k: u(1), v: new CborArray([]) },
    { k: u(2), v: u(0) },
    ...extraEntries,
    { k: u(23), v: new CborTag(258, new CborArray(subs)) },
]));
const bodyHash = (body: CborMap) => toHex(blake2b_256(Cbor.encode(body)));

function view(): GovLedgerView {
    const accounts = new Set([RET, DREP]);
    return {
        accountRegistered: (c) => accounts.has(c),
        accountDeposit: () => null,
        accountBalance: (c) => (accounts.has(c) ? 0n : null),
        accountDRep: () => ({ kind: "abstain" }),
        poolRegistered: () => false,
        poolVrf: () => null,
        registeredVrfs: () => new Set(),
        drepRegistered: (c) => c === DREP,
        drepDeposit: (c) => (c === DREP ? 1000n : null),
        committeeMembers: () => new Map(),
        committeeCreds: () => new Map(),
        proposals: () => new Map(),
        roots: () => ({ pparams: null, hardfork: null, committee: null, constitution: null }),
        constitutionScript: () => null,
        treasury: () => 0n,
        balancesExact: () => ({ exact: true, why: "" }),
    };
}

function check(bodies: Uint8Array[]) {
    return checkBlockGovernance({
        slot: 1, epoch: 1, bodies: bodies.map((bytes) => ({ bytes })), invalid: new Set(),
        raw: { protocol_major_ver: 12 }, networkId: 0, view: view(),
    });
}

describe("Dijkstra sub-transaction governance validation (key 23)", () => {
    test("a later child vote on an earlier child proposal passes", async () => {
        const proposing = proposeBody();
        const voting = voteBody(bodyHash(proposing) + ":0");
        const bytes = topBodyBytes([subTx(proposing), subTx(voting)]);
        const v = await check([bytes]);
        expect(v.failures).toEqual([]);
        expect(v.checked).toBe(2);
        const models = blockGovModels({ bodies: [{ bytes }], invalid: new Set() }, []);
        expect(models.map((m) => m.model.txId)).toEqual([bodyHash(proposing), bodyHash(voting)]);
    });
    test("a child vote before the child proposal is rejected", async () => {
        const proposing = proposeBody();
        const voting = voteBody(bodyHash(proposing) + ":0");
        const v = await check([topBodyBytes([subTx(voting), subTx(proposing)])]);
        expect(v.failures.some((f) => f.includes("GovActionsDoNotExist"))).toBe(true);
    });
    test("a top-level vote on a child proposal passes", async () => {
        const proposing = proposeBody();
        const bytes = topBodyBytes([subTx(proposing)], [{ k: u(19), v: voteProcedures(bodyHash(proposing) + ":0") }]);
        const v = await check([bytes]);
        expect(v.failures).toEqual([]);
        expect(v.checked).toBe(2);
    });
    test("a malformed child proposal is rejected", async () => {
        const bytes = topBodyBytes([subTx(proposeBody(999n))]);
        const v = await check([bytes]);
        expect(v.failures.some((f) => f.includes("ProposalDepositIncorrect"))).toBe(true);
    });
    test("a phase-2-invalid top-level transaction skips child governance", async () => {
        const proposing = proposeBody();
        const bytes = topBodyBytes([subTx(proposing)]);
        const v = await checkBlockGovernance({
            slot: 1, epoch: 1, bodies: [{ bytes }], invalid: new Set([0]),
            raw: { protocol_major_ver: 12 }, networkId: 0, view: view(),
        });
        expect(v.failures).toEqual([]);
        expect(v.checked).toBe(0);
    });
});
