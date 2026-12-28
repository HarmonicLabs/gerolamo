import type { Multiplexer } from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { Cbor } from "@harmoniclabs/cbor";
import {
    decodeMsgBlock,
    decodeMsgBlockTxs,
    encodeMsgBlockRequest,
    encodeMsgBlockTxsRequest,
    LEIOS_FETCH_PROTOCOL_ID,
    type LeiosBitmaps,
    type LeiosPoint,
} from "./leiosFetchCodec";

export interface LeiosFetchClientOptions {
    timeoutMs?: number;
}

interface PendingCall {
    resolve: (raw: Uint8Array) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
    if (a.length === 0) return b;
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
};

/**
 * Initiator of the N2N leios-fetch mini-protocol (protocol 19) over an existing
 * Multiplexer (requires the repo's mux patch to accept protocol 19).
 * Requests are serialized: one MsgBlockRequest / MsgBlockTxsRequest in flight;
 * replies larger than one mux segment (12 KiB / 65 535 B) are reassembled until
 * the CBOR item is complete.
 */
export class LeiosFetchClient {
    private readonly mux: Multiplexer;
    private readonly timeoutMs: number;
    private pending: PendingCall | null = null;
    private buffer: Uint8Array = new Uint8Array(0);
    private tail: Promise<void> = Promise.resolve();
    private closed = false;
    private readonly onReply = (payload: Uint8Array): void => this.onData(payload);

    constructor(mux: Multiplexer, opts: LeiosFetchClientOptions = {}) {
        this.mux = mux;
        this.timeoutMs = opts.timeoutMs ?? 30_000;
        this.mux.addEventListener(LEIOS_FETCH_PROTOCOL_ID as any, this.onReply as any);
    }

    close(reason = "leios-fetch client closed"): void {
        if (this.closed) return;
        this.closed = true;
        this.mux.removeEventListener(LEIOS_FETCH_PROTOCOL_ID as any, this.onReply as any);
        const p = this.pending;
        this.pending = null;
        if (p) {
            clearTimeout(p.timer);
            p.reject(new Error(reason));
        }
    }

    /** MsgBlockRequest -> MsgBlock: returns the EB manifest raw CBOR bytes. */
    async fetchManifest(point: LeiosPoint): Promise<Uint8Array> {
        const raw = await this.call(encodeMsgBlockRequest(point));
        return decodeMsgBlock(raw).manifestRaw;
    }

    /** MsgBlockTxsRequest -> MsgBlockTxs: returns the requested EB transactions (CBOR bytes). */
    async fetchTxs(point: LeiosPoint, bitmaps: LeiosBitmaps): Promise<Uint8Array[]> {
        const raw = await this.call(encodeMsgBlockTxsRequest(point, bitmaps));
        return decodeMsgBlockTxs(raw).txs;
    }

    private call(sendBytes: Uint8Array): Promise<Uint8Array> {
        const next = this.tail.then(
            () =>
                new Promise<Uint8Array>((resolve, reject) => {
                    if (this.closed) {
                        reject(new Error("leios-fetch client closed"));
                        return;
                    }
                    this.buffer = new Uint8Array(0);
                    const timer = setTimeout(() => {
                        if (this.pending?.timer === timer) {
                            this.pending = null;
                            reject(new Error(`leios-fetch: no reply within ${this.timeoutMs} ms`));
                        }
                    }, this.timeoutMs);
                    this.pending = { resolve, reject, timer };
                    this.mux.send(sendBytes, { protocol: LEIOS_FETCH_PROTOCOL_ID as any, hasAgency: true });
                }),
        );
        this.tail = next.then(
            () => undefined,
            () => undefined,
        );
        return next;
    }

    private onData(payload: Uint8Array): void {
        this.buffer = concat(this.buffer, payload);
        let parsed: { parsed: unknown; offset: number };
        try {
            parsed = Cbor.parseWithOffset(this.buffer);
        } catch {
            return; // need more segments
        }
        // First complete CBOR item is the reply; any later bytes belong to the next reply.
        const msg = this.buffer.subarray(0, parsed.offset);
        this.buffer = this.buffer.subarray(parsed.offset);
        const p = this.pending;
        if (!p) return; // late reply (e.g. after a timeout): dropped
        this.pending = null;
        clearTimeout(p.timer);
        p.resolve(Uint8Array.from(msg));
    }
}
