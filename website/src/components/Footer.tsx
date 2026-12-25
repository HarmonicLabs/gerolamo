import { Component } from "solid-js";
import { Logo } from "../ui";

export const Footer: Component = () => (
  <footer>
    <div class="shell">
      <div class="foot-grid">
        <div class="foot-brand">
          <a class="brand" href="#top"><Logo /><span>Gerolamo<small>Harmonic Labs</small></span></a>
          <p>A Cardano node and light client written in TypeScript. Built in the open by Harmonic Labs.</p>
        </div>
        <div class="foot-cols">
          <div class="foot-col">
            <h4>Product</h4>
            <a href="#products">Gerolamo</a>
            <a href="#products">Gerolamino</a>
            <a href="#run">Run a node</a>
            <a href="#features">Features</a>
          </div>
          <div class="foot-col">
            <h4>Developers</h4>
            <a href="#docs">Documentation</a>
            <a href="https://github.com/HarmonicLabs/gerolamo" target="_blank" rel="noreferrer">Source</a>
            <a href="https://github.com/HarmonicLabs/gerolamo/releases" target="_blank" rel="noreferrer">Releases</a>
          </div>
          <div class="foot-col">
            <h4>Chain</h4>
            <a href="https://github.com/HarmonicLabs/gerolamo/blob/master/docs/VALIDATION_STATUS.md" target="_blank" rel="noreferrer">Validation</a>
            <a href="https://github.com/HarmonicLabs/gerolamo/blob/master/docs/N2N_BATCH_SYNC_AND_RELAY_SPEC.md" target="_blank" rel="noreferrer">N2N notes</a>
            <a href="https://github.com/HarmonicLabs/gerolamo/blob/master/docs/N2N_BATCH_SYNC_AND_RELAY_SPEC.md" target="_blank" rel="noreferrer">N2N relay notes</a>
          </div>
        </div>
      </div>
      <div class="foot-bottom">
        <span>© {new Date().getFullYear()} Harmonic Labs · Gerolamo</span>
        <span>Not affiliated with Input Output Global · Cardano is a trademark of its respective owners.</span>
      </div>
    </div>
  </footer>
);
