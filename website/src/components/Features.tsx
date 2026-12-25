import { Component } from "solid-js";
import { CountUp, Spotlight } from "../ui";

export const Stats: Component = () => (
  <div class="shell">
    <div class="stats">
      <div class="stat"><div class="v"><CountUp value={107} /> <small>MB</small></div><div class="k">single AOT binary</div></div>
      <div class="stat"><div class="v"><CountUp value={4} /></div><div class="k">Blockfrost profiles</div></div>
      <div class="stat"><div class="v"><CountUp value={3} /></div><div class="k">browser resource modes</div></div>
      <div class="stat"><div class="v"><CountUp value={100} /><small>%</small></div><div class="k">TypeScript</div></div>
    </div>
  </div>
);

export const Features: Component = () => (
  <section id="features">
    <div class="shell">
      <div class="sec-head">
        <div class="sec-kicker">What you get</div>
        <h2>Everything a Cardano node needs. Nothing you have to babysit.</h2>
        <p>Protocols, storage and APIs are implemented natively and kept inspectable — the same data formats cardano-node uses, in a codebase you can read.</p>
      </div>
      <div class="features">
        <Spotlight icon="network" title="Ouroboros N2N" tag="handshake v14 / v15">
          ChainSync, BlockFetch and TxSubmission over TCP or WebSocket. Token-authenticated handshake, peer governor, hot/warm/cold tiers.
        </Spotlight>
        <Spotlight icon="database" title="Storage you can inspect" tag="chunk store + LMDB">
          cardano-node-compatible immutable chunks, an LMDB ledger with rollback diffs, and the browser side in OPFS. Move a store between node and browser.
        </Spotlight>
        <Spotlight icon="globe" title="Blockfrost-compatible API" tag="127 endpoints · /schema">
          Mini-Blockfrost at /api/v0 with index profiles and a capability document. Payment-credential lookups, tx submit, and a JSON live stream.
        </Spotlight>
        <Spotlight icon="download" title="Mithril-native bootstrap" tag="certified in minutes">
          Verify the certificate chain and snapshot digests, then import UTxOs and ledger state directly. No db-sync pipeline, no genesis replay required to start.
        </Spotlight>
        <Spotlight icon="zap" title="One binary, AOT compiled" tag="107 MB · zero deps">
          Bun's ahead-of-time compiler embeds the runtime and workers. Ship the same executable to Linux, macOS and Windows; Docker stays optional.
        </Spotlight>
        <Spotlight icon="shield" title="Producer ready" tag="KES · VRF · dry-run">
          Leader schedules, opcert counters, KES evolution tracking and a dry-run mode that verifies credentials without signing a single block.
        </Spotlight>
      </div>
    </div>
  </section>
);
