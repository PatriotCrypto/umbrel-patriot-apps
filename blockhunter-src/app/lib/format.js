'use strict';
// Short, readable numbers for notifications (the browser has its own copy for the page).
function scale(v, units, step) {
  let i = 0;
  while (v >= step && i < units.length - 1) { v /= step; i++; }
  return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + ' ' + units[i];
}
function fmtHash(h) { return !(h > 0) ? '0 H/s' : scale(h, ['H/s', 'KH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s', 'EH/s'], 1000); }
function fmtDiff(d) { return !(d > 0) ? '0' : scale(d, ['', 'K', 'M', 'G', 'T', 'P'], 1000).trim(); }
module.exports = { fmtHash, fmtDiff };
