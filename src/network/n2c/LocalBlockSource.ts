import type { ChainPoint, ChainTip } from "@harmoniclabs/ouroboros-miniprotocols-ts";
import type { ChunkRelayChainStore } from "../n2n/ChunkRelayChainStore";
import type { RelayBlock, RelayChainStore, RelayHeader, RelayIntersection } from "../n2n/RelayChainStore";

const READ_AHEAD = 100;

/**
 * LocalChainSync's whole-block chain over the chunk store: serve the first block of a small
 * read-ahead window and buffer the immutable rest. Volatile blocks near the tip are re-read so a
 * fork is seen.
 */
export class LocalBlockSource implements RelayChainStore {
    private ahead: RelayHeader[] = [];

    constructor(private readonly store: ChunkRelayChainStore) {}

    getTip(): Promise<ChainTip> {
        return this.store.getTip();
    }

    findIntersect(points: readonly ChainPoint[]): Promise<RelayIntersection | undefined> {
        return this.store.findIntersect(points);
    }

    getBlockRange(): Promise<RelayBlock[] | undefined> {
        return Promise.resolve(undefined);
    }

    async getNextHeader(after: ChainPoint): Promise<RelayHeader | undefined> {
        const hash = after.blockHeader?.hash;
        const next = this.ahead[0];
        if (hash && next?.prevHash && Buffer.from(next.prevHash).equals(Buffer.from(hash))) {
            return this.ahead.shift();
        }
        const blocks = await this.store.getNextBlocks(after, READ_AHEAD);
        this.ahead = blocks.slice(1).filter((b) => b.immutable);
        return blocks[0];
    }
}
