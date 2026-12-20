// Only run against the local Compose demo after checking the service binding.
import { execFileSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { launchBrowser } from "./launch.mjs";
const binding = execFileSync("docker", ["compose", "port", "frontend", "80"], {
  encoding: "utf8",
}).trim();
assert.equal(binding, "127.0.0.1:5173");
assert.ok(process.env.DEMO_PASSWORD, "Load the local demo password");
const browser = await launchBrowser();
try {
  const ctx = await browser.newContext({
    baseURL: "http://" + binding,
    viewport: { width: 375, height: 812 },
  });
  const path = "/api/v1";
  const login = await ctx.request.post(path + "/auth/login", {
    maxRedirects: 0,
    data: { email: "mira@zylo.example", password: process.env.DEMO_PASSWORD },
  });
  assert.equal(login.status(), 200);
  const p = await ctx.newPage();
  await p.goto("/worker");
  await p.getByRole("button", { name: "Refresh coverage" }).waitFor();
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  const plans = await ctx.request.get(path + "/pricing/plans");
  assert.ok(plans.ok());
  const plan = (await plans.json()).data.plans.find(
    (p) => p.code === "standard",
  );
  const start = Date.now();
  for (let i = 0; i < 3; i++) {
    const batch = await Promise.all(
      Array.from({ length: 8 }, () => ctx.request.get(path + "/overview")),
    );
    for (const r of batch) {
      assert.ok(r.ok());
      assert.equal((await r.json()).data.city, "Mumbai");
    }
  }
  console.log(
    "Mobile dashboard and 24 local overview reads passed in",
    Date.now() - start,
    "ms",
  );
  for (const city of ["Mumbai", "Delhi", "Bengaluru", "Chennai"]) {
    const r = await ctx.request.post(path + "/pricing/advisory", {
      data: { city, planId: plan.id },
    });
    assert.equal(r.status(), 200);
    const a = (await r.json()).data;
    console.log(
      city,
      a.state,
      "complete days",
      a.validDays,
      "Brier",
      a.brier,
      "baseline",
      a.baseline,
    );
    assert.equal(a.state, "fitted");
    assert.ok(a.validDays >= 730 && a.brier >= 0 && a.brier <= 1);
  }
} finally {
  await browser.close();
}
