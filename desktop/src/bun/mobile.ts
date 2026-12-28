/**
 * Android shell: the Electrobun bun side (handlers/nodeService) behind a plain
 * localhost HTTP server, so the same Solid UI runs inside an Android WebView.
 * The single Android binary is also the node: invoked with a CLI subcommand it
 * runs the gerolamo CLI instead of the shell.
 */
import { join, normalize } from "node:path";
import { createHandlers } from "./handlers";
import { hydrate } from "./nodeService";
import { androidRoot } from "./paths";

export const NODE_COMMANDS = new Set([
  "apply-ancillary-utxo",
  "extract",
  "import-ledger-state",
  "import-state",
  "import-utxo",
  "load-ancillary",
  "mithril-bootstrap",
  "mithril-produce",
  "read-raw-chunks",
  "settings-doc",
  "start-gerolamo",
]);

export async function runMobileShell() {
  const root = androidRoot() ?? process.cwd();
  const uiDir = join(root, "ui");
  const handlers = createHandlers() as unknown as Record<string, (p?: unknown) => Promise<unknown>>;
  // No native file picker or desktop browser on the phone.
  handlers.pickPath = async () => ({ cancelled: true });
  handlers.openExternal = async () => ({ ok: false });

  const port = Number(process.env.GEROLAMO_ANDROID_PORT || 3080);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/health") return Response.json({ ok: true });
      if (url.pathname === "/rpc" && req.method === "POST") {
        let body: { method?: string; params?: unknown };
        try {
          body = (await req.json()) as { method?: string; params?: unknown };
        } catch {
          return Response.json({ success: false, error: "invalid json" });
        }
        const fn = body?.method ? handlers[body.method] : undefined;
        if (typeof fn !== "function") {
          return Response.json({ success: false, error: `unknown method: ${body?.method}` });
        }
        try {
          return Response.json({ success: true, payload: await fn(body.params) });
        } catch (e: any) {
          return Response.json({ success: false, error: e?.message ?? String(e) });
        }
      }
      const rel = url.pathname === "/" ? "/index.html" : url.pathname;
      const file = normalize(join(uiDir, rel));
      if (!file.startsWith(uiDir)) return new Response("forbidden", { status: 403 });
      if (await Bun.file(file).exists()) return new Response(Bun.file(file));
      return new Response("not found", { status: 404 });
    },
  });
  console.log(`[mobile] shell on http://127.0.0.1:${server.port} root=${root}`);
  // Same as the Electrobun side: a node that was running when the app was
  // force-stopped comes back up on the next launch.
  if (process.env.GEROLAMO_ANDROID_NO_AUTOSTART !== "1") {
    try {
      const ids = await hydrate();
      if (ids.length) console.log(`[mobile] autostarted ${ids.join(", ")}`);
    } catch (e) {
      console.error("[mobile] hydrate", e);
    }
  }
  return server;
}
