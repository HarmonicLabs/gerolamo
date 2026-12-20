/**
 * Fetches Leios endorser blocks over N2N protocol 19 (leios-fetch) for the
 * certified closure in BlockApplication: MsgBlockRequest(point) returns the
 * manifest (EB references map), then all tx windows are requested with
 * MsgBlockTxsRequest and reassembled into a DijkstraEndorserBlock whose
 * hash/size must match the parent header's eb_references_announcement.
 *
 * Wire contracts: ref-gouroboros/ledger/common/leios_endorser_block.go
 * (manifest is [map hash=>size] or a bare map) and
 * ref-dingo/ouroboros/leiosnotify.go:leiosWindowNeededMask (MSB-first bitmaps:
 * window offset 0 is bit 63).
 */
import { DijkstraEndorserBlock, DijkstraTx } from "@harmoniclabs/cardano-ledger-ts";
import { Cbor, CborArray, CborBytes, CborMap } from "@harmoniclabs/cbor";
import { toHex } from "@harmoniclabs/uint8array-utils";
import type { PeerClient } from "../network/PeerClient";
import type { LeiosEbClosure, LeiosEbRef, LeiosEbTxFetcher } from "./BlockApplication";
import { logger } from "../utils/logger";

export const LEIOS_TX_FETCH_WINDOW = 64;

