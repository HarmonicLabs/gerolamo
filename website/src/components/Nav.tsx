import { Component } from "solid-js";
import { Icon, Logo } from "../ui";

const links = [
  { href: "#products", label: "Products" },
  { href: "#features", label: "Features" },
  { href: "#architecture", label: "Architecture" },
  { href: "#run", label: "Run it" },
  { href: "#docs", label: "Docs" },
];

export const Nav: Component = () => (
  <header class="nav">
    <div class="shell nav-in">
      <a class="brand" href="#top" aria-label="Gerolamo home">
        <Logo />
        <span>Gerolamo<small>Harmonic Labs</small></span>
      </a>
      <nav class="nav-links" aria-label="Sections">
        {links.map((l) => <a href={l.href}>{l.label}</a>)}
      </nav>
      <div class="nav-cta">
        <a class="btn btn-ghost btn-sm" href="https://github.com/HarmonicLabs/gerolamo" target="_blank" rel="noreferrer">
          <Icon name="github" size={15} /> GitHub
        </a>
        <a class="btn btn-primary btn-sm" href="#run">Run a node <Icon name="arrow" size={14} /></a>
      </div>
    </div>
  </header>
);
