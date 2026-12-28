import { settings } from "../../config/settings";
import { Cbor, type CborObj } from "@harmoniclabs/cbor";
import {
    ChainPoint,
    ChainSyncAwaitReply,
    ChainSyncFindIntersect,
    ChainSyncIntersectFound,
    ChainSyncIntersectNotFound,
    ChainSyncMessageDone,
    ChainSyncRequestNext,
    ChainSyncRollBackwards,
    ChainSyncRollForward,
    MiniProtocol,
    Multiplexer,
    type MultiplexerHeader,
    chainSyncMessageFromCborObj,
} from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { logger } from "../../utils/logger";
import { isN2NInitiatorFrame, sendN2NResponder } from "./N2NDirection";
import type { RelayChainStore, RelayHeader } from "./RelayChainStore";
import { noteServed } from "../nodeMetrics";
import { N2N_MAX_MESSAGE_BYTES, N2NStateGuard } from "./n2nStateGuard";

const log = logger.child("n2n.chainsync");

/** First messages of each session are traced at info level (env --no-trace-n2n-chain-sync disables). */
/** First chain-sync messages traced per inbound peer (--no-trace-n2n-chain-sync: none). */
const traceMessages = (): number => (settings().traceN2nChainSync ? 12 : 0);

export interface N2NChainSyncHostOptions {
    /** Peer label for the trace lines. */
    peer?: string;
    pollIntervalMs?: number;
    /** Mini-protocol to serve on; the local socket uses LocalChainSync with whole blocks. */
    protocol?: MiniProtocol;
    /** Per-state timeouts (network-spec Table 3.6); overridden in tests. */
    timeouts?: Partial<{ idleMs: number; canAwaitMs: number; mustReplyMs: number; intersectMs: number }>;
    maxMessageBytes?: number;
}

export class N2NChainSyncHost {
    private readonly mplexer: Multiplexer;
    private readonly store: RelayChainStore;
    private readonly pollIntervalMs: number;
    private readonly protocol: MiniProtocol;
    private readonly listener: (
        chunk: Uint8Array,
        header?: MultiplexerHeader,
    ) => void;
    private cursor: ChainPoint = ChainPoint.origin;
    /**
     * The intersection just agreed: the first reply to the next MsgRequestNext is a
     * MsgRollBackward to it (network spec §3.7; the library server and our own client do it).
     * Skipping it made strict peers drop us two seconds into every session (2026-09-14
     * 01:30 UTC: 65.108.41.222 reconnected dozens of times, ran chain-sync, never fetched).
     */
    private pendingRollback: ChainPoint | null = null;
    /** Points this session served (oldest first, bounded): where to roll the client back to when our chain switches branches. */
    private readonly served: ChainPoint[] = [];
    private static readonly SERVED_HISTORY = 2200; // a rollback never goes deeper than k (2160 on mainnet)
    private readonly peer: string;
    private traced = 0;
    private previousBytes: Uint8Array | undefined;
    private handleChain: Promise<void> = Promise.resolve();
    private pollTimer: ReturnType<typeof setTimeout> | undefined;
    private disposed = false;
    private readonly guard: N2NStateGuard;
    private readonly maxMessageBytes: number;
    /**
     * MsgRequestNext received and not yet answered with a RollForward / RollBackward. A client may pipeline
     * several (ours does while catching up); each gets its own MsgAwaitReply when we are at the tip, and the
     * poll keeps answering them one header at a time until none is owed. Bug 392: answering only the first
     * left the rest unanswered for ever — the server relay's session to the producer died a minute after it
     * started (2026-10-10), so the producer's blocks never reached the relay.
     */
    private owed = 0;
    /** True from an AwaitReply until every owed request gets its RollForward / RollBackward: the
     *  protocol allows one AwaitReply outstanding at a time (Ogmios drops the client on a second). */
    private waiting = false;

    constructor(
        mplexer: Multiplexer,
        store: RelayChainStore,
        options: N2NChainSyncHostOptions = {},
    ) {
        this.mplexer = mplexer;
        this.store = store;
        this.peer = options.peer ?? "peer";
        this.pollIntervalMs = Math.max(10, options.pollIntervalMs ?? 250);
        this.protocol = options.protocol ?? MiniProtocol.ChainSync;
        this.maxMessageBytes = options.maxMessageBytes ?? N2N_MAX_MESSAGE_BYTES;
        this.guard = new N2NStateGuard(`ChainSync ${this.peer}`, (reason) => this.abort(reason));
        const timeouts = {
            idleMs: options.timeouts?.idleMs ?? 3_673_000,
            canAwaitMs: options.timeouts?.canAwaitMs ?? 10_000,
            mustReplyMs: options.timeouts?.mustReplyMs ?? 269_000, // spec: random 135-269 s
            intersectMs: options.timeouts?.intersectMs ?? 10_000,
        };
        this.limits = {
            StIdle: { timeoutMs: timeouts.idleMs, maxBytes: this.maxMessageBytes },
            StCanAwait: { timeoutMs: timeouts.canAwaitMs, maxBytes: this.maxMessageBytes },
            StMustReply: { timeoutMs: timeouts.mustReplyMs, maxBytes: this.maxMessageBytes },
            StIntersect: { timeoutMs: timeouts.intersectMs, maxBytes: this.maxMessageBytes },
        };
        this.guard.enter("StIdle", this.limits.StIdle!);
        this.listener = (chunk, header) => {
            if (isN2NInitiatorFrame(header)) this.onChunk(chunk);
        };
        this.mplexer.on(this.protocol, this.listener as any);
    }

