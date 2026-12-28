import { describe, expect, test } from "bun:test";
import { toHex } from "@harmoniclabs/uint8array-utils";
import { EventEmitter } from "node:events";
import { MiniProtocol, type Multiplexer } from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { N2NTxSubmissionHost, TxSubmissionResponder, defaultValidate } from "./N2NTxSubmissionHost";
import { encodeInit, encodeReplyTxIds, encodeReplyTxs, parseTxSubmissionMessages } from "../txSubmissionCodec";
import { buildWithMinFee, generateKeyPair, txId } from "../../pool/operator";

// A real Conway transaction (the same builder the pool tooling uses), so `Tx.fromCbor` validates it.
function sampleTx(seed: number): { hash: Uint8Array; bytes: Uint8Array } {
    const built = buildWithMinFee({
        inputs: [{ txHash: new Uint8Array(32).fill(seed), index: 0 }], outputs: [{ address: new Uint8Array(57).fill(1), lovelace: 5_000_000n }], changeIndex: 0,
        certificates: [], minFeeA: 44n, minFeeB: 155381n, keys: [generateKeyPair(new Uint8Array(32).fill(seed))],
    });
    return { hash: txId(built.body), bytes: built.tx };
}

class FakeMempool {
    readonly txs = new Map<string, Uint8Array>();
    async getTxHashes() { return [...this.txs.keys()].map((h) => Buffer.from(h, "hex")); }
    async append(hash: Uint8Array, tx: Uint8Array) { this.txs.set(toHex(hash), tx); return { status: 0 }; }
}

