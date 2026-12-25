import { Component, createSignal } from "solid-js";
import { CodeBlock } from "../ui";

type Tab = "aot" | "docker" | "source" | "browser";
const tabs: Array<{ id: Tab; label: string }> = [
  { id: "aot", label: "AOT binary" },
  { id: "docker", label: "Docker" },
  { id: "source", label: "From source" },
  { id: "browser", label: "Gerolamino" },
];

const code: Record<Tab, { title: string; code: string; note?: string }> = {
  aot: {
    title: "prebuilt · linux-x64 (also arm64, macOS, Windows)",
    code: `# download from github.com/HarmonicLabs/gerolamo/releases
chmod +x gerolamo-aot-linux-x64

./gerolamo-aot-linux-x64 start-gerolamo \\
  --network preprod --role relay \\
  --port 3030 --n2n-ws --n2n-ws-port 3004

# API    http://127.0.0.1:3030/api/v0
# health http://127.0.0.1:3030/health`,
    note: "The binary resolves ./src/config/<network>/config.json relative to its working directory — run it from a checkout or ship that small config tree beside it.",
  },
  docker: {
    title: "docker compose",
    code: `git clone https://github.com/HarmonicLabs/gerolamo
cd gerolamo
docker compose up -d

curl -s localhost:3030/health
curl -s localhost:3030/api/v0/blocks/latest`,
    note: "The compose file starts a relay and downloads/verifies a Mithril snapshot on first run. Flags go in the compose command, N2N flags after --.",
  },
  source: {
    title: "bun · development",
    code: `git clone https://github.com/HarmonicLabs/gerolamo
cd gerolamo && bun install

bun run start-gerolamo --network preprod --role relay \\
  --port 3030 --n2n-ws --n2n-ws-port 3004

bun test   # full suite`,
    note: "Bun 1.1+ required. Settings are flags or config keys — there are no environment variables.",
  },
  browser: {
    title: "Gerolamino · Chrome MV3 extension",
    code: `git clone https://github.com/HarmonicLabs/gerolamino-ts
cd gerolamino-ts && bun install && bun run build

# chrome://extensions → Developer mode → Load unpacked → dist/
# Network: preprod
# Relay:   wss://n2n.onchainapps.io/ws-n2n`,
    note: "Gerolamino verifies headers and keeps its own store in OPFS. It never holds keys and never produces blocks; relay is N2N over WebSocket, not the /preprod/ws JSON stream.",
  },
};

export const Quickstart: Component = () => {
  const [tab, setTab] = createSignal<Tab>("aot");
  return (
    <section id="run">
      <div class="shell">
        <div class="sec-head">
          <div class="sec-kicker">Run it</div>
          <h2>From zero to a syncing node.</h2>
          <p>No Haskell toolchain, no db-sync, no cloud account. Pick the distribution that fits the machine in front of you.</p>
        </div>
        <div class="tabs" role="tablist" aria-label="Install methods">
          {tabs.map((t) => (
            <button class={`tab${tab() === t.id ? " active" : ""}`} role="tab" aria-selected={tab() === t.id} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </div>
        <div class="qs-grid">
          <CodeBlock title={code[tab()].title} code={code[tab()].code} note={code[tab()].note} />
          <div class="qs-card">
            <div class="head"><span>what happens next</span></div>
            <pre>{`1  snapshot   verify Mithril certs + digests
2  import     UTxOs -> LMDB, ledger state -> LMDB
3  blockstore hardlink immutable chunks -> db/
4  serve      ChainSync / BlockFetch + /api/v0
5  follow     new blocks, validate, roll back <= k`}</pre>
            <div style={{ padding: "0 18px 18px" }} class="qs-note">
              Two WebSocket doors: <code>/ws-n2n</code> for Gerolamino and node peers, <code>/preprod/ws</code> for the Blockfrost JSON stream. They are separate on purpose.
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
