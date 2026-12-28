/**
 * Strict CBOR scan for datum payloads.
 *
 * plutus-core (and so cardano-node) refuse two encodings that the vendored @harmoniclabs/cbor 2.1.0
 * accepts:
 *   - a tag 2 or 3 written with the wide 8-bit head (`d8 02` / `d8 03`) instead of `c2` / `c3`
 *     (cborg classifies a token by its initial byte: `d8` is a tag, not an integer);
 *   - an indefinite-length byte string whose chunk is itself indefinite (`5f 5f ff ff`).
 * A mempool that admits them can select a transaction in a block every cardano-node peer rejects.
 *
 * The walk is structural - never a byte search, because `d8 02` inside a bytestring payload is
 * just data - and descends into #6.24 bytestring payloads, where inline datums live. Structural
 * errors (invalid CBOR) are ignored here; the normal parser rejects those.
 */
export function strictDatumError(cbor: Uint8Array): string | null {
    try {
        walk(cbor);
    } catch (e: any) {
        if (e && e.strictDatum) return String(e.strictDatum);
    }
    return null;
}

function fail(msg: string): never {
    throw { strictDatum: msg };
}

function walk(bytes: Uint8Array): void {
    const N = bytes.length;
    let i = 0;
    const stack: Array<{ rem: number | null; map: boolean; count: number }> = [];
    const u = (n: number): number => {
        if (i + n > N) throw new Error("truncated");
        let v = 0;
        for (let k = 0; k < n; k++) v = v * 256 + bytes[i + k]!;
        i += n;
        return v;
    };
    const arg = (ai: number): number => {
        if (ai < 24) return ai;
        if (ai === 24) return u(1);
        if (ai === 25) return u(2);
        if (ai === 26) return u(4);
        if (ai === 27) {
            if (u(4) !== 0) throw new Error("length too large");
            return u(4);
        }
        throw new Error("bad argument");
    };
    // Count one completed item in the enclosing container. A finished definite container is
    // itself one item of its parent, so the loop keeps unwinding (audit slice 5: a nested definite
    // container was popped without decrementing its parent, and an indefinite map counted only
    // scalars, so a wide-head tag after an indefinite map bypassed the scan).
    const done = () => {
        while (stack.length) {
            const f = stack[stack.length - 1]!;
            if (f.rem !== null) {
                f.rem--;
                if (f.rem > 0) return;
                stack.pop();
                continue;
            }
            f.count++;
            return;
        }
    };

    while (true) {
        if (stack.length && stack[stack.length - 1]!.rem === 0) { stack.pop(); continue; }
        if (i >= N) {
            if (stack.length) throw new Error("truncated container");
            return;
        }
        const b = bytes[i++]!;
        if (b === 0xff) {
            const f = stack[stack.length - 1];
            if (!f || f.rem !== null) throw new Error("unexpected break");
            if (f.map && (f.count % 2) !== 0) throw new Error("odd map items");
            stack.pop();
            done();
            continue;
        }
        const mt = b >> 5;
        const ai = b & 31;
        if (ai === 31) {
            if (mt === 4) { stack.push({ rem: null, map: false, count: 0 }); continue; }
            if (mt === 5) { stack.push({ rem: null, map: true, count: 0 }); continue; }
            if (mt === 2 || mt === 3) {
                // indefinite byte/text string: every chunk must be definite
                while (true) {
                    if (i >= N) throw new Error("truncated indefinite string");
                    if (bytes[i] === 0xff) { i++; break; }
                    const cb = bytes[i++]!;
                    if ((cb >> 5) !== mt) throw new Error("chunk type mismatch");
                    const cai = cb & 31;
                    if (cai === 31) fail("nested indefinite byte string inside an indefinite string");
                    const len = arg(cai);
                    if (i + len > N) throw new Error("truncated chunk");
                    i += len;
                }
                done();
                continue;
            }
            throw new Error("bad indefinite item");
        }
        const n = arg(ai);
        if (mt === 0 || mt === 1) {
            done();
        } else if (mt === 2 || mt === 3) {
            if (i + n > N) throw new Error("truncated string");
            i += n;
            done();
        } else if (mt === 4) {
            if (n === 0) done(); else stack.push({ rem: n, map: false, count: 0 });
        } else if (mt === 5) {
            if (n === 0) done(); else stack.push({ rem: n * 2, map: true, count: 0 });
        } else if (mt === 6) {
            if (ai >= 24 && (n === 2 || n === 3)) fail(`tag ${n} encoded with the wide head (d8 0${n})`);
            if (n === 24) {
                // #6.24(bytes payload): descend into the payload (inline datums / scripts)
                if (i >= N) throw new Error("truncated tag 24");
                const cb = bytes[i++]!;
                const cmt = cb >> 5, cai = cb & 31;
                if (cmt !== 2 || cai === 31) throw new Error("tag 24 without a definite byte string");
                const len = arg(cai);
                if (i + len > N) throw new Error("truncated tag 24 payload");
                const payload = bytes.subarray(i, i + len);
                i += len;
                walk(payload); // structural errors inside are ignored by strictDatumError, strict ones are not
                done();
            }
            // any other tag: the tagged item follows as the next iteration
        } else if (mt === 7) {
            if (ai === 24) { /* simple value: argument already consumed */ }
            done();
        } else {
            throw new Error("bad major type");
        }
    }
}