describe("inbound tx-submission responder", () => {

// The responder's default admission is fail-closed (no validating mempool -> refuse). These two
// tests exercise the fetch/validate/append path, so they pass an admit backed by the fake pool.
const admitTo = (mp: FakeMempool) => async (bytes: Uint8Array) => {
    const v = await defaultValidate(bytes);
    if (!v.ok) return { ok: false, reason: v.reason };
    await mp.append(v.hash, bytes);
    return { ok: true };
};

    test("init → blocking id request; announced ids we lack are fetched, validated and appended; acknowledged next round", async () => {
        const mempool = new FakeMempool();
        const r = new TxSubmissionResponder({ mempool, era: () => 6, window: 5, admit: admitTo(mempool) });
        const a = sampleTx(1), b = sampleTx(2);
        mempool.txs.set(toHex(b.hash), b.bytes); // already held: must not be requested

        const first = await r.receive(encodeInit());
        expect(first.map((f) => parseTxSubmissionMessages(f)[0])).toEqual([{ kind: "requestTxIds", blocking: true, ack: 0, req: 5 }]);
        expect(await r.receive(encodeInit())).toHaveLength(0); // a second init is ignored

        const second = await r.receive(encodeReplyTxIds(6, [{ hash: a.hash, size: a.bytes.length }, { hash: b.hash, size: b.bytes.length }]));
        expect(second).toHaveLength(1);
        const req = parseTxSubmissionMessages(second[0]!)[0] as any;
        expect(req.kind).toBe("requestTxs");
        expect(req.ids.map(toHex)).toEqual([toHex(a.hash)]);
        expect(toHex(second[0]!).startsWith("82029f8206")).toBe(true); // [2, 9f [6, hash] … ff]

        const third = await r.receive(encodeReplyTxs(6, [a.bytes]));
        expect(mempool.txs.has(toHex(a.hash))).toBe(true);
        expect(parseTxSubmissionMessages(third[0]!)[0]).toEqual({ kind: "requestTxIds", blocking: true, ack: 2, req: 5 });
        expect(r.stats).toEqual({ announced: 2, fetched: 1, accepted: 1, rejected: 0 });
    });

    test("a body that does not hash to a requested id, a malformed body and an oversized announcement are rejected", async () => {
        const mempool = new FakeMempool();
        const r = new TxSubmissionResponder({ mempool, era: () => 6, window: 3, maxTxBytes: 16_384, admit: admitTo(mempool) });
        await r.receive(encodeInit());
        const a = sampleTx(3), c = sampleTx(4);
        const out = await r.receive(encodeReplyTxIds(6, [{ hash: a.hash, size: a.bytes.length }, { hash: c.hash, size: 20_000 }]));
        const req = parseTxSubmissionMessages(out[0]!)[0] as any;
        expect(req.ids.map(toHex)).toEqual([toHex(a.hash)]); // the oversized one is skipped
        await r.receive(encodeReplyTxs(6, [c.bytes, new Uint8Array([0x00, 0x01]), a.bytes]));
        expect([...mempool.txs.keys()]).toEqual([toHex(a.hash)]);
        expect(r.stats.rejected).toBe(2);
        expect(r.stats.accepted).toBe(1);
    });

    test("an empty announcement just asks again, acknowledging nothing new; done stops the exchange", async () => {
        const r = new TxSubmissionResponder({ mempool: new FakeMempool(), era: () => 6 });
        await r.receive(encodeInit());
        const out = await r.receive(encodeReplyTxIds(6, []));
        expect(parseTxSubmissionMessages(out[0]!)[0]).toEqual({ kind: "requestTxIds", blocking: true, ack: 0, req: 10 });
        expect(await r.receive(Buffer.from("8104", "hex"))).toHaveLength(0);
        expect(await r.receive(encodeReplyTxIds(6, []))).toHaveLength(0);
    });

    test("the wire era of each announced id is echoed in MsgRequestTxs", async () => {
        const mempool = new FakeMempool();
        const a = sampleTx(8);
        const r = new TxSubmissionResponder({ mempool, era: () => 6, window: 3, admit: admitTo(mempool) });
        await r.receive(encodeInit());
        const out = await r.receive(encodeReplyTxIds(5, [{ hash: a.hash, size: a.bytes.length }]));
        expect(toHex(out[0]!).startsWith("82029f8205")).toBe(true); // [2, 9f [5, hash] … ff]
    });

    test("more than 10 unacknowledged ids is a protocol error; the window is capped at 10", async () => {
        const r = new TxSubmissionResponder({ mempool: new FakeMempool(), era: () => 6, window: 20 });
        const first = await r.receive(encodeInit());
        expect((parseTxSubmissionMessages(first[0]!)[0] as any).req).toBe(10);
        const ids = Array.from({ length: 11 }, (_, i) => ({ hash: new Uint8Array(32).fill(i + 1), size: 100 }));
        await expect(r.receive(encodeReplyTxIds(6, ids))).rejects.toThrow(/max 10/);
    });

    test("N2NTxSubmissionHost enforces StTxs timeout and oversized control messages", async () => {
        class FakeMux extends EventEmitter {
            sent: Uint8Array[] = [];
            closed = false;
            send(payload: Uint8Array): void { this.sent.push(payload); }
            close(): void { this.closed = true; }
        }
        const mux = new FakeMux();
        new N2NTxSubmissionHost(mux as unknown as Multiplexer, {
            mempool: new FakeMempool(), peer: "test", timeouts: { txsMs: 20 },
            validate: defaultValidate, admit: async () => ({ ok: true }),
        });
        mux.emit(MiniProtocol.TxSubmission as any, encodeInit());
        await Bun.sleep(0);
        mux.emit(MiniProtocol.TxSubmission as any, encodeReplyTxIds(6, [{ hash: new Uint8Array(32).fill(9), size: 100 }]));
        await Bun.sleep(0);
        expect(mux.sent).toHaveLength(2);
        expect(mux.closed).toBe(false);
        await Bun.sleep(40);
        expect(mux.closed).toBe(true);

        const mux2 = new FakeMux();
        new N2NTxSubmissionHost(mux2 as unknown as Multiplexer, { mempool: new FakeMempool(), maxControlBytes: 1 });
        mux2.emit(MiniProtocol.TxSubmission as any, encodeInit());
        await Bun.sleep(0);
        expect(mux2.closed).toBe(true);
    });

    test("the reply's wire era index is handed to ledger admission", async () => {
        const mempool = new FakeMempool();
        const eras: Array<number | null | undefined> = [];
        const a = sampleTx(7);
        const r = new TxSubmissionResponder({
            mempool, era: () => 7, window: 3,
            admit: async (bytes, _source, era) => {
                eras.push(era);
                const v = await defaultValidate(bytes);
                if (!v.ok) return { ok: false, reason: v.reason };
                await mempool.append(v.hash, bytes);
                return { ok: true };
            },
        });
        await r.receive(encodeInit());
        await r.receive(encodeReplyTxIds(7, [{ hash: a.hash, size: a.bytes.length }]));
        await r.receive(encodeReplyTxs(7, [a.bytes]));
        expect(eras).toEqual([7]);
        expect(r.stats.accepted).toBe(1);
    });

    test("with ledger admission the validating mempool decides; a ledger rejection is dropped without a reply", async () => {
        const mempool = new FakeMempool();
        const seen: string[] = [];
        const a = sampleTx(5), b = sampleTx(6);
        const r = new TxSubmissionResponder({
            mempool, era: () => 6, window: 4,
            admit: async (bytes) => { seen.push(toHex(bytes)); return toHex(bytes) === toHex(a.bytes) ? { ok: true } : { ok: false, reason: "BadInputsUTxO" }; },
        });
        await r.receive(encodeInit());
        await r.receive(encodeReplyTxIds(6, [{ hash: a.hash, size: a.bytes.length }, { hash: b.hash, size: b.bytes.length }]));
        const next = await r.receive(encodeReplyTxs(6, [a.bytes, b.bytes]));
        expect(seen).toEqual([toHex(a.bytes), toHex(b.bytes)]);
        expect(mempool.txs.size).toBe(0); // the admission path stores, not the raw append
        expect(r.stats).toEqual({ announced: 2, fetched: 2, accepted: 1, rejected: 1 });
        expect(parseTxSubmissionMessages(next[0]!)[0]).toEqual({ kind: "requestTxIds", blocking: true, ack: 2, req: 4 });
    });
});
