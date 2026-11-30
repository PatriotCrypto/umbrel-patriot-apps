'use strict';
// Rough planting table for a temperate US garden. Timing is worked out from
// YOUR last and first frost dates, so it moves with your location.
//
// kind 'spring': timed from the LAST frost. 'fall': timed backwards from the
// FIRST frost. 'garlic': planted in fall, harvested the next summer.
// sowRel: weeks from last frost to plant outdoors (negative = before).
// indoor: weeks before last frost to start seeds indoors (0 = none).
// dtm: days from planting to first harvest.

const { addDays, mmddToDate } = require('./dates');

const CROPS = [
  { crop: 'Tomato', kind: 'spring', sowRel: 1, indoor: 6, dtm: 75 },
  { crop: 'Pepper', kind: 'spring', sowRel: 2, indoor: 8, dtm: 80 },
  { crop: 'Potato', kind: 'spring', sowRel: -2, indoor: 0, dtm: 100 },
  { crop: 'Sweet potato', kind: 'spring', sowRel: 2, indoor: 0, dtm: 110 },
  { crop: 'Sweet corn', kind: 'spring', sowRel: 1, indoor: 0, dtm: 80 },
  { crop: 'Green beans', kind: 'spring', sowRel: 1, indoor: 0, dtm: 55 },
  { crop: 'Dry beans', kind: 'spring', sowRel: 1, indoor: 0, dtm: 95 },
  { crop: 'Peas', kind: 'spring', sowRel: -6, indoor: 0, dtm: 65 },
  { crop: 'Winter squash', kind: 'spring', sowRel: 1, indoor: 0, dtm: 100 },
  { crop: 'Pumpkin', kind: 'spring', sowRel: 1, indoor: 0, dtm: 105 },
  { crop: 'Zucchini', kind: 'spring', sowRel: 1, indoor: 0, dtm: 55 },
  { crop: 'Cucumber', kind: 'spring', sowRel: 1, indoor: 0, dtm: 60 },
  { crop: 'Onion', kind: 'spring', sowRel: -4, indoor: 10, dtm: 110 },
  { crop: 'Cabbage', kind: 'spring', sowRel: -3, indoor: 9, dtm: 75 },
  { crop: 'Broccoli', kind: 'spring', sowRel: -2, indoor: 8, dtm: 65 },
  { crop: 'Carrot', kind: 'spring', sowRel: -2, indoor: 0, dtm: 70 },
  { crop: 'Beet', kind: 'spring', sowRel: -2, indoor: 0, dtm: 55 },
  { crop: 'Radish', kind: 'spring', sowRel: -4, indoor: 0, dtm: 25 },
  { crop: 'Lettuce', kind: 'spring', sowRel: -4, indoor: 0, dtm: 45 },
  { crop: 'Spinach', kind: 'spring', sowRel: -6, indoor: 0, dtm: 40 },
  { crop: 'Kale', kind: 'spring', sowRel: -4, indoor: 0, dtm: 55 },
  { crop: 'Turnip (fall)', kind: 'fall', sowRel: 0, indoor: 0, dtm: 50 },
  { crop: 'Collards (fall)', kind: 'fall', sowRel: 0, indoor: 0, dtm: 65 },
  { crop: 'Carrot (fall)', kind: 'fall', sowRel: 0, indoor: 0, dtm: 70 },
  { crop: 'Garlic', kind: 'garlic', sowRel: 2, indoor: 0, dtm: 240 },
];

// Dates for one crop given the year's frost dates: { indoor, plant, harvest } (YYYY-MM-DD or null).
function plan(c, lastFrost, firstFrost) {
  let plant; let indoor = null;
  if (c.kind === 'spring') {
    plant = addDays(lastFrost, c.sowRel * 7);
    if (c.indoor) indoor = addDays(lastFrost, -c.indoor * 7);
  } else if (c.kind === 'fall') {
    plant = addDays(firstFrost, -(c.dtm + 14)); // matures about two weeks before first frost
  } else {
    plant = addDays(firstFrost, c.sowRel * 7);  // garlic: two weeks after first frost
  }
  return { indoor, plant, harvest: addDays(plant, c.dtm) };
}

// Month numbers (1-12) touched by a date range, wrapping across the year end.
function monthsBetween(a, b) {
  const out = [];
  let y = +a.slice(0, 4); let m = +a.slice(5, 7);
  const ey = +b.slice(0, 4); const em = +b.slice(5, 7);
  for (let i = 0; i < 30 && (y < ey || (y === ey && m <= em)); i++) {
    out.push(m);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

// What to show on the calendar. Each crop gets its months for starting indoors,
// planting, and harvesting.
function calendar(frost, year) {
  const last = mmddToDate(frost.last, year);
  const first = mmddToDate(frost.first, year);
  return CROPS.map((c) => {
    const p = plan(c, last, first);
    const plantEnd = addDays(p.plant, 21);
    const harvestEnd = addDays(p.harvest, 28);
    return {
      crop: c.crop,
      indoor: p.indoor ? monthsBetween(p.indoor, addDays(p.indoor, 14)) : [],
      plant: monthsBetween(p.plant, plantEnd),
      harvest: monthsBetween(p.harvest, harvestEnd),
      plantDate: p.plant, indoorDate: p.indoor, harvestDate: p.harvest,
    };
  });
}

module.exports = { CROPS, plan, calendar };
