import assert from 'node:assert/strict';
import test from 'node:test';
import { weeklyBalances } from '../src/domain/weekly.js';
const at = Date.parse('2026-04-01T18:30:00Z');
const policy = {
  _id: 'current',
  startsAt: new Date(at - 7 * 86400000),
  snapshot: {
    terms: {
      dailyBenefitPaise: 35000,
      annualLimitPaise: 1200000,
      weekly: { weeklyLimitPaise: 120000 },
    },
  },
};
test('dashboard balances reset at IST midnight and the activation anniversary week', () => {
  const rows = [
    { weeklyAt: new Date(at - 1), policyId: 'current', weeklyPeril: 'rain', amountPaise: 28000 },
    { weeklyAt: new Date(at), policyId: 'previous', weeklyPeril: 'heat', amountPaise: 7000 },
  ];
  assert.deepEqual(weeklyBalances(policy, at, rows, 1200000), {
    dailyRemainingPaise: 28000,
    weeklyRemainingPaise: 120000,
    annualRemainingPaise: 1165000,
  });
  assert.equal(weeklyBalances(policy, at, rows, 1200000, 'heat').dailyRemainingPaise, 0);
});
test('reservations never increase available balances or produce negative values', () => {
  for (let n = 0; n <= 1300000; n += 1000) {
    const rows = [
      { weeklyAt: new Date(at), policyId: 'current', weeklyPeril: 'rain', amountPaise: n },
    ];
    const b = weeklyBalances(policy, at, rows, 1100000);
    assert.equal(b.dailyRemainingPaise, Math.max(0, 35000 - n));
    assert.equal(b.weeklyRemainingPaise, Math.max(0, 120000 - n));
    assert.equal(b.annualRemainingPaise, Math.min(1100000, Math.max(0, 1200000 - n)));
  }
});
