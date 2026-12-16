/**
 * Epoch-start nonce state check: before trusting the stored epoch-start state of epoch E, replay
 * epoch E-1 from its own start row (an imported/snapshot anchor, `startSlot != null`) through the
 * epoch end and compare the resulting evolving/candidate nonce with the stored values.
 *
 * Mainnet epoch 673, 2026-12-11: a torn chunk tail made the replay fold an orphan block, the stored
 * epoch-672 start state carried a wrong evolving nonce (890060b7 instead of 551161e2) and every
 * epoch-673 header failed its VRF check. Comparing eta0(E) alone would not have caught it (the
 * 671->672 nonce depended only on the frozen candidate), so the check compares etaV/etaC, the
 * TICKN-derived eta0(E) and the recorded lab nonce (ηh) of epoch E.
 */
import type { NonceEvolver } from "../utils/nonceEvolver";

export interface EpochStartCheck {
    status: "ok" | "mismatch" | "skipped";
    epoch: number;
    stored?: { etaV: string | null; etaC: string | null; eta0: string | null; labHex: string | null };
    replayed?: { etaV: string; etaC: string; eta0: string; labHex: string | null };
    reason?: string;
}

export interface EpochStartRow {
    etaVHex: string;
    etaCHex: string;
    startSlot: number | null;
    labHex: string | null;
}

export interface EpochStartCheckDeps {
    epoch: number;
    readStart: (epoch: number) => Promise<EpochStartRow | null>;
    readNonce: (epoch: number) => Promise<{ nonce_hex: string } | null>;
    firstSlotOf: (epoch: number) => number;
    makeEvolver: () => NonceEvolver;
    /** Fold the selected chain (ascending) in [fromSlot, toSlot] into `evolver`; must not persist TICKNs. */
    replay: (evolver: NonceEvolver, fromSlot: number, toSlot: number) => Promise<number>;
}

let lastCheck: EpochStartCheck | null = null;

/** The last check result (null before the first run); surfaced in /metrics. */
export function lastEpochStartCheck(): EpochStartCheck | null {
    return lastCheck;
}

export async function checkEpochStartState(deps: EpochStartCheckDeps): Promise<EpochStartCheck> {
    lastCheck = await runEpochStartCheck(deps);
    return lastCheck;
}

async function runEpochStartCheck(deps: EpochStartCheckDeps): Promise<EpochStartCheck> {
    const { epoch, readStart, readNonce, firstSlotOf, makeEvolver, replay } = deps;
    if (epoch <= 0) return { status: "skipped", epoch, reason: "no previous epoch" };
    const start = await readStart(epoch);
    const prev = await readStart(epoch - 1);
    const prevNonce = await readNonce(epoch - 1);
    if (!start || !start.etaVHex || !start.etaCHex) return { status: "skipped", epoch, reason: "no stored start state" };
    if (!prev || prev.startSlot == null) return { status: "skipped", epoch, reason: "epoch-1 has no replayable start row" };
    if (!prevNonce) return { status: "skipped", epoch, reason: "no stored eta0 for epoch-1" };
    const epochNonce = await readNonce(epoch);
    if (!epochNonce) return { status: "skipped", epoch, reason: "no stored eta0 for the epoch" };

    const evolver = makeEvolver();
    evolver.bootstrap(epoch - 1, prevNonce.nonce_hex, {
        etaVHex: prev.etaVHex,
        etaCHex: prev.etaCHex,
        etaHHex: prev.labHex,
        atSlot: prev.startSlot,
    });
    let snap: ReturnType<NonceEvolver["snapshot"]>;
    let tickn: ReturnType<NonceEvolver["tickn"]>;
    let after: ReturnType<NonceEvolver["snapshot"]>;
    try {
        await replay(evolver, prev.startSlot + 1, firstSlotOf(epoch) - 1);
        snap = evolver.snapshot();
        tickn = evolver.tickn(); // scratch only: derives epoch-start eta0 and the next carried lab nonce
        after = evolver.snapshot();
    } catch (err) {
        return { status: "skipped", epoch, reason: `replay failed: ${(err as Error)?.message ?? err}` };
    }
    const stored = { etaV: start.etaVHex, etaC: start.etaCHex, eta0: epochNonce.nonce_hex, labHex: start.labHex ?? null };
    const replayed = { etaV: snap.etaVHex, etaC: snap.etaCHex, eta0: tickn.eta0Hex, labHex: after.etaHHex };
    const same = (a: string | null, b: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
    // Normal TICKN rows do not record labHex (null = not recorded, checked only when present).
    const labOk = stored.labHex == null ? true : same(stored.labHex, replayed.labHex);
    const ok = same(stored.etaV, replayed.etaV) && same(stored.etaC, replayed.etaC) && same(stored.eta0, replayed.eta0) && labOk;
    return { status: ok ? "ok" : "mismatch", epoch, stored, replayed };
}
