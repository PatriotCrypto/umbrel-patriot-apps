'use strict';
// Solo mining is a lottery. These are the honest numbers for it.
const BLOCKS_PER_DAY = 144;

function oddsFor(hashrate, networkHps) {
  if (!(hashrate > 0) || !(networkHps > 0)) {
    return { share: 0, perDay: 0, perYear: 0, expectedDays: null, expectedYears: null };
  }
  const p = Math.min(hashrate / networkHps, 0.999999);
  const perDay = -Math.expm1(BLOCKS_PER_DAY * Math.log1p(-p));
  const perYear = -Math.expm1(BLOCKS_PER_DAY * 365 * Math.log1p(-p));
  const expectedDays = 1 / (BLOCKS_PER_DAY * p);
  return { share: p, perDay, perYear, expectedDays, expectedYears: expectedDays / 365 };
}

// How close a single share came to being a block: best share difficulty / network difficulty.
// 1.0 (100%) would have been a block.
function closeness(best, difficulty) {
  if (!(best > 0) || !(difficulty > 0)) return 0;
  return best / difficulty;
}

module.exports = { oddsFor, closeness, BLOCKS_PER_DAY };
