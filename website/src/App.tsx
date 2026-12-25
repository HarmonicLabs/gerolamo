import { Component } from "solid-js";
import { Nav } from "./components/Nav";
import { Hero } from "./components/Hero";
import { Products } from "./components/Products";
import { Features, Stats } from "./components/Features";
import { Architecture } from "./components/Architecture";
import { Quickstart } from "./components/Quickstart";
import { Resources } from "./components/Resources";
import { Footer } from "./components/Footer";

const App: Component = () => (
  <>
    <div class="backdrop" aria-hidden="true" />
    <Nav />
    <main>
      <Hero />
      <Products />
      <div style={{ "padding-top": "10px" }}><Stats /></div>
      <Features />
      <Architecture />
      <Quickstart />
      <Resources />
    </main>
    <Footer />
  </>
);

export default App;
