import { Cbor, type CborObj } from "@harmoniclabs/cbor";
import {
    BlockFetchBatchDone,
    BlockFetchBlock,
    BlockFetchClientDone,
    BlockFetchNoBlocks,
    BlockFetchRequestRange,
    BlockFetchStartBatch,
    MiniProtocol,
    Multiplexer,
    type MultiplexerHeader,
    blockFetchMessageFromCborObj,
} from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { logger } from "../../utils/logger";
import { isN2NInitiatorFrame, sendN2NResponder } from "./N2NDirection";
import { forgedAgoMs } from "../../pool/forgedBlocks";
import type { RelayChainStore } from "./RelayChainStore";
import { noteServed } from "../nodeMetrics";
import { N2N_MAX_BLOCK_MESSAGE_BYTES, N2N_MAX_MESSAGE_BYTES, N2NStateGuard } from "./n2nStateGuard";

const log = logger.child("n2n.blockfetch");

export interface N2NBlockFetchHostOptions {
    maxRangeBlocks?: number;
    /** Peer label for the "served our block" log line. */
    peer?: string;
    /** Per-state timeouts (network-spec Table 3.8); overridden in tests. */
    timeouts?: Partial<{ busyMs: number; streamingMs: number }>;
    maxControlBytes?: number;
    maxBlockBytes?: number;
}

export class N2NBlockFetchHost {
    private readonly mplexer: Multiplexer;
    private readonly store: RelayChainStore;
    private readonly maxRangeBlocks: number;
    private readonly peer: string;
    private readonly listener: (
        chunk: Uint8Array,
        header?: MultiplexerHeader,
    ) => void;
    private previousBytes: Uint8Array | undefined;
    private handleChain: Promise<void> = Promise.resolve();
    private disposed = false;
    private readonly guard: N2NStateGuard;
    private readonly limits: Record<string, { timeoutMs: number; maxBytes: number }>;

    constructor(
        mplexer: Multiplexer,
        store: RelayChainStore,
        options: N2NBlockFetchHostOptions = {},
    ) {
        this.mplexer = mplexer;
        this.store = store;
        this.peer = options.peer ?? "peer";
        this.maxRangeBlocks = Math.min(
            4_096,
            Math.max(1, Math.trunc(options.maxRangeBlocks ?? 256)),
        );
        this.limits = {
            StIdle: { timeoutMs: 0, maxBytes: options.maxControlBytes ?? N2N_MAX_MESSAGE_BYTES },
            StBusy: { timeoutMs: options.timeouts?.busyMs ?? 60_000, maxBytes: options.maxControlBytes ?? N2N_MAX_MESSAGE_BYTES },
            StStreaming: { timeoutMs: options.timeouts?.streamingMs ?? 60_000, maxBytes: options.maxBlockBytes ?? N2N_MAX_BLOCK_MESSAGE_BYTES },
        };
        this.guard = new N2NStateGuard(`BlockFetch ${this.peer}`, (reason) => this.abort(reason));
        this.guard.enter("StIdle", this.limits.StIdle!);
        this.listener = (chunk, header) => {
            if (isN2NInitiatorFrame(header)) this.onChunk(chunk);
        };
        this.mplexer.on(MiniProtocol.BlockFetch, this.listener);
    }

    private enter(state: "StIdle" | "StBusy" | "StStreaming"): void {
        if (!this.disposed) this.guard.enter(state, this.limits[state]!);
    }

    private abort(reason: string): void {
        if (this.disposed) return;
        log.warn(`BlockFetch host ${this.peer}: ${reason}; closing connection`);
        this.dispose();
        try { this.mplexer.close?.({ closeSocket: true }); } catch { /* ignore */ }
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.guard.dispose();
        try {
            this.mplexer.off(MiniProtocol.BlockFetch, this.listener);
        } catch {
            /* ignore */
        }
    }

    private send(message: { toCborBytes(): Uint8Array }): void {
        if (this.disposed) return;
        sendN2NResponder(
            this.mplexer,
            MiniProtocol.BlockFetch,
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
                if (data.length > this.limits.StIdle!.maxBytes) { this.abort(`partial message of ${data.length} bytes exceeds ${this.limits.StIdle!.maxBytes}`); return; }
                this.previousBytes = Uint8Array.prototype.slice.call(data);
                return;
            }
            if (!this.guard.fits(offset)) return;
            const message = blockFetchMessageFromCborObj(parsed);
            const run = this.handleChain.then(() => this.handleMessage(message));
            this.handleChain = run.catch((error) => {
                log.error("BlockFetch request failed:", error);
                this.send(new BlockFetchNoBlocks());
            });
            if (offset >= data.length) return;
            data = data.subarray(offset);
        }
    }

    private async handleMessage(message: unknown): Promise<void> {
        if (message instanceof BlockFetchClientDone) {
            this.dispose();
            return;
        }
        if (!(message instanceof BlockFetchRequestRange)) return;

        const fromSlot = message.from.blockHeader?.slotNumber;
        const toSlot = message.to.blockHeader?.slotNumber;
        if (
            fromSlot === undefined ||
            toSlot === undefined ||
            BigInt(fromSlot) > BigInt(toSlot)
        ) {
            this.send(new BlockFetchNoBlocks());
            return;
        }

        this.enter("StBusy");
        const blocks = await this.store.getBlockRange(
            message.from,
            message.to,
            this.maxRangeBlocks,
        );
        if (!blocks || blocks.length === 0) {
            this.send(new BlockFetchNoBlocks());
            this.enter("StIdle");
            return;
        }

        this.send(new BlockFetchStartBatch());
        this.enter("StStreaming");
        const maxBlockBytes = this.limits.StStreaming!.maxBytes;
        for (const block of blocks) {
            const size = (block as { blockData?: Uint8Array }).blockData?.length ?? 0;
            if (size > maxBlockBytes) { this.abort(`block of ${size} bytes exceeds ${maxBlockBytes}`); return; }
            this.send(new BlockFetchBlock({ blockData: block.blockData }));
            noteServed("block");
            try {
                const h = (block as any).point?.blockHeader?.hash;
                const hex = h instanceof Uint8Array ? Buffer.from(h).toString("hex") : typeof h === "string" ? h : null;
                const ago = hex ? forgedAgoMs(hex) : null;
                if (ago != null) logger.info(`Block fetch: served our block ${hex!.slice(0, 16)}… to ${this.peer} ${(ago / 1000).toFixed(1)} s after forging it`);
            } catch { /* logging only */ }
        }
        this.send(new BlockFetchBatchDone());
        this.enter("StIdle");
    }
}
