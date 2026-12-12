import assert from 'node:assert/strict';
import { withStack } from './native-stack.mjs';
await withStack(async ({web})=>{
  const page=await fetch(web);assert.equal(page.status,200);
  assert.match(await page.text(),/id="root"/);
  console.log('Browser entry HTML: 200; React mount present');
});
console.log('Native stack smoke PASS (not a Docker Compose test)');