    private readonly limits: Record<string, { timeoutMs: number; maxBytes: number }>;

    private enter(state: "StIdle" | "StCanAwait" | "StMustReply" | "StIntersect"): void {
        if (!this.disposed) this.guard.enter(state, this.limits[state]!);
    }

    private abort(reason: string): void {
        if (this.disposed) return;
        log.warn(`ChainSync host ${this.peer}: ${reason}; closing connection`);
        this.dispose();
        try { this.mplexer.close?.({ closeSocket: true }); } catch { /* ignore */ }
    }

    /** Slot the client has been served up to (null while it has not found an intersection). */
    cursorSlot(): number | null {
        const s = this.cursor?.blockHeader?.slotNumber;
        return s == null ? null : Number(s);
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        if (this.pollTimer) clearTimeout(this.pollTimer);
        this.pollTimer = undefined;
        this.guard.dispose();
        try {
            this.mplexer.off(this.protocol, this.listener as any);
        } catch {
            /* ignore */
        }
    }

    private trace(direction: "←" | "→", what: string): void {
        if (this.traced >= traceMessages()) return;
        this.traced++;
        log.info(`ChainSync host ${this.peer} ${direction} ${what}`);
    }

    private send(message: { toCborBytes(): Uint8Array }): void {
        if (this.disposed) return;
        this.trace("→", describe(message));
        sendN2NResponder(
            this.mplexer,
            this.protocol,
            message.toCborBytes(),
        );
    }

    private onChunk(chunk: Uint8Array): void {
        let data = chunk;
        if (this.previousBytes) {
            const joined = new Uint8Array(this.previousBytes.length + chunk.length);
            joined.set(this.previousBytes);
            joined.set(chunk, this.previousBytes.length);
            data = joined;
            this.previousBytes = undefined;
        }

        while (data.length > 0) {
            let parsed: CborObj;
            let offset: number;
            try {
                const result = Cbor.parseWithOffset(data);
                parsed = result.parsed;
                offset = result.offset;
            } catch {
                if (data.length > this.maxMessageBytes) { this.abort(`partial message of ${data.length} bytes exceeds ${this.maxMessageBytes}`); return; }
                this.previousBytes = Uint8Array.prototype.slice.call(data);
                return;
            }
            if (!this.guard.fits(offset)) return;
            const message = chainSyncMessageFromCborObj(parsed);
            this.trace("←", describe(message));
            const run = this.handleChain.then(() => this.handleMessage(message));
            this.handleChain = run.catch((error) => {
                log.error("ChainSync request failed:", error);
                this.dispose();
            });
            if (offset >= data.length) return;
            data = data.subarray(offset);
        }
    }

    private async handleMessage(message: unknown): Promise<void> {
        if (message instanceof ChainSyncFindIntersect) {
            this.enter("StIntersect");
            const tip = await this.store.getTip();
            const found = await this.store.findIntersect([...message.points]);
            if (!found) {
                this.send(new ChainSyncIntersectNotFound({ tip }));
                this.enter("StIdle");
                return;
            }
            this.cursor = found.point;
            this.pendingRollback = found.point;
            this.served.length = 0;
            this.remember(found.point);
            this.send(new ChainSyncIntersectFound({ point: found.point, tip }));
            this.enter("StIdle");
            return;
        }
        if (message instanceof ChainSyncRequestNext) {
            this.owed++;
            if (this.pendingRollback) {
                const point = this.pendingRollback;
                this.pendingRollback = null;
                this.owed--;
                this.send(new ChainSyncRollBackwards({ point, tip: await this.store.getTip() }));
                this.enter("StIdle");
                return;
            }
            if (this.pollTimer) { this.send(new ChainSyncAwaitReply()); return; } // already waiting at the tip for an earlier request: this one waits too
            this.enter("StCanAwait");
            await this.sendNextOrAwait();
            return;
        }
        if (message instanceof ChainSyncMessageDone) this.dispose();
    }

    private async sendNextOrAwait(): Promise<void> {
        const next = await this.store.getNextHeader(this.cursor);
        if (next) {
            if (await this.rolledBackInstead(next)) return;
            await this.sendHeader(next);
            this.enter("StIdle");
            return;
        }
        this.send(new ChainSyncAwaitReply());
        this.enter("StMustReply");
        this.schedulePoll();
    }

