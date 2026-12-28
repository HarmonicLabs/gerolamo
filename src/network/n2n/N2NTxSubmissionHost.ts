/**
 * tx-submission2 responder for inbound node-to-node connections: the peer that connected to us
 * announces its transactions; we ask for the ids, fetch the bodies we do not hold, check that
 * each body hashes to its announced id, and append it to the shared mempool — that is how a
 * block producer's mempool fills from the network. Wire format per `txSubmissionCodec.ts`
 * (verified against cardano-node 11.0.1). The protocol logic lives in `TxSubmissionResponder`,
 * which takes bytes and returns bytes so it can be tested without sockets.
 */
import { MiniProtocol, Multiplexer, type MultiplexerHeader } from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { Tx, DijkstraTx } from "@harmoniclabs/cardano-ledger-ts";
import { toHex } from "@harmoniclabs/uint8array-utils";
import { logger } from "../../utils/logger";
import { encodeRequestTxIds, encodeRequestTxsWithEras, hashBytes, hfcEraIndexNow, parseTxSubmissionClientMessages, type HfcEraIndex, type TxIdAnnouncement } from "../txSubmissionCodec";
import { isN2NInitiatorFrame, sendN2NResponder } from "./N2NDirection";
import { getMempool } from "../../mempool";
import { N2N_MAX_BLOCK_MESSAGE_BYTES, N2N_MAX_TXSUBMISSION_CONTROL_BYTES, N2NStateGuard } from "./n2nStateGuard";

const log = logger.child("n2n");

/** What the responder needs from the mempool. */
export interface TxSubmissionMempool {
    /** Hashes we already hold (any typed-array view of 32 bytes). */
    getTxHashes(): Promise<ArrayLike<unknown>[]>;
    append(hash: Uint8Array, tx: Uint8Array): Promise<unknown>;
}

export interface TxSubmissionResponderOptions {
    mempool: TxSubmissionMempool;
    era?: () => HfcEraIndex;
    /** Ids requested per round (cardano-node asks for 3 in its first request; 10 keeps the window small). */
    window?: number;
    /** Largest transaction accepted (bytes); the protocol parameter is 16 384 on every public network. */
    maxTxBytes?: number;
    /** Max unacknowledged transaction ids (network-spec §3.9.2: 10). */
    maxUnacked?: number;
    /** Per-state timeouts (network-spec Table 3.11); overridden in tests. */
    timeouts?: Partial<{ txIdsMs: number; txsMs: number }>;
    maxControlBytes?: number;
    maxReplyBytes?: number;
    /** Reject a body before it reaches the mempool (light check: hash matches the announced id). */
    validate?: (bytes: Uint8Array) => Promise<{ ok: true; hash: Uint8Array } | { ok: false; reason: string }>;
    /**
     * Ledger admission (the validating mempool, which also stores the transaction). Undefined:
     * the process's validating mempool when one runs; null: append to `mempool` unvalidated.
     * `era` is the transaction's wire HFC era index (the HFC decode/era-order gate uses it).
     */
    admit?: ((bytes: Uint8Array, source: string, era?: number | null) => Promise<{ ok: boolean; reason?: string }>) | null;
    peer?: string;
}

/** Pure protocol core: feed it the peer's bytes, send what it returns. */
export class TxSubmissionResponder {
    private started = false;
    private done = false;
    private announced: TxIdAnnouncement[] = []; // ids announced and not yet acknowledged, in order
    private fetching: Uint8Array[] = [];         // ids of the outstanding MsgRequestTxs
    private readonly window: number;
    private readonly maxTxBytes: number;
    private readonly maxUnacked: number;
    private state: "init" | "txIdsBlocking" | "txIdsNonBlocking" | "txs" | "done" = "init";
    readonly stats = { announced: 0, fetched: 0, accepted: 0, rejected: 0 };

    constructor(private readonly opts: TxSubmissionResponderOptions) {
        this.maxUnacked = Math.max(1, Math.min(10, Math.trunc(opts.maxUnacked ?? 10)));
        this.window = Math.max(1, Math.min(this.maxUnacked, Math.min(255, opts.window ?? 10)));
        this.maxTxBytes = opts.maxTxBytes ?? 16_384;
    }

