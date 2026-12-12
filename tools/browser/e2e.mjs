// Two real browser sessions; no intercepted requests, mock data stores or external URLs.
// From the repo root: node tools/browser/e2e.mjs
// AI_OFFLINE=1 skips launching FastAPI; SHOT_DIR opts in to real screenshots.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withStack } from "../native-stack.mjs";
import { launchBrowser } from "./launch.mjs";

const offline = process.env.AI_OFFLINE === "1";
const shotDir = process.env.SHOT_DIR
  ? path.resolve(process.env.SHOT_DIR)
  : null;
if (shotDir) await mkdir(shotDir, { recursive: true });
const newPassword = () => randomBytes(24).toString("base64url");
const password = newPassword(),
  adminPassword = newPassword();
const email = `journey-${randomUUID()}@zylo.example`;
const apiPath = (endpoint) => `/api/v1${endpoint}`;

async function body(res, expected) {
  const pathname = new URL(res.url()).pathname;
  assert.equal(
    res.status(),
    expected,
    `${pathname}: expected HTTP ${expected}, got ${res.status()}`,
  );
  const reply = await res.json();
  assert.equal(reply.success, true, `${pathname}: missing success envelope`);
  assert.ok(Object.hasOwn(reply, "data"), `${pathname}: missing data`);
  return reply.data;
}
// Capture the actual POST/PATCH produced by the button, including any server-side error.
async function submit(page, endpoint, method, button, status) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === apiPath(endpoint) &&
        r.request().method() === method,
    ),
    button.click(),
  ]);
  return body(response, status);
}
async function read(ctx, web, endpoint) {
  return body(await ctx.request.get(web + apiPath(endpoint)), 200);
}
function countOne(items, predicate, label) {
  assert.ok(Array.isArray(items), `${label}: expected a list`);
  const matches = items.filter(predicate);
  assert.equal(
    matches.length,
    1,
    `${label}: expected exactly one linked record, got ${matches.length}`,
  );
  return matches[0];
}
async function notice(page) {
  await page
    .getByText("Simulated prototype", { exact: true })
    .filter({ visible: true })
    .first()
    .waitFor();
  await page
    .getByText("No real money is collected or paid.", { exact: true })
    .first()
    .waitFor();
}
async function goPortal(page, pathname, web) {
  await page
    .getByRole("navigation")
    .locator(`a[href="${pathname}"]`)
    .first()
    .click();
  await page.waitForURL((u) => u.origin === web && u.pathname === pathname);
  await notice(page);
}
async function capture(page, name) {
  if (!shotDir) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: path.join(shotDir, `${name}.png`),
    animations: "disabled",
    maskColor: "#173849",
    mask: [
      page.locator(".zc-identity"),
      page.locator("input[type=password],input[type=email]"),
    ],
  });
}
async function simulatedLedger(
  ctx,
  web,
  { id: eventId },
  { id: policyId },
  evaluationId,
) {
  // Read via the worker's own server-checked cookie, never an admin DB query.
  const [payouts, transactions, notices] = await Promise.all(
    ["/payouts", "/transactions", "/notifications"].map((route) =>
      read(ctx, web, route),
    ),
  );
  const payout = countOne(
    payouts,
    (p) => p.eventId === eventId && p.policyId === policyId,
    "Payout",
  );
  assert.equal(
    payout.status,
    "PAID",
    "Expected the simulated payment to be settled",
  );
  assert.ok(Number.isSafeInteger(payout.amountPaise) && payout.amountPaise > 0);
  const transaction = countOne(
    transactions,
    (t) => t.payoutId === payout.id,
    "Simulated ledger credit",
  );
  assert.equal(
    transaction.amountPaise,
    payout.amountPaise,
    "Payout and credit disagree",
  );
  const related = notices.filter(
    (n) =>
      n.payoutId === payout.id ||
      n.evaluationId === evaluationId ||
      n.eventId === eventId,
  );
  assert.ok(
    related.length > 0,
    "No persisted notification links to this worker’s event, payout or evaluation",
  );
  assert.ok(
    related.some((n) => typeof (n.message ?? n.body ?? n.title) === "string"),
    "Outcome notification must be human-readable",
  );
  return {
    payout,
    transaction,
    related,
    payoutCount: payouts.length,
    transactionCount: transactions.length,
    notificationIds: notices.map((n) => n.id).sort(),
  };
}
async function moneyOnPage(page, paise, scope = page.getByRole("main")) {
  const raw = new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(paise / 100);
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `₹\\s*${escaped}${Number.isInteger(paise / 100) ? "(?:\\.00)?" : ""}(?![\\d.])`,
  );
  // Search in content, not the navigation or a queried value injected by the test.
  await scope.getByText(pattern).filter({ visible: true }).first().waitFor();
}
async function journey({ web, env, aiUrl }) {
  if (offline) {
    let reachable = false;
    try {
      await fetch(`${aiUrl}/health`, { signal: AbortSignal.timeout(1000) });
      reachable = true;
    } catch {
      /* expected */
    }
    assert.equal(
      reachable,
      false,
      "AI_OFFLINE runs must not have a reachable AI service",
    );
  }
  execFileSync(process.execPath, ["src/seed.js"], {
    cwd: fileURLToPath(new URL("../../backend/", import.meta.url)),
    env: { ...env, ENABLE_DEMO_SEED: "true", DEMO_PASSWORD: adminPassword },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const browser = await launchBrowser();
  try {
    const opts = {
      viewport: { width: 1280, height: 960 },
      locale: "en-IN",
      timezoneId: "Asia/Kolkata",
      reducedMotion: "reduce",
    };
    const wctx = await browser.newContext(opts),
      actx = await browser.newContext(opts);
    const w = await wctx.newPage(),
      a = await actx.newPage();
    const errors = [];
    for (const page of [w, a]) {
      page.setDefaultTimeout(15000);
      page.on("pageerror", (err) => errors.push(err.message));
    }
    // Both people start unauthenticated. No user is imported through the API.
    await w.goto(web + "/register");
    await w.getByLabel("Display name", { exact: true }).fill("Journey rider");
    await w.getByLabel("Email", { exact: true }).fill(email);
    await w.getByLabel("Password", { exact: true }).fill(password);
    const user = await submit(
      w,
      "/auth/register",
      "POST",
      w.getByRole("button", { name: "Create account", exact: true }),
      201,
    );
    assert.equal(user.role, "worker");
    await w.waitForURL("**/worker/profile");
    await w.getByLabel("Occupation", { exact: true }).selectOption("delivery");
    await w.getByLabel("Platform", { exact: true }).fill("Demo courier");
    await w.getByLabel("Working city", { exact: true }).selectOption("Mumbai");
    const profiled = await submit(
      w,
      "/me/profile",
      "PATCH",
      w.getByRole("button", { name: "Save profile", exact: true }),
      200,
    );
    assert.equal(profiled.id, user.id);
    assert.equal(profiled.profile.city, "Mumbai");
    await w.waitForURL("**/worker");
    await notice(w);
    console.log(
      "E2E: new worker registered and completed Mumbai delivery profile through the browser",
    );

    await goPortal(w, "/worker/plans", web);
    await w
      .getByRole("link", { name: "View Shift Essential", exact: true })
      .click();
    await w
      .getByRole("heading", { name: "Shift Essential", exact: true })
      .waitFor();
    const planId = new URL(w.url()).pathname.split("/").at(-1);
    const quote = await submit(
      w,
      `/plans/${planId}/estimate`,
      "POST",
      w.getByRole("button", { name: "Get my estimate" }),
      200,
    );
    assert.ok(quote.premiumPaise > 0);
    const draft = await submit(
      w,
      "/policies",
      "POST",
      w.getByRole("button", { name: "Create policy draft" }),
      201,
    );
    assert.equal(draft.status, "DRAFT");
    await w
      .getByRole("button", { name: "Activate simulated policy", exact: true })
      .click();
    const confirm = w.getByRole("dialog", {
      name: "Activate this simulated policy?",
    });
    const policy = await submit(
      w,
      `/policies/${draft.id}/activate`,
      "POST",
      confirm.getByRole("button", { name: "Confirm activation" }),
      200,
    );
    assert.equal(policy.id, draft.id);
    assert.equal(policy.status, "ACTIVE");
    assert.equal(policy.ownerId, user.id);
    assert.equal(policy.snapshot.terms.waitingHours, 0);
    assert.equal(policy.premium.premiumPaise, quote.premiumPaise);
    await w.getByText("Simulated policy activated.", { exact: true }).waitFor();
    await notice(w);
    await capture(w, "worker-active-policy");
    console.log(
      "E2E: server quote matched frozen premium; worker confirmed active Shift Essential policy",
    );

    await a.goto(web + "/login");
    await a.getByLabel("Email", { exact: true }).fill("admin@zylo.example");
    await a.getByLabel("Password", { exact: true }).fill(adminPassword);
    await a.getByRole("button", { name: "Sign in", exact: true }).click();
    await a.waitForURL("**/admin");
    await goPortal(a, "/admin/simulator", web);
    assert.equal((await read(actx, web, "/me")).role, "admin");
    assert.equal(
      (await read(wctx, web, "/me")).id,
      user.id,
      "Admin sign-in must not replace worker session",
    );
    const scenario = a.getByLabel("Named scenario", { exact: true });
    await scenario.selectOption({ label: "Mumbai monsoon deluge" });
    const submitted = await submit(
      a,
      "/admin/events/simulate",
      "POST",
      a.getByRole("button", { name: "Run simulation", exact: true }),
      201,
    );
    const { event } = submitted;
    assert.equal(submitted.duplicate, false);
    assert.equal(event.source, "simulated");
    assert.equal(event.city, "Mumbai");
    assert.equal(event.type, "rain");
    const trace = a.getByRole("region", { name: "Last confirmed result" });
    await trace.getByText("Simulated", { exact: true }).first().waitFor();
    await trace
      .getByRole("list", { name: "Recorded processing steps" })
      .waitFor();
    await trace
      .getByRole("region", { name: "Eligible policies", exact: true })
      .getByRole("article")
      .first()
      .waitFor();
    await capture(a, "admin-simulated-observation");
    const evaluations = await read(wctx, web, "/evaluations");
    const ev = countOne(
      evaluations,
      (r) => r.eventId === event.id && r.policyId === policy.id,
      "Worker evaluation",
    );
    assert.equal(ev.ownerId, user.id);
    assert.equal(ev.source, "simulated");
    assert.equal(ev.outcome, "ELIGIBLE");
    assert.equal(ev.ruleResults.length, 7);
    assert.equal(new Set(ev.ruleResults.map((r) => r.code)).size, 7);
    assert.ok(
      ev.ruleResults.every(
        (r) => r.passed === true && r.reason.trim().length > 0,
      ),
    );
    await goPortal(w, "/worker/explanations", web);
    const explanation = w.getByRole("article", {
      name: "Shift Essential: Eligible",
      exact: true,
    });
    await explanation
      .getByText("Rule-by-rule explanation", { exact: false })
      .click();
    const checks = explanation.getByRole("list", {
      name: "Saved policy checks",
    });
    await checks.waitFor();
    assert.equal(await checks.getByRole("listitem").count(), 7);
    await capture(w, "worker-rule-explanation");
    console.log(
      "E2E: admin submitted a qualifying simulated rain event; worker saw seven saved passing rules",
    );

    const before = await simulatedLedger(wctx, web, event, policy, ev.id);
    const processed = await read(actx, web, `/admin/events/${event.id}`);
    assert.equal(
      processed.status,
      "PROCESSED",
      "A settled event must be marked processed",
    );
    const terms = policy.snapshot.terms;
    const expected = Math.min(
      Math.floor(
        (terms.dailyBenefitPaise *
          terms.severityPercent[ev.severity] *
          ev.coveredDays +
          50) /
          100,
      ),
      terms.perEventLimitPaise,
      terms.annualLimitPaise - policy.paidPaise,
    );
    assert.equal(
      before.payout.amountPaise,
      expected,
      "Settled amount must follow the frozen policy formula",
    );
    await goPortal(w, "/worker", web);
    await moneyOnPage(w, expected);
    await capture(w, "worker-paid-dashboard");
    await goPortal(w, "/worker/payouts", web);
    await moneyOnPage(w, expected);
    await w
      .getByRole("main")
      .getByText(/\bpaid\b/i)
      .filter({ visible: true })
      .first()
      .waitFor();
    await capture(w, "worker-payouts");
    // Some portal layouts combine transactions with the payout record on one page.
    const transactionNav = w
      .getByRole("navigation")
      .locator('a[href="/worker/transactions"]');
    if (await transactionNav.count())
      await goPortal(w, "/worker/transactions", web);
    const ledgerTable = w
      .getByRole("main")
      .getByRole("table", { name: /transaction|ledger|credit/i });
    await ledgerTable.waitFor();
    await moneyOnPage(w, expected, ledgerTable);
    await goPortal(w, "/worker/notifications", web);
    const n = before.related.find((n) => n.message || n.body || n.title);
    await w
      .getByRole("main")
      .getByText(n.message ?? n.body ?? n.title, { exact: false })
      .first()
      .waitFor();
    await capture(w, "worker-notification");
    console.log(
      `E2E: dashboard and portal show ${expected} paise simulated; receipt, ledger credit and worker notification linked`,
    );

    await scenario.selectOption({ label: "Duplicate event" });
    const replay = await submit(
      a,
      "/admin/events/simulate",
      "POST",
      a.getByRole("button", {
        name: "Replay identical observation",
        exact: true,
      }),
      200,
    );
    assert.equal(replay.duplicate, true);
    assert.equal(replay.event.id, event.id);
    const after = await simulatedLedger(wctx, web, event, policy, ev.id);
    assert.equal(after.payout.id, before.payout.id);
    assert.equal(after.transaction.id, before.transaction.id);
    assert.equal(after.payoutCount, before.payoutCount);
    assert.equal(after.transactionCount, before.transactionCount);
    assert.deepEqual(after.notificationIds, before.notificationIds);
    const saved = await read(wctx, web, `/policies/${policy.id}`);
    assert.equal(saved.paidPaise, expected);
    assert.equal(saved.reservedPaise, 0);
    assert.deepEqual(errors, [], "Uncaught browser errors");
    console.log(
      "E2E: identical replay retained the same event, payout, transaction and notification IDs; no additional debit or credit",
    );
    console.log(
      `E2E PASS (${offline ? "AI service stopped" : "AI service running"}; real Chromium, Express and MongoDB)`,
    );
  } finally {
    await browser.close();
  }
}
try {
  await withStack(journey, { ai: !offline });
} catch (err) {
  // An assertion or browser error must fail CI, without echoing filled credentials.
  let message = String(err.stack || err.message || err);
  for (const value of [password, adminPassword, email])
    message = message.replaceAll(value, "[redacted]");
  console.error(message);
  process.exitCode = 1;
}
