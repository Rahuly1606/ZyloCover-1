import assert from "node:assert/strict";
import { preview } from "../../frontend/node_modules/vite/dist/node/index.js";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./launch.mjs";
const server = await preview({
  root: fileURLToPath(new URL("../../frontend/", import.meta.url)),
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
});
try {
  const browser = await launchBrowser();
  try {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    const base = "http://127.0.0.1:" + server.httpServer.address().port;
    await p.goto(base);
    await p.waitForFunction(
      async () => !!(await navigator.serviceWorker.getRegistration())?.active,
    );
    await p.reload();
    await p.waitForFunction(() => !!navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    await p.goto(base + "/worker");
    await p.getByRole("heading", { name: "Worker guide" }).waitFor();
    assert.deepEqual(
      await p.evaluate(async () =>
        (await (await caches.open("zylo-public-guide-v1")).keys()).map(
          (r) => new URL(r.url).pathname,
        ),
      ),
      ["/guide.html"],
    );
    console.log("Offline fallback passed with only the public guide cached.");
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
