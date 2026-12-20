import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { launchBrowser } from "./launch.mjs";
import { withStack } from "../native-stack.mjs";
import { runSeed } from "../../backend/src/seed.js";

const axe = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
await withStack(
  async ({ env, web }) => {
    const password = randomBytes(20).toString("hex");
    await runSeed({
      ...env,
      ENABLE_DEMO_SEED: "true",
      DEMO_PASSWORD: password,
    });
    const browser = await launchBrowser();
    let count = 0;
    try {
      for (const [account, routes] of [
        [null, ["/", "/login", "/register", "/guide.html"]],
        [
          "mira",
          [
            "/worker",
            "/worker/profile",
            "/worker/benefit-calculator",
            "/worker/support",
          ],
        ],
        ["admin", ["/admin", "/admin/workers", "/admin/weekly-pricing"]],
      ]) {
        const context = await browser.newContext({
          baseURL: web,
          reducedMotion: "reduce",
        });
        if (account)
          assert.equal(
            (
              await context.request.post("/api/v1/auth/login", {
                data: { email: account + "@zylo.example", password },
              })
            ).status(),
            200,
          );
        const page = await context.newPage();
        for (const route of routes) {
          await page.goto(route);
          await page.locator("h1").first().waitFor();
          await page.waitForLoadState("networkidle");
          await page.addScriptTag({ path: axe });
          for (const width of [375, 1280]) {
            await page.setViewportSize({ width, height: 850 });
            const issues = await page.evaluate(async () => {
              const report = await window.axe.run(document, {
                runOnly: {
                  type: "tag",
                  values: [
                    "wcag2a",
                    "wcag2aa",
                    "wcag21a",
                    "wcag21aa",
                    "wcag22aa",
                  ],
                },
              });
              return report.violations.map((v) => [
                v.id,
                v.nodes.slice(0, 2).map((n) => [n.target, n.failureSummary]),
              ]);
            });
            if (issues.length) {
              count += issues.length;
              console.log(route, width, JSON.stringify(issues));
            }
          }
        }
        await context.close();
      }
    } finally {
      await browser.close();
    }
    assert.equal(count, 0);
    console.log("axe-core passed at two viewport sizes on 11 pages.");
  },
  { ai: false },
);
