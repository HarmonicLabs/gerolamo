import { Component } from "solid-js";
import { Aurora, Icon, SplitText } from "../ui";

export const Hero: Component = () => (
  <section class="hero" id="top">
    <Aurora />
    <div class="shell">
      <div class="hero-grid">
        <div>
          <span class="eyebrow"><i />Cardano infrastructure, in TypeScript</span>
          <h1 class="hero-title">
            <span class="line">One chain.</span>
            <span class="line"><SplitText class="grad" text="Two ways to run it." /></span>
          </h1>
          <p class="hero-sub">
            <b>Gerolamo</b> is a Cardano node, relay and block producer written end-to-end in TypeScript.
            <b> Gerolamino</b> is its light client, living in your browser. Same chain, same Ouroboros
            protocols — no Haskell runtime required.
          </p>
          <div class="hero-actions">
            <a class="btn btn-primary" href="#run"><Icon name="terminal" size={16} /> Run Gerolamo</a>
            <a class="btn btn-ghost" href="#products"><Icon name="puzzle" size={16} /> Meet Gerolamino</a>
          </div>
          <div class="hero-meta">
            <span><Icon name="check" /> Bun runtime</span>
            <span><Icon name="check" /> N2N protocol v14 / v15</span>
            <span><Icon name="check" /> Blockfrost-compatible API</span>
          </div>
        </div>

        <div style={{ position: "relative" }}>
          <div class="terminal">
            <div class="term-bar">
              <i class="term-dot" /><i class="term-dot" /><i class="term-dot" />
              <span class="term-title">gerolamo — zsh</span>
            </div>
            <div class="term-body">
              <div><span class="c"># one native binary, no runtime to install</span></div>
              <div><span class="cmd">curl -LO</span> <span class="s">github.com/HarmonicLabs/gerolamo/releases/…</span></div>
              <div><span class="cmd">chmod +x gerolamo-aot-linux-x64</span></div>
              <div><span class="cmd">./gerolamo-aot-linux-x64 start-gerolamo</span> <span class="flag">\</span></div>
              <div>&nbsp;&nbsp;<span class="flag">--network</span> preprod <span class="flag">--role</span> relay <span class="flag">--port</span> 3030</div>
              <div>&nbsp;</div>
              <div><span class="ok">✔</span> node is running <span class="c">·</span> api <span class="cmd">:3030</span> <span class="c">·</span> n2n <span class="cmd">:3001</span></div>
              <div><span class="ok">✔</span> blockfrost api <span class="c">→</span> /api/v0 <span class="c">·</span> <span class="s">/schema</span></div>
            </div>
            <div class="term-foot"><i class="pulse" /> AOT · 107 MB · workers embedded</div>
          </div>
          <div class="floaty"><Icon name="network" size={15} /> <span><b>N2N</b> handshake accepted</span></div>
        </div>
      </div>

      <div class="marquee" aria-hidden="true">
        <div class="marquee-track">
          {[
            "Ouroboros N2N", "ChainSync", "BlockFetch", "TxSubmission", "Blockfrost API",
            "Mithril bootstrap", "LMDB ledger", "OPFS", "AOT binaries", "KES · VRF · OpCert",
            "Ouroboros N2N", "ChainSync", "BlockFetch", "TxSubmission", "Blockfrost API",
            "Mithril bootstrap", "LMDB ledger", "OPFS", "AOT binaries", "KES · VRF · OpCert",
          ].map((t) => <span>{t}</span>)}
        </div>
      </div>
    </div>
  </section>
);
