import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
    KeepAliveRequest,
    KeepAliveResponse,
    MiniProtocol,
    type Multiplexer,
} from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { N2NKeepAliveHost } from "./N2NKeepAliveHost";

class FakeMux extends EventEmitter {
    sent: Uint8Array[] = [];
    closed = false;
    send(payload: Uint8Array): void { this.sent.push(payload); }
    close(): void { this.closed = true; }
}

describe("N2NKeepAliveHost state limits", () => {
    test("echoes the request cookie and closes on the StClient timeout", async () => {
        const mux = new FakeMux();
        new N2NKeepAliveHost(mux as unknown as Multiplexer, { timeoutMs: 20 });
        mux.emit(MiniProtocol.KeepAlive as any, new KeepAliveRequest({ cookie: 42 }).toCborBytes());
        await Bun.sleep(0);
        expect(mux.sent).toHaveLength(1);
        const response = KeepAliveResponse.fromCborObj(
            (await import("@harmoniclabs/cbor")).Cbor.parse(mux.sent[0]!),
        );
        expect(response.cookie).toBe(42);
        expect(mux.closed).toBe(false);
        await Bun.sleep(40);
        expect(mux.closed).toBe(true);
    });

    test("closes on an oversized message or an unexpected message state", async () => {
        const mux = new FakeMux();
        new N2NKeepAliveHost(mux as unknown as Multiplexer, { maxMessageBytes: 2 });
        mux.emit(MiniProtocol.KeepAlive as any, new KeepAliveRequest({ cookie: 1 }).toCborBytes());
        await Bun.sleep(0);
        expect(mux.closed).toBe(true);
        expect(mux.sent).toHaveLength(0);

        const mux2 = new FakeMux();
        new N2NKeepAliveHost(mux2 as unknown as Multiplexer);
        mux2.emit(MiniProtocol.KeepAlive as any, new KeepAliveResponse({ cookie: 1 }).toCborBytes());
        await Bun.sleep(0);
        expect(mux2.closed).toBe(true);
    });
});
