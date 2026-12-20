import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { withStack } from "../native-stack.mjs";
import { launchBrowser } from "./launch.mjs";
import { runSeed } from "../../backend/src/seed.js";
import { join } from "node:path";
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
      const ctx = await browser.newContext({
        baseURL: web,
        viewport: { width: 390, height: 844 },
      });
      const page = await ctx.newPage();
      const noOverflow = async () =>
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
      const shot = async (name) => {
        if (process.env.SHOT_DIR)
          await page.screenshot({
            path: join(process.env.SHOT_DIR, name + ".png"),
          });
      };
      const search = async (city) => {
        await page.getByLabel("Search Indian cities and towns").fill(city);
        await page
          .getByRole("button", { name: new RegExp(city + " ") })
          .first()
          .click();
      };
      await page.goto("/");
      await page.getByRole("button", { name: "Find your city" }).click();
      await search("Warangal");
      await page.getByRole("heading", { name: "Warangal" }).waitFor();
      await noOverflow();
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot("mobile");
      await page.setViewportSize({ width: 1366, height: 870 });
      await shot("desktop");
      await noOverflow();
      const login = await ctx.request.post("/api/v1/auth/login", {
        data: { email: "tara@zylo.example", password },
      });
      assert.equal(login.status(), 200);
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto("/worker/profile");
      await page
        .getByRole("button", { name: "Search all cities and towns" })
        .click();
      await search("Warangal");
      await page.getByRole("button", { name: "Save profile" }).click();
      await page
        .getByRole("heading", { name: "Your shift in Warangal" })
        .waitFor();
      await noOverflow();
      await page.getByText("No simulated payouts recorded.",{exact:false}).first().waitFor();
      await shot("worker");
      await page.goto("/worker/benefit-calculator");
      await page
        .getByLabel("Occupation", { exact: true })
        .selectOption("four_wheeler_cab");
      await page
        .getByRole("button", { name: "Calculate weekly price" })
        .click();
      await page.getByText(/Local weather history is still needed/).waitFor();
      await noOverflow();
      await page.goto("/worker/forecast");
      assert.equal(
        await page.getByLabel("Forecast city").inputValue(),
        "Warangal",
      );
      await page
        .getByRole("button", { name: "Search all cities and towns" })
        .click();
      await search("Guwahati");
      assert.equal(
        await page.getByLabel("Forecast city").inputValue(),
        "Guwahati",
      );
      if (process.env.LIVE_FORECAST === "1")
        await page.getByText("Peak temperature", { exact: true }).waitFor();
      await noOverflow();
      if (process.env.LIVE_FORECAST === "1") {
        await page.setViewportSize({ width: 390, height: 1080 });
        await page.locator(".zc-forecast-sheet").evaluate(el=>el.scrollIntoView({block:"start"}));
        await page.evaluate(()=>window.scrollBy(0,-72));
      }
      await shot("forecast");
      await page.getByRole("button", { name: /Worker portal/ }).click();
      await page.getByRole("link", { name: "Overview" }).click();
      await noOverflow();
      console.log(
        "PASS: directory, saved Warangal profile, pricing guard, Guwahati selection, mobile and desktop layouts.",
      );
    } finally {
      await browser.close();
    }
  },
  { ai: false },
);
