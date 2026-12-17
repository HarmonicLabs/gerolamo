import { Cbor, type CborObj } from "@harmoniclabs/cbor";
import {
    KeepAliveDone,
    KeepAliveRequest,
    KeepAliveResponse,
    MiniProtocol,
    Multiplexer,
    type MultiplexerHeader,
    keepAliveMessageFromCborObj,
} from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { logger } from "../../utils/logger";
import { isN2NInitiatorFrame, sendN2NResponder } from "./N2NDirection";
import { N2N_MAX_MESSAGE_BYTES, N2NStateGuard } from "./n2nStateGuard";

const log = logger.child("n2n.keepalive");

export interface N2NKeepAliveHostOptions {
    /** StClient timeout (network-spec Table 3.12, 97 s); overridden in tests. */
    timeoutMs?: number;
    maxMessageBytes?: number;
}

/** Minimal keep-alive responder required by long-lived inbound N2N bearers. */
export class N2NKeepAliveHost {
    private readonly mplexer: Multiplexer;
    private readonly onPayload: (
        payload: Uint8Array,
        header?: MultiplexerHeader,
    ) => void;
    private queued: Uint8Array | undefined;
    private disposed = false;
    private readonly guard: N2NStateGuard;
    private readonly limit: { timeoutMs: number; maxBytes: number };

    constructor(mplexer: Multiplexer, options: N2NKeepAliveHostOptions = {}) {
        this.mplexer = mplexer;
        this.limit = {
            timeoutMs: options.timeoutMs ?? 97_000,
            maxBytes: options.maxMessageBytes ?? N2N_MAX_MESSAGE_BYTES,
        };
        this.guard = new N2NStateGuard("KeepAlive", (reason) => this.abort(reason));
        this.guard.enter("StClient", this.limit);
        this.onPayload = (payload, header) => {
            if (isN2NInitiatorFrame(header)) this.handlePayload(payload);
        };
        this.mplexer.on(MiniProtocol.KeepAlive, this.onPayload);
    }

    private abort(reason: string): void {
        if (this.disposed) return;
        log.warn(`${reason}; closing connection`);
        this.dispose();
        try { this.mplexer.close?.({ closeSocket: true }); } catch { /* ignore */ }
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.queued = undefined;
        this.guard.dispose();
        this.mplexer.off(MiniProtocol.KeepAlive, this.onPayload);
    }

    private handlePayload(payload: Uint8Array): void {
        if (this.disposed) return;
        const bytes = this.queued
            ? Uint8Array.from([...this.queued, ...payload])
            : payload;
        let offset = 0;
        while (offset < bytes.length) {
            let parsed: { parsed: CborObj; offset: number };
            try {
                parsed = Cbor.parseWithOffset(bytes.subarray(offset));
            } catch {
                const rest = bytes.subarray(offset).length;
                if (rest > this.limit.maxBytes) { this.abort(`partial message of ${rest} bytes exceeds ${this.limit.maxBytes}`); return; }
                this.queued = bytes.subarray(offset).slice();
                return;
            }
            if (!this.guard.fits(parsed.offset)) return;
            offset += parsed.offset;
            const message = keepAliveMessageFromCborObj(parsed.parsed);
            if (message instanceof KeepAliveRequest) {
                sendN2NResponder(
                    this.mplexer,
                    MiniProtocol.KeepAlive,
                    new KeepAliveResponse({ cookie: message.cookie }).toCborBytes(),
                );
                this.guard.enter("StClient", this.limit);
            } else if (message instanceof KeepAliveDone) {
                this.dispose();
                return;
            } else {
                this.abort(`unexpected ${message?.constructor?.name ?? "message"} from client`);
                return;
            }
        }
        this.queued = undefined;
    }
}
