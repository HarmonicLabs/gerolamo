/**
 * opcert-reuse (compact) certificate registry: an introduction header carries the cold key +
 * signature (auth `[[coldVkey, sig]]`), later headers of the same hot key/counter/period reuse
 * it (auth `[]`). Validating a reuse header needs the set of introductions an ancestor saw —
 * the keys are `poolHash|hotVkey|counter|kesPeriod` (gouroboros LookupIntroducedOpCert).
 */
import { Cbor, CborBytes, CborTag, CborUInt, LazyCborArray } from "@harmoniclabs/cbor";
import { toHex } from "@harmoniclabs/uint8array-utils";
import type { PqHeaderBody } from "./header";

export interface PqOpcertRef {
    readonly poolHash: string;
    readonly hotVkey: string;
    readonly counter: number | bigint;
    readonly kesPeriod: number | bigint;
}

export function opcertReuseKey(r: PqOpcertRef): string {
    return `${r.poolHash}|${r.hotVkey}|${String(r.counter)}|${String(r.kesPeriod)}`;
}

/** Introduction key of a decoded PQ header body (compact auth carrying cold key + sig), else null. */
export function introKeyOfPqBody(body: Pick<PqHeaderBody, "issuerPubKey" | "opCert">): string | null {
    const oc = body.opCert;
    if (!oc.compact || oc.signature === null) return null;
    return opcertReuseKey({
        poolHash: toHex(body.issuerPubKey),
        hotVkey: toHex(oc.kesPubKey),
        counter: oc.sequenceNumber,
        kesPeriod: oc.kesPeriod,
    });
}

function rawBytes(raw: Uint8Array): Uint8Array {
    const o = Cbor.parse(raw);
    if (!(o instanceof CborBytes)) throw new Error("not bytes");
    return o.bytes;
}

function rawUint(raw: Uint8Array): number {
    const o = Cbor.parse(raw);
    if (!(o instanceof CborUInt)) throw new Error("not uint");
    return Number(o.num);
}

/**
 * Introduction key carried by a ChainSync rollForward message
 * (`[2, [eraIdx, #6.24(header)], tip]`) — null for reuse headers, other eras or other shapes.
 * Cheaper than a full header decode: only the opcert auth array and its key fields are read.
 */
export function introCertFromRollForward(rf: Uint8Array): string | null {
    try {
        const top = Cbor.parseLazy(rf);
        if (!(top instanceof LazyCborArray) || top.array.length < 2) return null;
        // full MsgRollForward (`[2, [eraIdx, #6.24(header)], tip]`) or just its data payload (`[eraIdx, #6.24]`)
        let data: LazyCborArray;
        const firstObj = Cbor.parse(top.array[0]!);
        if (firstObj instanceof CborUInt && firstObj.num === 2n && top.array.length >= 3) {
            const d = Cbor.parseLazy(top.array[1]!);
            if (!(d instanceof LazyCborArray) || d.array.length !== 2) return null;
            data = d;
        } else {
            if (top.array.length !== 2) return null;
            data = top;
        }
        const eraObj = Cbor.parse(data.array[0]!);
        if (!(eraObj instanceof CborUInt) || eraObj.num !== 7n) return null; // Dijkstra HFC index (on-wire era idx)
        const tagged = Cbor.parse(data.array[1]!);
        if (!(tagged instanceof CborTag) || Number(tagged.tag) !== 24 || !(tagged.data instanceof CborBytes)) return null;
        const hdr = Cbor.parseLazy(tagged.data.bytes);
        if (!(hdr instanceof LazyCborArray) || hdr.array.length < 2) return null;
        const body = Cbor.parseLazy(hdr.array[0]!);
        if (!(body instanceof LazyCborArray) || body.array.length < 9) return null;
        const opcert = Cbor.parseLazy(body.array[8]!);
        if (!(opcert instanceof LazyCborArray) || opcert.array.length < 4) return null;
        const authRaw = opcert.array[3]!;
        if (authRaw[0] !== 0x81) return null; // `81` (array of 1) = introduction; `80` (empty array) = reuse
        return opcertReuseKey({
            poolHash: toHex(rawBytes(body.array[3]!)),
            hotVkey: toHex(rawBytes(opcert.array[0]!)),
            counter: rawUint(opcert.array[1]!),
            kesPeriod: rawUint(opcert.array[2]!),
        });
    } catch {
        return null;
    }
}
