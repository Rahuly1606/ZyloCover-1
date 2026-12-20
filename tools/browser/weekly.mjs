// Real browser, Express and isolated MongoDB. No public provider/network fixtures or private .env.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runSeed } from '../../backend/src/seed.js';
import { withStack } from '../native-stack.mjs';
import { launchBrowser } from './launch.mjs';

const password = randomBytes(24).toString('base64url');
const screenshotDir = process.env.SHOT_DIR ? resolve(process.env.SHOT_DIR) : null;
const endpoint = (path) => `/api/v1${path}`;
async function read(response, status, label) {
  assert.equal(response.status(), status, label);
  const body = await response.json();
  assert.equal(body.success, true, label);
  return body.data;
}
async function open(browser, web, {email, path, viewport}) {
  const context = await browser.newContext({ baseURL: web, viewport });
  await read(await context.request.post(endpoint('/auth/login'), {data:{email,password}}),200,'Seed account login');
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(path);
  return {page,context};
}
async function noOverflow(page) {
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'The whole page should fit the viewport');
}
async function record(page,name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir,{recursive:true});
  await page.screenshot({ path:join(screenshotDir,name), mask:[page.locator('.zc-identity')], maskColor:'#102b45', animations:'disabled' });
}
await withStack(async({web,env})=>{
  assert.equal((await runSeed({...env,ENABLE_DEMO_SEED:'true',DEMO_PASSWORD:password})).inserted,4);
  const browser=await launchBrowser();
  try {
    const worker=await open(browser,web,{email:'mira@zylo.example',path:'/worker/benefit-calculator',viewport:{width:390,height:860}});
    const w=worker.page;
    const ledgerBefore=await read(await worker.context.request.get(endpoint('/payouts')),200,'List payouts');
    const policiesBefore=await read(await worker.context.request.get(endpoint('/policies')),200,'List policies');
    await w.getByRole('heading',{name:'Compare weekly plans'}).waitFor();
    await w.getByLabel('Plan',{exact:true}).selectOption({label:'Standard (recommended)'});
    await w.getByLabel('City',{exact:true}).selectOption('Mumbai');
    await w.getByLabel('Occupation',{exact:true}).selectOption('two_wheeler_delivery');
    const [quoteResponse]=await Promise.all([
      w.waitForResponse(r=>new URL(r.url()).pathname===endpoint('/pricing/quote')),
      w.getByRole('button',{name:'Calculate weekly price'}).click(),
    ]);
    const quote=await read(quoteResponse,200,'Quote from the real API');
    assert.equal(quote.plan.code,'standard');
    assert.equal(quote.quote.finalWeeklyPaise,8900);
    assert.equal(quote.quote.schedule.find(r=>r.type==='rain'&&r.tier==='T2')?.amountPaise,32000);
    await w.getByRole('heading',{name:'Standard: weekly receipt'}).waitFor();
    await w.getByText('₹89',{exact:true}).waitFor();
    await w.getByRole('heading',{name:'Simulated payout schedule'}).waitFor();
    await noOverflow(w);
    await record(w,'weekly-receipt-mobile.png');
    await w.getByRole('button',{name:'Compare single-week prices'}).click();
    await w.getByText(/Enter both daily and weekly earnings to rank/).waitFor();
    await noOverflow(w);
    await w.getByRole('button',{name:'Select Lite for a new quote'}).waitFor();
    const [historyResponse]=await Promise.all([
      w.waitForResponse(r=>new URL(r.url()).pathname===endpoint('/pricing/backtest')),
      w.getByRole('button',{name:'Run historical backtest'}).click(),
    ]);
    const replay=await read(historyResponse,200,'Backtest response');
    assert.equal(replay.available,false,'A fresh demo should not invent archived values');
    await w.getByText(replay.reason,{exact:true}).waitFor();
    assert.deepEqual(await read(await worker.context.request.get(endpoint('/payouts')),200,'List payouts after preview'),ledgerBefore);
    assert.deepEqual(await read(await worker.context.request.get(endpoint('/policies')),200,'List policies after preview'),policiesBefore);
    console.log('Chromium worker (390px): ₹89 Standard preview, ₹320 rain T2, honest no-archive state, no policy/payout changes or horizontal overflow.');
    const buyer=await open(browser,web,{email:'tara@zylo.example',path:'/worker/benefit-calculator',viewport:{width:390,height:860}});
    const b=buyer.page;
    await b.getByLabel('Plan',{exact:true}).selectOption({label:'Standard (recommended)'});
    await b.getByLabel('City',{exact:true}).selectOption('Bengaluru');
    await b.getByLabel('Occupation',{exact:true}).selectOption('four_wheeler_cab');
    await b.getByLabel(/Declared daily earnings/).fill('500');
    await b.getByRole('button',{name:'Calculate weekly price'}).click();
    await b.getByRole('button',{name:'Estimate seasonal trigger risk'}).click();
    await b.getByText('Insufficient complete archive days.').waitFor();
    await b.getByRole('checkbox',{name:/Renew automatically/}).check();
    await b.getByRole('checkbox',{name:/I confirm the selected occupation/}).check();
    await b.getByRole('button',{name:'Activate one week'}).click();
    await b.getByRole('link',{name:'View policy'}).click();
    await b.getByRole('heading',{name:'Weekly terms'}).waitFor();
    await b.getByRole('button',{name:'Stop weekly renewal'}).click();
    await b.getByText(/No automatic renewal/).waitFor();
    await noOverflow(b);
    await buyer.context.close();
    console.log('Weekly activation, advisory fallback and saved terms passed.');
    const admin=await open(browser,web,{email:'admin@zylo.example',path:'/admin/weekly-pricing',viewport:{width:1280,height:900}});
    const a=admin.page;
    await a.getByRole('heading',{name:'Loss-ratio watch'}).waitFor();
    const watch=await read(await admin.context.request.get(endpoint('/admin/pricing/watch')),200,'Real loss-ratio watch');
    assert.equal(watch.rows.length,12);
    assert.equal(watch.calibration.length,4);
    assert.ok(watch.rows.some(row=>row.underpriced),'Show rather than hide cap pressure in the seeded assumption model');
    await a.getByRole('heading',{name:'Calibration status'}).waitFor();
    await noOverflow(a);
    await record(a,'weekly-loss-ratio.png');
    await a.getByRole('button',{name:'Plan library'}).click();
    await a.getByRole('heading',{name:'Weekly plan library'}).waitFor();
    await a.getByRole('button',{name:'Edit Standard'}).click();
    await a.getByRole('heading',{name:'Revise Standard'}).waitFor();
    console.log('Chromium admin (1280px): 12 plan/city rows, four calibration statuses, cap pressure visible; version editor opens.');
  } finally { await browser.close(); }
},{ai:false});
