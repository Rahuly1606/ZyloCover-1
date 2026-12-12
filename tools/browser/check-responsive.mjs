import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { withStack } from '../native-stack.mjs';
import { launchBrowser } from './launch.mjs';

const viewports = [{width:375,height:812},{width:768,height:1024},{width:1440,height:900}];
const shotDir = process.env.SHOT_DIR ? path.resolve(process.env.SHOT_DIR) : null;
if (shotDir) await mkdir(shotDir,{recursive:true});

async function assertFits(page) {
  const size = await page.evaluate(() => ({ width: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  assert.ok(size.content <= size.width, `Horizontal overflow: ${size.content}px content in ${size.width}px viewport`);
}

await withStack(async ({web}) => {
  const browser = await launchBrowser();
  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({viewport,locale:'en-IN',reducedMotion:'reduce'});
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', err => errors.push(err.message));
        const response = await page.goto(web,{waitUntil:'domcontentloaded'});
        assert.equal(response?.status(),200);
        await page.locator('h1:visible').first().waitFor();
        await page.getByText('Simulated prototype',{exact:true}).filter({visible:true}).first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        await assertFits(page);
        if (shotDir) await page.screenshot({path:path.join(shotDir,`landing-${viewport.width}.png`),animations:'disabled'});
        const link = page.locator('a[href="/register"]:visible, a[href="/login"]:visible').first();
        const href = await link.getAttribute('href');
        assert.ok(['/register','/login'].includes(href));
        await link.click();
        await page.waitForURL(url => url.origin === web && url.pathname === href);
        await page.locator('input[type="password"]:visible').first().waitFor();
        await assertFits(page);
        assert.deepEqual(errors,[], 'Uncaught page errors');
        console.log(`${viewport.width}x${viewport.height}: visible disclaimer, no horizontal overflow, navigated to ${href} and found password form`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
});
