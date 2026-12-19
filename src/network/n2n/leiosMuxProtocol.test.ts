import { expect, test } from "bun:test";
import { createServer, connect } from "node:net";
import { Multiplexer } from "@harmoniclabs/ouroboros-miniprotocols-ts";

/**
 * Protocol 19 (leios-fetch) is not in the library's MiniProtocol enum: the
 * repo patch on @harmoniclabs/ouroboros-miniprotocols-ts@0.0.6-dev0 accepts it
 * in isMiniProtocol/isMiniProtocolNum and seeds the listener map for 19.
 */
test("protocol 19 (leios-fetch) frames pass the multiplexer", async () => {
    const payload = new Uint8Array([0x68, 0x69]);
    // 8-byte mux header: transmissionTime u32, protocol+direction u16 (0x8013 = 19, other side has agency), length u16
    const frame = new Uint8Array(10);
    frame[4] = 0x80;
    frame[5] = 0x13;
    frame[7] = 0x02;
    frame.set(payload, 8);

    const fromClient: number[] = [];
    const srv = createServer((sock) => {
        sock.write(frame);
        sock.on("data", (d: Uint8Array) => fromClient.push(...d));
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;

    const mux = new Multiplexer({
        protocolType: "node-to-node",
        connect: () => connect({ host: "127.0.0.1", port }) as any,
    });
    let got: Uint8Array | null = null;
    let err: Error | null = null;
    mux.addEventListener(19 as any, (p: Uint8Array) => {
        got = p.slice();
    });
    mux.addEventListener("error", (e: Error) => {
        err = e;
    });

    await new Promise((r) => setTimeout(r, 300));
    mux.send(payload, { protocol: 19 as any, hasAgency: true });
    await new Promise((r) => setTimeout(r, 300));

    expect(err).toBeNull();
    expect(got!).toEqual(payload);
    expect(fromClient.slice(4, 8)).toEqual([0x00, 0x13, 0x00, 0x02]);
    mux.close();
    srv.close();
});
