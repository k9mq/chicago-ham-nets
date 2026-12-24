// Fetches the CAND (Chicago Area Net Directory) Google Sheet as CSV and writes public/nets.json.
// The XLSX export is read too, because CSV drops the red row fill the sheet uses for "may be a dead net".
// Usage: node scripts/update-nets.mjs [repeater.csv gmrs.csv voip.csv sheet.xlsx]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const SHEET_ID = '1YdopCuQOizD7iSrC_PO3Tnn62rknWkQM_FJ0ASDg1V8';
const GIDS = { repeater: '0', gmrs: '175816510', voip: '1833350067' };
const urlFor = gid => `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${gid}`;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'nets.json');

function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); rows.push(row); row = []; f = '';
    } else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

// Minimal ZIP reader (XLSX is a ZIP of XML files): name -> text
function unzip(buf) {
  const files = {};
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('XLSX export is not a ZIP file');
  let p = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), local = buf.readUInt32LE(p + 42);
    const nameLen = buf.readUInt16LE(p + 28);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    files[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
}

// Row numbers (0-based, same as the CSV rows) of the first worksheet whose day/time/name cells are filled red.
// The first worksheet is the Repeater Nets tab.
export function redRows(xlsx) {
  const files = unzip(xlsx);
  const styles = files['xl/styles.xml'], sheet = files['xl/worksheets/sheet1.xml'];
  if (!styles || !sheet) throw new Error('XLSX export is missing the styles or the first worksheet');
  const redFills = /<fills[^>]*>([\s\S]*?)<\/fills>/.exec(styles)[1]
    .match(/<fill\b[^>]*?(?:\/>|>[\s\S]*?<\/fill>)/g).map(f => /<fgColor[^>]*rgb="FFFF0000"/.test(f));
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)[1].match(/<xf\b[^>]*>/g)
    .map(x => !!redFills[+(/fillId="(\d+)"/.exec(x)?.[1] ?? 0)]);
  const rows = new Set();
  for (const [, col, row, attrs] of sheet.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)\/?>/g))
    if ('ABC'.includes(col) && xfs[+(/\ss="(\d+)"/.exec(attrs)?.[1] ?? 0)]) rows.add(row - 1);
  return rows;
}

const DAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const ORD = { '1st': 1, first: 1, '2nd': 2, second: 2, '3rd': 3, third: 3, '4th': 4, fourth: 4, '5th': 5, fifth: 5 };

// "12:00AM" -> minutes after midnight, or null
function parseTime(s) {
  const m = /^(\d{1,2})(?::(\d\d))?\s*([AP])M$/i.exec((s || '').trim());
  if (!m) return null;
  let h = +m[1] % 12; if (m[3].toUpperCase() === 'P') h += 12;
  return h * 60 + +(m[2] || 0);
}

// Day column text -> { days:[0-6]|null, nth:[1-5]|null, months:[1-12]|null, date:[m,d]|null } or null if unparseable
function parseDays(raw) {
  const s = (raw || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s || s === '?') return null;
  const all = [0, 1, 2, 3, 4, 5, 6];
  let m;
  if ((m = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})(?:st|nd|rd|th)?$/.exec(s)))
    return { date: [MONTHS[m[1]], +m[2]] };
  if (s.startsWith('daily')) return { days: /except fridays/.test(s) ? all.filter(d => d !== 5) : all };
  if (s === 'weekdays') return { days: [1, 2, 3, 4, 5] };
  if (s === 'monday - saturday') return { days: [1, 2, 3, 4, 5, 6] };
  const dayTok = Object.keys(DAYS).find(k => new RegExp(`\\b${k}`).test(s));
  if (!dayTok) return null;
  const rule = { days: [DAYS[dayTok]] };
  const nth = [...s.matchAll(/\b(\d)(?:st|nd|rd|th)\b|\b(first|second|third|fourth|fifth)\b/g)].map(x => x[1] ? +x[1] : ORD[x[2]]);
  if (nth.length) rule.nth = nth;
  if ((m = /\((\w{3})\w* to (\w{3})\w*\)/.exec(s)) && MONTHS[m[1]] && MONTHS[m[2]]) {
    const a = MONTHS[m[1]], b = MONTHS[m[2]], ms = [];
    for (let x = a; ; x = x % 12 + 1) { ms.push(x); if (x === b) break; }
    rule.months = ms;
  }
  return rule;
}

const clean = s => (s || '').replace(/\s+/g, ' ').trim();

export function buildNets(rows, red = new Set()) {
  let updated = null;
  for (const r of rows) { const m = /Updated as of ([^,]+, \d{4})/i.exec(r.join(' ')); if (m) { updated = clean(m[1]); break; } }
  const nets = [];
  let cur = null;
  for (const [i, r] of rows.entries()) {
    if (i === 0) continue;
    const [day, time, name, sponsor, location, type, audio, freq, offset, pl, link, info, checked] = r;
    if (/CAND History/i.test(name || '')) break;
    if (/^Day$/i.test(clean(day))) continue;
    const f = clean(freq);
    const freqEntry = f ? { freq: f, offset: clean(offset), pl: clean(pl), link: clean(link), label: '' } : null;
    if (!clean(day) && !clean(time)) {
      // continuation row: extra frequency, or a named backup entry
      if (cur && freqEntry) { if (clean(name)) freqEntry.label = clean(name); cur.freqs.push(freqEntry); }
      continue;
    }
    cur = {
      id: nets.length, service: 'repeater',
      name: clean(name), sponsor: clean(sponsor), location: clean(location),
      type: clean(type), audio: clean(audio), info: clean(info), checked: clean(checked),
      schedule: clean(day), time: clean(time),
      rule: parseDays(day), start: parseTime(time),
      freqs: freqEntry ? [freqEntry] : [],
    };
    if (!cur.name) { cur = null; continue; }
    if (red.has(i)) cur.inactive = true;
    nets.push(cur);
  }
  return { updated, nets };
}