    get protocolState() {
        return this.state;
    }

    /** Process one chunk from the peer; returns the frames to send back, in order. */
    async receive(chunk: Uint8Array): Promise<Uint8Array[]> {
        const out: Uint8Array[] = [];
        if (this.done) return out;
        for (const m of parseTxSubmissionClientMessages(chunk)) {
            if (m.kind === "init") {
                if (this.started) continue;
                this.started = true;
                out.push(encodeRequestTxIds(true, 0, this.window)); // blocking: the peer answers when it has something
                this.state = "txIdsBlocking";
            } else if (m.kind === "replyTxIds") {
                if (this.announced.length + m.ids.length > this.maxUnacked) {
                    throw new Error(`announced ${this.announced.length + m.ids.length} unacknowledged ids, max ${this.maxUnacked}`);
                }
                this.stats.announced += m.ids.length;
                this.announced.push(...m.ids);
                const known = await this.knownHashes();
                const want = m.ids.filter((id) => id.size <= this.maxTxBytes && !known.has(toHex(id.hash)));
                if (want.length) {
                    this.fetching = want.map((id) => id.hash);
                    const fallbackEra = (this.opts.era ?? hfcEraIndexNow)();
                    out.push(encodeRequestTxsWithEras(want.map((id) => ({ era: id.era ?? fallbackEra, hash: id.hash }))));
                    this.state = "txs";
                } else {
                    out.push(this.nextIdRequest());
                }
            } else if (m.kind === "replyTxs") {
                this.stats.fetched += m.txs.length;
                for (const tx of m.txs) await this.accept(tx.bytes, tx.era);
                this.fetching = [];
                out.push(this.nextIdRequest());
            } else if (m.kind === "done") {
                this.done = true;
                this.state = "done";
            }
        }
        return out;
    }

    /** Acknowledge everything announced so far and ask for the next window. */
    private nextIdRequest(): Uint8Array {
        const ack = this.announced.length;
        this.announced = [];
        this.state = "txIdsBlocking";
        return encodeRequestTxIds(true, ack, this.window);
    }

    private async knownHashes(): Promise<Set<string>> {
        const set = new Set<string>();
        try { for (const h of await this.opts.mempool.getTxHashes()) set.add(toHex(hashBytes(h))); } catch { /* empty mempool */ }
        return set;
    }

