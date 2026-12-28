import { BrowserWindow, defineElectrobunRPC } from "electrobun";
import { applyWindowIcon } from "./windowIcon";
import { setFeedEventListener } from "./nodeFeed";
import { createHandlers } from "./handlers";
import { hydrate } from "./nodeService";

process.env.GDK_BACKEND = "x11";
process.env.WEBKIT_DISABLE_DMABUF_RENDERER = "1";
if (!process.env.WEBKIT_FORCE_SOFTWARE_OPENGL) {
  process.env.WEBKIT_FORCE_SOFTWARE_OPENGL = "1";
}

const bunRpc = defineElectrobunRPC("bun", {
  handlers: { requests: createHandlers() },
});

const mainWindow = new BrowserWindow({
  title: "Gerolamo",
  url: "views://mainview/index.html",
  rpc: bunRpc,
  renderer: "native",
  frame: { width: 1280, height: 900, x: 80, y: 40 },
});

// Node frames (metrics, mempool) reach the page as "node.event" messages so it
// refreshes the moment a block lands; its 2 s poll stays as the fallback.
setFeedEventListener((id, type) => {
  try {
    (bunRpc as any).send?.["node.event"]?.({ id, type });
  } catch {
    /* page not ready */
  }
});

// Taskbar / window icon on Linux (dev builds show a generic icon otherwise).
setTimeout(() => {
  try {
    applyWindowIcon((mainWindow as any).ptr);
  } catch (e) {
    console.warn("[icon]", e);
  }
}, 250);

setTimeout(() => {
  hydrate()
    .then((ids) => {
      if (ids.length) console.log("[hydrate] autostarted", ids.join(", "));
    })
    .catch((e) => console.error("[hydrate]", e));
}, 0);
