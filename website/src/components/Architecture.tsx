import { Component } from "solid-js";

export const Architecture: Component = () => (
  <section id="architecture">
    <div class="shell">
      <div class="arch">
        <div class="arch-copy">
          <div class="sec-kicker">How it fits together</div>
          <h2 style={{ "font-size": "clamp(28px,3.4vw,42px)", "letter-spacing": "-0.03em", "line-height": "1.08", margin: "12px 0", "text-wrap": "balance" }}>The browser is a peer, not a passenger.</h2>
          <p>Gerolamino speaks the same node-to-node protocols as Gerolamo. It verifies what it stores, keeps its own ledger projection, and can answer Blockfrost-shaped questions without a server in the middle.</p>
          <ul class="arch-list">
            <li><span class="n">01</span><span>Headers are verified in the browser: hash chain, operational certificate, KES signature and VRF leader check.</span></li>
            <li><span class="n">02</span><span>Blocks are stored as cardano-node immutable chunks in OPFS — the same bytes a relay would write.</span></li>
            <li><span class="n">03</span><span>Gerolamo serves ChainSync and BlockFetch from its chunk store; LMDB holds the ledger state for validation and queries.</span></li>
            <li><span class="n">04</span><span>Blockfrost endpoints, the capability document and <code>/schema</code> are generated from the same node, not a sidecar.</span></li>
          </ul>
        </div>

        <div class="diagram" aria-label="Architecture diagram">
          <div class="layer accent">
            <div class="lab">Browser · Gerolamino</div>
            <div class="val">OPFS chunks · local UTxO · Plutus phase-2 · dApp connector</div>
          </div>
          <div class="flow">↕ <span>N2N over WebSocket</span> · /ws-n2n · cardano-n2n.v1</div>
          <div class="layer">
            <div class="lab">Gerolamo · relay / producer</div>
            <div class="val">ChainSync · BlockFetch · TxSubmission · block producer</div>
          </div>
          <div class="flow">↓</div>
          <div class="layer">
            <div class="lab">Block store</div>
            <div class="val">immutable chunks · secondary index · hash index</div>
          </div>
          <div class="layer">
            <div class="lab">Ledger store</div>
            <div class="val">LMDB · UTxO · stake · governance · rollback diffs</div>
          </div>
          <div class="layer">
            <div class="lab">API surface</div>
            <div class="val">/api/v0 · capability root · /schema · live JSON WS</div>
          </div>
        </div>
      </div>
    </div>
  </section>
);
