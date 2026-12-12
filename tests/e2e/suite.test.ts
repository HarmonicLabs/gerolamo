/**
 * Gerolamo preprod e2e suite. Runs against a live node's HTTP API (default the preprod relay on
 * .190:3050); set E2E_URL to point elsewhere, E2E_SKIP=1 to skip. The funded cases need a preprod
 * signing key in E2E_SKEY_FILE and stay todo until it is provisioned.
 *
 *   bun test tests/e2e/suite.test.ts
 *   E2E_URL=http://192.168.1.190:3050 bun test tests/e2e/suite.test.ts
 */
import { describe, expect, test } from "bun:test";

const BASE = process.env.E2E_URL ?? "http://192.168.1.190:3050";
const SKIP = process.env.E2E_SKIP === "1";
const HAS_KEY = !!process.env.E2E_SKEY_FILE;

const get = async (path: string) => {
    const r = await fetch(BASE + path);
    const text = await r.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* plain text */ }
    return { status: r.status, body, text };
};
const submit = async (bytes: Uint8Array) => {
    const r = await fetch(BASE + "/txsubmit", { method: "POST", body: bytes });
    const text = await r.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* */ }
    return { status: r.status, body, text };
};

describe.skipIf(SKIP)("Gerolamo preprod e2e", () => {
    test("the node answers /metrics on preprod with a tip", async () => {
        const { status, body } = await get("/metrics");
        expect(status).toBe(200);
        expect(body.network).toBe("preprod");
        expect(Number(body.tipSlot)).toBeGreaterThan(0);
        expect(body.sync?.halted ?? null).toBeNull();
    });

    test("txsubmit: an empty body is refused", async () => {
        const { status } = await submit(new Uint8Array(0));
        expect(status).toBe(400);
    });

    test("txsubmit: bytes that are not a transaction are refused", async () => {
        const { status, text } = await submit(Uint8Array.from([0xde, 0xad, 0xbe, 0xef]));
        expect(status).toBe(400);
        expect(String(text).length).toBeGreaterThan(0);
    });

    test.skipIf(!process.env.E2E_TX_HEX)("txsubmit: a transaction with unknown inputs is refused, not accepted", async () => {
        // E2E_TX_HEX: a valid Conway tx whose UTxOs do not exist on preprod (the report's control
        // tx). The mempool must reject it on validation, never 202.
        const { status, text } = await submit(Uint8Array.from(Buffer.from(process.env.E2E_TX_HEX!, "hex")));
        expect(status).toBe(400);
        expect(text.toLowerCase()).not.toContain("accepted");
    });

    // Funded cases - need a preprod signing key (E2E_SKEY_FILE) and a funded address.
    test.todo("ADA transfer: 202, included in a block, output visible on /utxo");
    test.todo("Plutus always-succeeds: phase-2 valid, included in a block");
    test.todo("Plutus always-fails: phase-2 invalid, collateral spent, not in chain, resubmission after inclusion refused");
    test.todo("inline datum roundtrip: the datum is served back by /utxo");
    test.todo("report datum triggers (d8 02, 5f 5f): refused with a datum decode reason");
    test.todo("duplicate submission of an accepted tx stays accepted once (mempool dedupe)");
});