/** Number of transaction references in a manifest CBOR (`[map]` or bare `map`). */
export function countLeiosManifestTxs(raw: Uint8Array): number {
    let parsed: { parsed: unknown; offset: number };
    try {
        parsed = Cbor.parseWithOffset(raw);
    } catch (e) {
        throw new Error(`leios manifest: malformed CBOR: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (parsed.offset !== raw.length) throw new Error("leios manifest: trailing CBOR bytes");
    let refs: unknown = parsed.parsed;
    if (refs instanceof CborArray) {
        if (refs.array.length !== 1) {
            throw new Error(`leios manifest: expected 1 component, got ${refs.array.length}`);
        }
        refs = refs.array[0];
    }
    if (!(refs instanceof CborMap)) throw new Error("leios manifest: expected a references map");
    for (const { k } of refs.map) {
        if (!(k instanceof CborBytes) || k.bytes.length !== 32) {
            throw new Error("leios manifest: reference hash must be a 32-byte byte string");
        }
    }
    return refs.map.length;
}

/** Full request bitmap for every index < txCount; partial windows are MSB-aligned. */
export function allTxsBitmaps(txCount: number): Map<number, bigint> {
    const bitmaps = new Map<number, bigint>();
    if (!Number.isSafeInteger(txCount) || txCount < 0) throw new Error(`leios: invalid tx count ${txCount}`);
    const windows = Math.ceil(txCount / LEIOS_TX_FETCH_WINDOW);
    for (let w = 0; w < windows; w++) {
        const n = Math.min(LEIOS_TX_FETCH_WINDOW, txCount - w * LEIOS_TX_FETCH_WINDOW);
        const mask = n === 64 ? 0xffffffffffffffffn : ((1n << BigInt(n)) - 1n) << BigInt(64 - n);
        bitmaps.set(w, mask);
    }
    return bitmaps;
}

export interface LeiosEbFetcherDeps {
    /** Peers to try, best first (hot peers). */
    peers(): readonly PeerClient[];
    /** Test seam: decode raw tx bytes into Dijkstra txs; defaults to DijkstraTx.fromCbor. */
    decode?(txsRaw: readonly Uint8Array[]): readonly DijkstraTx[];
    /** Test seam: rebuild the EB from decoded txs and the fetched manifest; defaults to DijkstraEndorserBlock.fromCbor(manifest, txs). */
    assemble?(txs: readonly DijkstraTx[], manifestRaw: Uint8Array): { hash: Uint8Array; size: number };
    maxCacheBytes?: number;
    maxCacheEntries?: number;
}

function decodeBlockTx(raw: Uint8Array): DijkstraTx {
    // Leios txs are block-format (`[body, witnesses, aux, is_valid]`); DijkstraTx.fromCbor is the
    // mempool form and rejects is_valid=false, which endorser blocks can carry.
    const parsed = Cbor.parseWithOffset(raw);
    if (parsed.offset !== raw.length) throw new Error("leios: block-format tx has trailing CBOR bytes");
    if (!(parsed.parsed instanceof CborArray)) throw new Error("leios: block-format tx must be a CBOR array");
    return DijkstraTx.fromBlockTransactionCborObj(parsed.parsed, raw);
}

function defaultDecode(txsRaw: readonly Uint8Array[]): readonly DijkstraTx[] {
    return txsRaw.map(decodeBlockTx);
}

function defaultAssemble(txs: readonly DijkstraTx[], manifestRaw: Uint8Array): { hash: Uint8Array; size: number } {
    // The manifest keeps the EB's transaction order (not hash-sorted): fromTransactions sorts
    // its references and would hash differently from the producer's announcement.
    const eb = DijkstraEndorserBlock.fromCbor(manifestRaw, txs as any);
    return { hash: eb.hash, size: eb.size };
}

export function createLeiosEbFetcher(deps: LeiosEbFetcherDeps): LeiosEbTxFetcher {
    const decode = deps.decode ?? defaultDecode;
    const assemble = deps.assemble ?? defaultAssemble;
    const maxBytes = deps.maxCacheBytes ?? 64 * 1024 * 1024;
    const maxEntries = deps.maxCacheEntries ?? 32;
    const cache = new Map<string, { closure: LeiosEbClosure; bytes: number }>();
    let cachedBytes = 0;

    function remember(key: string, closure: LeiosEbClosure, bytes: number): void {
        if (bytes > maxBytes) return;
        cache.set(key, { closure, bytes });
        cachedBytes += bytes;
        while (cache.size > maxEntries || cachedBytes > maxBytes) {
            const oldest = cache.keys().next().value as string | undefined;
            if (oldest === undefined) break;
            cachedBytes -= cache.get(oldest)!.bytes;
            cache.delete(oldest);
        }
    }

    return async (ref: LeiosEbRef, slot: number): Promise<LeiosEbClosure | null> => {
        const key = toHex(ref.hash);
        const hit = cache.get(key);
        if (hit) {
            // refresh LRU position
            cache.delete(key);
            cache.set(key, hit);
            return hit.closure;
        }
        if (!ref.point) {
            logger.error(`leios: EB ${key} has no announcing point (slot ${slot})`);
            return null;
        }
        const point = { slot: ref.point.slot, hash: ref.point.hash };
        const peers = deps.peers();
        let lastErr: unknown = null;
        for (const peer of peers) {
            try {
                const manifestRaw = await peer.leiosFetchClient.fetchManifest(point);
                const count = countLeiosManifestTxs(manifestRaw);
                if (count === 0) throw new Error("leios manifest has no transaction references");
                const txsRaw = await peer.leiosFetchClient.fetchTxs(point, allTxsBitmaps(count));
                if (txsRaw.length !== count) {
                    throw new Error(`leios-fetch returned ${txsRaw.length} txs, manifest lists ${count}`);
                }
                const txs = decode(txsRaw);
                const eb = assemble(txs, manifestRaw);
                if (toHex(eb.hash) !== key || eb.size !== ref.size) {
                    throw new Error(
                        `EB mismatch: want ${key.slice(0, 16)}…/${ref.size}, got ${toHex(eb.hash).slice(0, 16)}…/${eb.size}`,
                    );
                }
                const closure: LeiosEbClosure = { hash: eb.hash, size: eb.size, transactions: txs };
                remember(key, closure, txsRaw.reduce((n, t) => n + t.length, 0));
                return closure;
            } catch (e) {
                lastErr = e;
            }
        }
        logger.error(
            `leios: EB ${key} (${ref.size} bytes, announced at slot ${point.slot}) unavailable from ${peers.length} peer(s): ${
                lastErr instanceof Error ? lastErr.message : String(lastErr)
            }`,
        );
        return null;
    };
}
