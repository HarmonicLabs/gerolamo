import { CborArray, CborSimple, CborUInt } from "@harmoniclabs/cbor";
import { VersionData } from "@harmoniclabs/ouroboros-miniprotocols-ts";

/** Node-to-node v16 version data: the v13+ four fields plus the Peras capability flag. */
class VersionDataNtN16 extends VersionData {
    readonly perasSupport: boolean;
    constructor(d: {
        networkMagic: number;
        initiatorOnlyDiffusionMode: boolean;
        peerSharing: boolean;
        query: boolean;
        perasSupport: boolean;
    }) {
        super(d);
        this.perasSupport = d.perasSupport;
    }
    clone(): VersionDataNtN16 {
        return new VersionDataNtN16({
            networkMagic: this.networkMagic,
            initiatorOnlyDiffusionMode: this.initiatorOnlyDiffusionMode,
            peerSharing: this.peerSharing,
            query: this.query,
            perasSupport: this.perasSupport,
        });
    }
    toCborObj(): CborArray {
        return new CborArray([
            new CborUInt(this.networkMagic),
            new CborSimple(this.initiatorOnlyDiffusionMode),
            new CborUInt(this.peerSharing ? 1 : 0),
            new CborSimple(this.query),
            new CborSimple(this.perasSupport),
        ]);
    }
}

/**
 * NtN handshake version table: 7..10 (magic, diffusion), 11..15 (magic, diffusion,
 * peerSharing, query), 16 (adds the Peras flag). Version 16 matters beyond capability
 * bits: a node runs the Leios mini-protocols (leios-notify 18, leios-fetch 19) only on
 * a connection that negotiated NtN v16+, so an old table capped at 14 negotiates 14
 * and the peer resets the connection on the first protocol-19 request.
 */
export function buildN2NProposeTable(opts: {
    networkMagic: number;
    initiatorOnlyDiffusionMode: boolean;
    peerSharing: boolean;
    query: boolean;
}): Record<number, VersionData> {
    const table: Record<number, VersionData> = {};
    for (const v of [7, 8, 9, 10]) {
        table[v] = new VersionData(opts, { includePeerSharing: false, includeQuery: false });
    }
    for (const v of [11, 12, 13, 14, 15]) table[v] = new VersionData(opts);
    table[16] = new VersionDataNtN16({ ...opts, perasSupport: false });
    return table;
}
