import { describe, expect, test } from "bun:test";
import { createServer, connect, type Socket } from "node:net";
import { Multiplexer } from "@harmoniclabs/ouroboros-miniprotocols-ts";
import { Cbor, CborBytes } from "@harmoniclabs/cbor";
import { toHex } from "@harmoniclabs/uint8array-utils";
import { LeiosFetchClient } from "./leiosFetchClient";
import {
    decodeMsgBlockRequest,
    decodeMsgBlockTxsRequest,
    encodeMsgBlock,
    encodeMsgBlockTxs,
} from "./leiosFetchCodec";

const REQUEST_PROTO_WORD = 19; // initiator direction: bit 15 clear
const REPLY_PROTO_WORD = 0x8000 | 19; // responder direction: bit 15 set
const CHUNK = 12_288;

const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
};

function frames(payload: Uint8Array, reply = true): Buffer[] {
    const word = reply ? REPLY_PROTO_WORD : REQUEST_PROTO_WORD;
    const out: Buffer[] = [];
    for (let off = 0; off < payload.length; off += CHUNK) {
        const piece = payload.subarray(off, Math.min(payload.length, off + CHUNK));
        const head = Buffer.alloc(8);
        head.writeUInt16BE(word, 4);
        head.writeUInt16BE(piece.length, 6);
        out.push(Buffer.concat([head, Buffer.from(piece)]));
    }
    return out;
}

/** TCP server that demuxes protocol-19 frames and calls `onMsg(payload, sock)`. */
async function responder(onMsg: (payload: Uint8Array, sock: Socket) => void): Promise<{ port: number; close: () => void }> {
    const srv = createServer((sock) => {
        let buf: Uint8Array = new Uint8Array(0);
        sock.on("data", (chunk: Buffer) => {
            buf = concat(buf, new Uint8Array(chunk));
            while (buf.length >= 8) {
                const len = (buf[6] << 8) | buf[7];
                if (buf.length < 8 + len) break;
                const payload = buf.slice(8, 8 + len);
                buf = buf.slice(8 + len);
                onMsg(payload, sock);
            }
        });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    return { port: (srv.address() as { port: number }).port, close: () => srv.close() };
}

function client(port: number, timeoutMs = 600): { mux: Multiplexer; leios: LeiosFetchClient } {
    const mux = new Multiplexer({
        protocolType: "node-to-node",
        connect: () => connect({ host: "127.0.0.1", port }) as any,
    });
    return { mux, leios: new LeiosFetchClient(mux, { timeoutMs }) };
}

const point = { slot: 259245, hash: new Uint8Array(32).fill(0x2a) };

describe("LeiosFetchClient (protocol 19)", () => {
    test("MsgBlockRequest -> MsgBlock (embedded manifest), chunked reply reassembles", async () => {
        const manifestCbor = Cbor.encode(new CborBytes(new Uint8Array(20_000))); // > one 12 KiB segment
        const r = await responder((payload, sock) => {
            const req = decodeMsgBlockRequest(payload);
            expect(req.point.slot).toBe(point.slot);
            expect(toHex(req.point.hash)).toBe(toHex(point.hash));
            for (const f of frames(encodeMsgBlock(manifestCbor))) sock.write(f);
        });
        const { mux, leios } = client(r.port);
        const out = await leios.fetchManifest(point);
        expect(out.length).toBe(manifestCbor.length);
        expect(toHex(out.slice(0, 4))).toBe(toHex(manifestCbor.slice(0, 4)));
        expect(toHex(out.slice(-4))).toBe(toHex(manifestCbor.slice(-4)));
        leios.close();
        mux.close();
        r.close();
    });

    test("MsgBlockTxsRequest -> MsgBlockTxs, chunked reply reassembles", async () => {
        const tx1 = new Uint8Array(16_000).fill(0x11);
        const tx2 = new Uint8Array(1000).fill(0x22);
        let seenRequest: { point: { slot: number; hash: Uint8Array }; bitmaps: Map<number, bigint> } | null = null;
        const r = await responder((payload, sock) => {
            const req = decodeMsgBlockTxsRequest(payload);
            seenRequest = req;
            const reply = encodeMsgBlockTxs([tx1, tx2]);
            for (const f of frames(reply)) sock.write(f);
        });
        const { mux, leios } = client(r.port);
        const bitmaps = new Map<number, bigint>([[0, 0xff00000000000000n]]);
        const txs = await leios.fetchTxs(point, bitmaps);
        expect(txs.length).toBe(2);
        expect(txs[0].length).toBe(tx1.length);
        expect(txs[1].length).toBe(tx2.length);
        expect(toHex(txs[1].slice(0, 2))).toBe("2222");
        expect(seenRequest!.point.slot).toBe(point.slot);
        expect(seenRequest!.bitmaps.get(0)).toBe(0xff00000000000000n);
        leios.close();
        mux.close();
        r.close();
    });

    test("serialized queue: concurrent calls resolve in order and timeout rejects", async () => {
        const manifest = new Uint8Array([0x82, 0x01, 0x02]);
        const r = await responder((payload, sock) => {
            for (const f of frames(encodeMsgBlock(manifest))) sock.write(f);
        });
        const { mux, leios } = client(r.port);
        const [a, b] = await Promise.all([leios.fetchManifest(point), leios.fetchManifest(point)]);
        expect(toHex(a)).toBe("820102");
        expect(toHex(b)).toBe("820102");

        // silent peer -> timeout
        const r2 = await responder(() => {});
        const { mux: mux2, leios: leios2 } = client(r2.port, 120);
        await expect(leios2.fetchManifest(point)).rejects.toThrow(/no reply within/);
        leios2.close();
        mux2.close();
        r2.close();
        leios.close();
        mux.close();
        r.close();
    });
});