    private async accept(bytes: Uint8Array, wireEra: number | null): Promise<void> {
        if (bytes.length > this.maxTxBytes) { this.stats.rejected++; return; }
        const v = await (this.opts.validate ?? defaultValidate)(bytes);
        if (!v.ok) { this.stats.rejected++; log.debug(`tx-submission ${this.opts.peer ?? ""}: rejected transaction: ${v.reason}`); return; }
        const wanted = this.fetching.some((h) => toHex(h) === toHex(v.hash));
        if (!wanted) { this.stats.rejected++; log.debug(`tx-submission ${this.opts.peer ?? ""}: unrequested transaction ${toHex(v.hash).slice(0, 12)}…`); return; }
        // Full ledger validation (validating mempool) when the node runs one: a relay must not
        // pass on, and a producer must not forge, what the ledger rejects. cardano-node drops a
        // rejected transaction silently on node-to-node (no reply carries the reason).
        const admit = this.opts.admit === undefined ? defaultAdmit() : this.opts.admit;
        if (admit) {
            try {
                const r = await admit(bytes, this.opts.peer ?? "n2n", wireEra);
                if (r.ok) this.stats.accepted++;
                else { this.stats.rejected++; log.debug(`tx-submission ${this.opts.peer ?? ""}: ledger rejected ${toHex(v.hash).slice(0, 12)}…: ${r.reason}`); }
            } catch (err) {
                this.stats.rejected++;
                log.warn(`tx-submission ${this.opts.peer ?? ""}: validation failed: ${err instanceof Error ? err.message : String(err)}`);
            }
            return;
        }
        try {
            await this.opts.mempool.append(v.hash, bytes);
            this.stats.accepted++;
        } catch (err) {
            this.stats.rejected++;
            log.warn(`tx-submission ${this.opts.peer ?? ""}: mempool append failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
}

function defaultAdmit(): ((bytes: Uint8Array, source: string, era?: number | null) => Promise<{ ok: boolean; reason?: string }>) | null {
    const mp = getMempool();
    // Fail closed (audit slice 5): without the validating mempool every inbound tx is refused; the
    // unvalidated SharedMempool append path is never used for peer traffic.
    if (!mp) return async () => ({ ok: false, reason: "validating mempool unavailable" });
    return async (bytes, source, era) => {
        const r = await mp.addTx(bytes, `n2n ${source}`, era);
        return r.ok ? { ok: true } : { ok: false, reason: r.reasons.slice(0, 3).join("; ") };
    };
}

/** The body must parse as a transaction; its id is the body hash. */
export async function defaultValidate(bytes: Uint8Array): Promise<{ ok: true; hash: Uint8Array } | { ok: false; reason: string }> {
    try {
        // Dijkstra mempool transactions are 3-element (or legacy 4 with a true flag); the id is hashTx
        // over the block form, not the body hash.
        try {
            const tx = Tx.fromCbor(bytes);
            return { ok: true, hash: tx.body.hash.toBuffer() };
        } catch {
            const tx = DijkstraTx.fromCbor(bytes);
            return { ok: true, hash: tx.hashTx() };
        }
    } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
}

/** Binds a responder to an inbound multiplexer. */
export class N2NTxSubmissionHost {
    private readonly responder: TxSubmissionResponder;
    private readonly onPayload: (payload: Uint8Array, header?: MultiplexerHeader) => void;
    private queue: Promise<void> = Promise.resolve();
    private disposed = false;
    private readonly guard: N2NStateGuard;
    private readonly limits: Record<string, { timeoutMs: number; maxBytes: number }>;

    constructor(private readonly mplexer: Multiplexer, opts: TxSubmissionResponderOptions) {
        this.responder = new TxSubmissionResponder(opts);
        const controlBytes = opts.maxControlBytes ?? N2N_MAX_TXSUBMISSION_CONTROL_BYTES;
        const replyBytes = opts.maxReplyBytes ?? N2N_MAX_BLOCK_MESSAGE_BYTES;
        this.limits = {
            init: { timeoutMs: 0, maxBytes: controlBytes },
            txIdsBlocking: { timeoutMs: 0, maxBytes: replyBytes },
            txIdsNonBlocking: { timeoutMs: opts.timeouts?.txIdsMs ?? 10_000, maxBytes: replyBytes },
            txs: { timeoutMs: opts.timeouts?.txsMs ?? 10_000, maxBytes: replyBytes },
            done: { timeoutMs: 0, maxBytes: controlBytes },
        };
        this.guard = new N2NStateGuard(`TxSubmission ${opts.peer ?? ""}`, (reason) => this.abort(reason));
        this.guard.enter("init", this.limits.init!);
        this.onPayload = (payload, header) => {
            if (!isN2NInitiatorFrame(header) || this.disposed) return;
            this.queue = this.queue.then(async () => {
                if (this.disposed) return;
                if (!this.guard.fits(payload.length)) return;
                const frames = await this.responder.receive(payload);
                if (this.disposed) return;
                for (const f of frames) sendN2NResponder(this.mplexer, MiniProtocol.TxSubmission, f);
                const state = this.responder.protocolState;
                if (!this.disposed) this.guard.enter(state, this.limits[state]!);
            }).catch((err) => {
                this.abort(`tx-submission host error: ${err instanceof Error ? err.message : String(err)}`);
            });
        };
        this.mplexer.on(MiniProtocol.TxSubmission, this.onPayload);
    }

    private abort(reason: string): void {
        if (this.disposed) return;
        log.warn(`${reason}; closing connection`);
        this.dispose();
        try { this.mplexer.close?.({ closeSocket: true }); } catch { /* ignore */ }
    }

    get stats() { return this.responder.stats; }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.guard.dispose();
        this.mplexer.off(MiniProtocol.TxSubmission, this.onPayload);
    }
}
