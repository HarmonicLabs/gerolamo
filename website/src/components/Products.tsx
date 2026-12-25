import { Component } from "solid-js";
import { Icon } from "../ui";

const node = [
  "Native TypeScript on Bun — no Haskell runtime",
  "cardano-node-compatible chunk store + LMDB ledger",
  "Blockfrost API with tiny / light / medium / archive profiles",
  "Mithril-certified snapshot bootstrap, minutes not days",
  "Relay and block-producer roles (KES · VRF · OpCert)",
  "N2N over TCP and N2N-over-WebSocket for browsers",
];
const light = [
  "Chrome MV3 extension — a node in your browser",
  "Verifies headers: KES, VRF leader check, operational certificate",
  "Stores immutable chunks byte-identical to cardano-node in OPFS",
  "Local UTxO projection and Plutus phase-2 evaluation",
  "N2N light query, dApp connector and Blockfrost adapter",
  "Three resource modes: light, medium, heavy",
];

export const Products: Component = () => (
  <section id="products">
    <div class="shell">
      <div class="sec-head">
        <div class="sec-kicker">Two runtimes, one family</div>
        <h2>Pick where the chain runs.</h2>
        <p>The same protocols and the same chain data, shaped for two very different environments: a server rack and a browser tab.</p>
      </div>

      <div class="products">
        <article class="product">
          <div class="product-head">
            <div>
              <h3>Gerolamo</h3>
              <div class="tagline">The node, relay and block producer.</div>
            </div>
            <div class="glyph"><Icon name="box" size={22} /></div>
          </div>
          <ul>{node.map((t) => <li><Icon name="check" />{t}</li>)}</ul>
          <div class="foot">
            <span class="pill on">relay</span><span class="pill on">producer</span><span class="pill">AOT</span><span class="pill">Docker</span>
          </div>
          <div style={{ "margin-top": "20px" }}>
            <a class="btn btn-ghost btn-sm" href="https://github.com/HarmonicLabs/gerolamo" target="_blank" rel="noreferrer">Node documentation <Icon name="external" size={13} /></a>
          </div>
        </article>

        <article class="product">
          <div class="product-head">
            <div>
              <h3>Gerolamino</h3>
              <div class="tagline">The light client that lives in your browser.</div>
            </div>
            <div class="glyph" style={{ background: "linear-gradient(145deg, rgba(255,159,28,.18), rgba(255,45,111,.08))" }}><Icon name="puzzle" size={22} /></div>
          </div>
          <ul>{light.map((t) => <li><Icon name="check" />{t}</li>)}</ul>
          <div class="foot">
            <span class="pill on">Chrome / Brave</span><span class="pill">OPFS</span><span class="pill">no keys</span><span class="pill">dApp connector</span>
          </div>
          <div style={{ "margin-top": "20px" }}>
            <a class="btn btn-ghost btn-sm" href="https://github.com/HarmonicLabs/gerolamino-ts" target="_blank" rel="noreferrer">Client documentation <Icon name="external" size={13} /></a>
          </div>
        </article>
      </div>
    </div>
  </section>
);
