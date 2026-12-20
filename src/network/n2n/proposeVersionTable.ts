import { VersionData } from "@harmoniclabs/ouroboros-miniprotocols-ts";

/**
 * NtN handshake version table: 7..10 (magic, diffusion), 11..16 (magic, diffusion,
 * peerSharing, query). Version 16 matters beyond its own data: the peer runs the
 * Leios mini-protocols (leios-notify 18, leios-fetch 19) only on a connection that
 * negotiated NtN v16+, so the library's 7..14 default leaves the peer with no
 * protocol-19 client and it resets the connection on the first request.
 * The Peras flag is v17's extra field (w51), so v16 stays 4-field.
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
    for (const v of [11, 12, 13, 14, 15, 16]) table[v] = new VersionData(opts);
    return table;
}
