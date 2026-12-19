import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { withStack } from "../native-stack.mjs";
import { launchBrowser } from "./launch.mjs";
import { runSeed } from "../../backend/src/seed.js";
const password = randomBytes(24).toString("hex");
await withStack(
  async ({ env, web }) => {
    await runSeed({
      ...env,
      ENABLE_DEMO_SEED: "true",
      DEMO_PASSWORD: password,
    });
    const browser = await launchBrowser();
    try {
      for (const [role, email] of [
        ["worker", "mira@zylo.example"],
        ["admin", "admin@zylo.example"],
      ]) {
        const ctx = await browser.newContext({
          baseURL: web,
          reducedMotion: "reduce",
        });
        assert.equal(
          (
            await ctx.request.post("/api/v1/auth/login", {
              data: { email, password },
            })
          ).status(),
          200,
        );
        const p = await ctx.newPage();
        await p.goto("/" + role);
        await p.getByRole("heading", { name: /overview/i }).waitFor();
        if (role === "worker")
          await p.getByRole("button", { name: "Refresh dashboard" }).waitFor();
        for (const width of [1366, 768, 320]) {
          await p.setViewportSize({ width, height: 900 });
          assert.ok(
            await p.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
            role + width,
          );
          assert.equal(
            await p.evaluate(() => document.getAnimations().length),
            0,
          );
          if (process.env.SHOT_DIR)
            await p.screenshot({
              path: process.env.SHOT_DIR + "/" + role + width + ".png",
            });
        }
        const menu = p.getByRole("button", { name: /Menu/ });
        await menu.press("Enter");
        await p.keyboard.press("Tab");
        await p.keyboard.press("Escape");
        assert.ok(
          await menu.evaluate(
            (el) =>
              el === document.activeElement &&
              getComputedStyle(el).outlineStyle !== "none",
          ),
        );
        if (role === "admin") {
          await p.getByRole("link", { name: /Track events/ }).click();
          await p.waitForURL("**/admin/events");
        } else {
          await menu.press("Enter");
          await p
            .getByRole("link", { name: "Work profile", exact: true })
            .press("Enter");
          await p.waitForURL("**/worker/profile");
          await p.waitForFunction(
            () => document.activeElement.id === "main-content",
          );
        }
        await ctx.close();
        console.log(
          role + " overview, reduced motion and keyboard navigation passed",
        );
      }
    } finally {
      await browser.close();
    }
  },
  { ai: false },
);
