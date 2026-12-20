import assert from 'node:assert/strict';
import test from 'node:test';
import { startFixture } from '../test-support/fixture.js';
test('support isolates workers, restricts resolution and preserves the first response', async (t) => {
  const fx = await startFixture();
  t.after(() => fx.close());
  const a = await fx.makeUser(),
    b = await fx.makeUser(),
    admin = await fx.makeUser({ role: 'admin' });
  const url = '/api/v1/support';
  const ticket = (
    await a.agent
      .post(url)
      .send({ category: 'Weather', question: 'Where is the reading?' })
      .expect(201)
  ).body.data;
  assert.equal((await b.agent.get(url).expect(200)).body.data.length, 0);
  const answer = (agent) =>
    agent.patch(url + '/' + ticket._id).send({ resolution: 'See local conditions.' });
  await answer(b.agent).expect(403);
  await answer(admin.agent).expect(200);
  await answer(admin.agent).expect(409);
  assert.equal(
    (await a.agent.get(url).expect(200)).body.data[0].resolution,
    'See local conditions.',
  );
});
