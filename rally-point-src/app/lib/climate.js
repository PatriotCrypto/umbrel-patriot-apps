'use strict';
// Optional, user-started lookup: place name or ZIP -> coordinates -> average
// frost dates from ~10 years of weather history (Open-Meteo, no account, no key).
// Only the typed place and the coordinates leave the server, and only when the
// user presses the button.

const GEO = 'https://geocoding-api.open-meteo.com/v1/search';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';

async function getJson(fetchFn, url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await fetchFn(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error('The weather service answered with an error (' + res.status + ').');
    return await res.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The weather service took too long. Try again, or enter your frost dates by hand.');
    if (/weather service/.test(e.message)) throw e;
    throw new Error('Could not reach the weather service. Check the internet connection, or enter your frost dates by hand.');
  } finally { clearTimeout(t); }
}

async function geocode(query, fetchFn) {
  const q = String(query || '').trim().slice(0, 80);
  if (q.length < 2) throw new Error('Type a ZIP code or a city name.');
  const isZip = /^\d{5}$/.test(q);
  const url = GEO + '?name=' + encodeURIComponent(q) + '&count=6&language=en&format=json' + (isZip ? '&countryCode=US' : '');
  const j = await getJson(fetchFn, url);
  return (j.results || []).slice(0, 6).map((r) => ({
    label: [r.name, r.admin1, r.country_code].filter(Boolean).join(', '),
    lat: Math.round(r.latitude * 10000) / 10000,
    lon: Math.round(r.longitude * 10000) / 10000,
  }));
}

const REF = Date.UTC(2001, 0, 1); // non-leap reference year for day-of-year math
const doy = (mm, dd) => Math.round((Date.UTC(2001, mm - 1, dd) - REF) / 86400000);
const fromDoy = (n) => {
  const d = new Date(REF + n * 86400000);
  return String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
};
const median = (a) => { const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

// Average last spring and first fall day with a low at or below FROST_F.
// Frost forms on plants when the air is about 36 F (leaves run colder than the
// air), and weather-model grids read slightly warm, so 36 F matches what
// gardeners call the average frost dates and errs on the safe side.
const FROST_F = 36;
function frostFromDaily(times, mins) {
  const spring = []; const fall = [];
  const byYear = {};
  for (let i = 0; i < times.length; i++) {
    if (mins[i] == null) continue;
    const y = times[i].slice(0, 4);
    (byYear[y] = byYear[y] || []).push([times[i], mins[i]]);
  }
  for (const rows of Object.values(byYear)) {
    if (rows.length < 300) continue; // skip incomplete years
    let lastSpring = null; let firstFall = null;
    for (const [d, t] of rows) {
      if (t > FROST_F) continue;
      const mm = +d.slice(5, 7); const dd = +d.slice(8, 10);
      if (mm <= 6) lastSpring = doy(mm, dd);
      else if (firstFall == null) firstFall = doy(mm, dd);
    }
    if (lastSpring != null) spring.push(lastSpring);
    if (firstFall != null) fall.push(firstFall);
  }
  if (!spring.length && !fall.length) return { last: '01-01', first: '12-31', years: Object.keys(byYear).length, frostFree: true };
  return {
    last: spring.length ? fromDoy(median(spring)) : '01-01',
    first: fall.length ? fromDoy(median(fall)) : '12-31',
    years: Math.max(spring.length, fall.length),
    frostFree: false,
  };
}

// Rain by calendar month from daily totals in inches. For each month we keep the
// average AND a cautious figure: the 25th percentile of that month across the
// years (a drier-than-usual year), so supply planning does not lean on wet years.
function rainFromDaily(times, precip) {
  const sums = {};   // 'YYYY-MM' -> inches
  const days = {};   // year -> days with data
  for (let i = 0; i < times.length; i++) {
    if (precip[i] == null) continue;
    const ym = times[i].slice(0, 7); const y = times[i].slice(0, 4);
    sums[ym] = (sums[ym] || 0) + precip[i]; days[y] = (days[y] || 0) + 1;
  }
  const years = Object.keys(days).filter((y) => days[y] >= 300);
  if (!years.length) return null;
  const monthly = []; const avg = [];
  for (let m = 1; m <= 12; m++) {
    const v = years.map((y) => sums[y + '-' + String(m).padStart(2, '0')] || 0).sort((a, b) => a - b);
    monthly.push(Math.round(v[Math.floor(0.25 * (v.length - 1))] * 100) / 100);
    avg.push(Math.round((v.reduce((t, x) => t + x, 0) / v.length) * 100) / 100);
  }
  return { monthly, avg, years: years.length };
}

async function frostDates(lat, lon, fetchFn, now) {
  const y = (now || new Date()).getUTCFullYear();
  const url = ARCHIVE + '?latitude=' + lat + '&longitude=' + lon + '&start_date=' + (y - 10) + '-01-01&end_date=' + (y - 1) + '-12-31&daily=temperature_2m_min,precipitation_sum&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=auto';
  const j = await getJson(fetchFn, url);
  if (!j.daily || !Array.isArray(j.daily.time)) throw new Error('The weather service did not return data for that place.');
  const frost = frostFromDaily(j.daily.time, j.daily.temperature_2m_min);
  const rain = Array.isArray(j.daily.precipitation_sum) ? rainFromDaily(j.daily.time, j.daily.precipitation_sum) : null;
  return Object.assign({}, frost, { rain });
}

module.exports = { geocode, frostDates, frostFromDaily, rainFromDaily };
