import { settings } from "../config/settings";
/**
 * Keep-alive reply deadline (bug 395).
 *
 * A KeepAlive request that is never answered means the bearer is dead, whatever the socket says: over a VPN or NAT
 * a TCP session can stay ESTABLISHED for hours after the far end is gone (laptop node 3037, 2026-10-13 09:57–15:07
 * UTC: the server relay was restarted twice, no RST ever arrived, and the local-root session sat "hot" with no
 * headers for five hours). cardano-node closes such a connection when a reply is overdue (StServer time limit 60 s).
 *
 * The check runs on the keep-alive tick. A tick that fires much later than scheduled means our own event loop was
 * blocked (a long ledger step); replies may be sitting unread in the socket buffer, so that tick never judges.
 */
export const DEFAULT_KEEPALIVE_TIMEOUT_MS = 60_000;

/** --keepalive-timeout-ms (config keepAliveTimeoutMs). */
export function keepAliveTimeoutMs(configured: number = settings().keepAliveTimeoutMs): number {
    const v = Number(configured);
    return Number.isFinite(v) && v > 0 ? v : DEFAULT_KEEPALIVE_TIMEOUT_MS;
}

export type KeepAliveVerdict = "ok" | "late-tick" | "overdue";

/**
 * Client-side keep-alive discipline (network-spec §3.10.2): one request in flight at a time and a
 * response must echo the request's cookie; a mismatch is a protocol error.
 */
export class KeepAliveGate {
    private cookie = 0;
    private inFlight: number | null = null;

    constructor(private readonly onMismatch?: (expected: number | null, got: number) => void) {}

    get pending(): number | null {
        return this.inFlight;
    }

    /** Cookie for the next request, or null when one is still unanswered. */
    next(): number | null {
        if (this.inFlight !== null) return null;
        this.cookie = (this.cookie + 1) % 65536;
        this.inFlight = this.cookie;
        return this.inFlight;
    }

    /** Match a response cookie against the outstanding request. */
    response(cookie: number): boolean {
        if (this.inFlight === null || cookie !== this.inFlight) {
            this.onMismatch?.(this.inFlight, cookie);
            return false;
        }
        this.inFlight = null;
        return true;
    }

    reset(): void {
        this.inFlight = null;
    }
}

export function keepAliveVerdict(o: {
    now: number;
    lastReplyAt: number;
    lastTickAt: number;
    intervalMs: number;
    timeoutMs: number;
}): KeepAliveVerdict {
    if (o.now - o.lastTickAt > 2 * o.intervalMs) return "late-tick";
    return o.now - o.lastReplyAt > o.timeoutMs ? "overdue" : "ok";
}
