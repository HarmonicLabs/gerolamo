/**
 * Per-state protocol limits from the node-to-node network spec (§2.1.3, Tables 3.5/3.6, 3.8,
 * 3.10-3.12). A timeout or oversized message SHOULD tear the connection down.
 */
export interface N2NStateLimit {
    timeoutMs: number;
    maxBytes: number;
}

/** Byte limits from the spec tables; timeouts are shared with `N2N_STATE_TIMEOUTS`. */
export const N2N_MAX_MESSAGE_BYTES = 65_535;
export const N2N_MAX_BLOCK_MESSAGE_BYTES = 2_500_000;
export const N2N_MAX_TXSUBMISSION_CONTROL_BYTES = 5_760;

export class N2NStateGuard {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private state = "";
    private limit: N2NStateLimit | null = null;

    constructor(
        private readonly label: string,
        private readonly onViolation: (reason: string) => void,
    ) {}

    get currentState(): string {
        return this.state;
    }

    /** Enter a protocol state: (re)arm its timeout and set the byte limit for messages in it. */
    enter(state: string, limit: N2NStateLimit): void {
        this.clearTimer();
        this.state = state;
        this.limit = limit;
        if (limit.timeoutMs > 0) {
            this.timer = setTimeout(() => this.violate(`${state} timed out after ${limit.timeoutMs} ms`), limit.timeoutMs);
            this.timer.unref?.();
        }
    }

    /** Whether `bytes` fits the limit of the current state. */
    fits(bytes: number): boolean {
        if (!this.limit || bytes <= this.limit.maxBytes) return true;
        this.violate(`${this.state} message of ${bytes} bytes exceeds ${this.limit.maxBytes}`);
        return false;
    }

    get maxBytes(): number {
        return this.limit?.maxBytes ?? N2N_MAX_MESSAGE_BYTES;
    }

    dispose(): void {
        this.clearTimer();
        this.state = "";
        this.limit = null;
    }

    private clearTimer(): void {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }
    }

    private violate(reason: string): void {
        if (!this.state) return;
        this.clearTimer();
        this.state = "";
        this.limit = null;
        this.onViolation(`${this.label}: ${reason}`);
    }
}
