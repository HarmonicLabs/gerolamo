import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("android shell server", () => {
  test("serves the UI bundle and dispatches /rpc", async () => {
    const root = mkdtempSync(join(tmpdir(), "gerolamo-mobile-"));
    mkdirSync(join(root, "ui"), { recursive: true });
    writeFileSync(join(root, "ui", "index.html"), "<h1>gerolamo ui</h1>");
    process.env.GEROLAMO_ANDROID_ROOT = root;
    process.env.GEROLAMO_ANDROID_PORT = "13099";
    process.env.GEROLAMO_ANDROID_NO_AUTOSTART = "1";
    process.env.HOME = join(root, "home");
    const { runMobileShell } = await import("./mobile");
    const server = await runMobileShell();
    try {
      const health = await (await fetch("http://127.0.0.1:13099/health")).json();
      expect(health).toEqual({ ok: true });

      const page = await (await fetch("http://127.0.0.1:13099/")).text();
      expect(page).toContain("gerolamo ui");
      expect((await fetch("http://127.0.0.1:13099/missing.js")).status).toBe(404);

      const rpc = async (method: string, params?: unknown) =>
        (await (
          await fetch("http://127.0.0.1:13099/rpc", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ method, params }),
          })
        ).json()) as { success: boolean; payload?: any; error?: string };

      const list = await rpc("list", {});
      expect(list.success).toBe(true);
      expect(Array.isArray(list.payload)).toBe(true);
      expect((await rpc("pickPath", {})).payload).toEqual({ cancelled: true });
      const bad = await rpc("no.such.method");
      expect(bad.success).toBe(false);
      expect(String(bad.error)).toContain("unknown method");
    } finally {
      server.stop(true);
      rmSync(root, { recursive: true, force: true });
    }
  });
});