    /** How many MsgRequestNext are waiting for a reply (tests, stats). */
    get owedReplies(): number {
        return this.owed;
    }

    private remember(point: ChainPoint): void {
        this.served.push(point);
        if (this.served.length > N2NChainSyncHost.SERVED_HISTORY) this.served.shift();
    }

    /**
     * The next header of our chain does not extend the client's position: our chain switched branches
     * below it (a rollback, a fork switch). The next message must be MsgRollBackward to the newest point
     * we served that is still on our chain — the stores serve by slot, and a header from the other branch
     * made strict clients drop us (bug 287: the cardano-node relay's UnexpectedPrevHash on the producer,
     * 2026-09-29 10:04:05 UTC). Returns true when it sent the rollback.
     */
    private async rolledBackInstead(next: RelayHeader): Promise<boolean> {
        const cur = this.cursor.blockHeader;
        if (!cur || next.prevHash === undefined) return false;
        if (next.prevHash && Buffer.from(next.prevHash).equals(Buffer.from(cur.hash))) return false;
        const back = await this.store.findIntersect([...this.served].reverse());
        if (!back) {
            log.warn(`ChainSync host ${this.peer}: our chain left the client's position (slot ${cur.slotNumber}) and none of the ${this.served.length} point(s) served this session is on it any more`);
            return false;
        }
        if (pointEq(back.point, this.cursor)) return false; // the client's position is still on our chain: a gap in the store, not a fork
        while (this.served.length && !pointEq(this.served[this.served.length - 1]!, back.point)) this.served.pop();
        this.cursor = back.point;
        this.owed = Math.max(0, this.owed - 1);
        this.send(new ChainSyncRollBackwards({ point: back.point, tip: await this.store.getTip() }));
        this.enter("StIdle");
        return true;
    }

    private async sendHeader(header: RelayHeader): Promise<void> {
        const tip = await this.store.getTip();
        this.cursor = header.point;
        this.remember(header.point);
        this.owed = Math.max(0, this.owed - 1);
        this.send(new ChainSyncRollForward({ data: header.data, tip }));
        noteServed("header");
    }

    private schedulePoll(): void {
        if (this.pollTimer || this.disposed) return;
        this.pollTimer = setTimeout(() => {
            this.pollTimer = undefined;
            void this.pollForNext();
        }, this.pollIntervalMs);
    }

    private async pollForNext(): Promise<void> {
        if (this.disposed) return;
        try {
            // Answer every owed request we can now; the rest wait for the next poll (bug 392).
            let answered = 0;
            while (this.owed > 0) {
                const next = await this.store.getNextHeader(this.cursor);
                if (!next) break;
                if (await this.rolledBackInstead(next)) { answered++; continue; } // the rollback answered one request
                await this.sendHeader(next);
                answered++;
            }
            if (this.owed === 0) { this.enter("StIdle"); return; }
        } catch (error) {
            log.warn("tip poll failed:", error);
        }
        this.schedulePoll();
    }
}

function pointStr(p: any): string {
    const h = p?.blockHeader;
    return h ? `${String(h.slotNumber)}:${Buffer.from(h.hash ?? new Uint8Array()).toString("hex").slice(0, 8)}` : "origin";
}
function describe(m: any): string {
    if (m instanceof ChainSyncFindIntersect) return `FindIntersect ${m.points.length} point(s) [${m.points.slice(0, 3).map(pointStr).join(", ")}${m.points.length > 3 ? ", …" : ""}]`;
    if (m instanceof ChainSyncIntersectFound) return `IntersectFound ${pointStr(m.point)} tip ${pointStr(m.tip?.point)}#${String(m.tip?.blockNo)}`;
    if (m instanceof ChainSyncIntersectNotFound) return `IntersectNotFound tip ${pointStr(m.tip?.point)}`;
    if (m instanceof ChainSyncRequestNext) return "RequestNext";
    if (m instanceof ChainSyncRollBackwards) return `RollBackward ${pointStr(m.point)} tip ${pointStr(m.tip?.point)}#${String(m.tip?.blockNo)}`;
    if (m instanceof ChainSyncRollForward) return `RollForward tip ${pointStr(m.tip?.point)}#${String(m.tip?.blockNo)}`;
    if (m instanceof ChainSyncAwaitReply) return "AwaitReply";
    if (m instanceof ChainSyncMessageDone) return "Done";
    return String(m?.constructor?.name ?? m);
}

function pointEq(a: ChainPoint, b: ChainPoint): boolean {
    const x = a.blockHeader, y = b.blockHeader;
    if (!x || !y) return !x && !y;
    return BigInt(x.slotNumber) === BigInt(y.slotNumber) && Buffer.from(x.hash).equals(Buffer.from(y.hash));
}