// GMRS tab: "Day/Time CST" is one column like "Sat @ 7:00PM" or "2nd & 4th Tue @ 7:00PM"
export function buildGmrsNets(rows, startId) {
  const nets = [];
  let prev = null;
  for (const r of rows.slice(1)) {
    const [dt, name, sponsor, location, type, callsign, freq, shift, pl] = r;
    if (/^Know of a net/i.test(clean(name))) break;
    const [dayPart, timePart] = clean(dt).split('@').map(clean);
    if (!dayPart || !timePart) continue;
    // a blank name means "same net, another time/location"
    const base = !clean(name) && prev ? prev : { name: clean(name), sponsor: clean(sponsor), type: clean(type), callsign: clean(callsign) };
    if (!base.name) continue;
    const net = {
      id: startId + nets.length, service: 'gmrs',
      name: base.name, sponsor: base.sponsor, location: clean(location),
      type: base.type, audio: '', info: '', checked: '',
      schedule: dayPart, time: timePart,
      rule: parseDays(dayPart), start: parseTime(timePart),
      freqs: clean(freq) ? [{
        freq: clean(freq), offset: clean(shift).replace(/\s*\+\s*/, '+').replace(/mhz/i, ' MHz'),
        pl: clean(pl), link: '', label: clean(callsign) || base.callsign,
      }] : [],
    };
    nets.push(net);
    if (clean(name)) prev = base;
  }
  return nets;
}

// VOIP tab: "Day/Time CST" like "Daily @ 6AM-8AM", "Thur @ 7:00PM", "Dec 24th @ 5pm"; no frequencies, only
// an "Internet Link" column listing AllStar / EchoLink / DMR / YSF etc. connection details.
export function buildVoipNets(rows, startId) {
  const nets = [];
  for (const r of rows.slice(1)) {
    const [dt, name, sponsor, type, link, info] = r;
    if (/^Know of a net/i.test(clean(name))) break;
    if (!clean(dt) || !clean(name)) continue;
    const [dayPart, timePart = ''] = clean(dt).split('@').map(clean);
    let start = null, duration = null;
    const range = /^(.+?)\s*-\s*(.+)$/.exec(timePart);
    if (range) {
      start = parseTime(range[1]);
      const end = parseTime(range[2]);
      if (start != null && end != null) duration = (end - start + 1440) % 1440 || null;
    } else start = parseTime(timePart);
    const net = {
      id: startId + nets.length, service: 'voip',
      name: clean(name), sponsor: clean(sponsor), location: '',
      type: clean(type), audio: '', info: clean(info), checked: '',
      schedule: dayPart, time: timePart,
      rule: parseDays(dayPart), start,
      freqs: [],
      connect: (link || '').split(/[\r\n]+/).map(l => clean(l).replace(/^"+|"+$/g, '')).filter(Boolean),
    };
    if (duration) net.duration = duration;
    nets.push(net);
  }
  return nets;
}

async function getCSV(gid, local) {
  const text = local ? readFileSync(local, 'utf8') : await (async () => {
    const res = await fetch(urlFor(gid), { redirect: 'follow' });
    if (!res.ok) throw new Error(`Sheet fetch failed (gid ${gid}): HTTP ${res.status}`);
    return res.text();
  })();
  if (text.trimStart().startsWith('<')) throw new Error('Got HTML instead of CSV (sheet no longer public?)');
  return parseCSV(text);
}

async function getXLSX(local) {
  if (local) return readFileSync(local);
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx`, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Sheet XLSX fetch failed: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function main() {
  const [localRepeater, localGmrs, localVoip, localXlsx] = process.argv.slice(2);
  const red = redRows(await getXLSX(localXlsx));
  const { updated, nets } = buildNets(await getCSV(GIDS.repeater, localRepeater), red);
  if (nets.length < 50) throw new Error(`Only ${nets.length} nets parsed; refusing to overwrite data`);
  const gmrs = buildGmrsNets(await getCSV(GIDS.gmrs, localGmrs), nets.length);
  if (gmrs.length < 3) throw new Error(`Only ${gmrs.length} GMRS nets parsed; refusing to overwrite data`);
  const voip = buildVoipNets(await getCSV(GIDS.voip, localVoip), nets.length + gmrs.length);
  if (voip.length < 10) throw new Error(`Only ${voip.length} VOIP nets parsed; refusing to overwrite data`);
  nets.push(...gmrs, ...voip);
  const scheduled = nets.filter(n => n.rule && n.start != null).length;
  const out = {
    source: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`,
    sheetUpdated: updated,
    fetchedOn: new Date().toISOString().slice(0, 10), // date only -> one commit per day keeps the repo "active"
    nets,
  };
  writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  console.log(`Wrote ${nets.length} nets (${gmrs.length} GMRS, ${voip.length} VOIP; ${scheduled} with a parseable schedule), sheet updated ${updated}`);
  for (const n of nets.filter(n => n.inactive)) console.log(`  possibly inactive (red): ${n.name} [${n.schedule} @ ${n.time}]`);
  for (const n of nets.filter(n => !(n.rule && n.start != null))) console.log(`  unscheduled: ${n.name} [${n.schedule} @ ${n.time}]`);
}
main().catch(e => { console.error(e); process.exit(1); });
