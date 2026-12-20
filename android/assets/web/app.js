{
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- report problems to the app's log ---------- */
const sent = {};
function report(msg) { if (sent[msg]) return; sent[msg] = 1; fetch('/api/log?msg=' + encodeURIComponent(msg)).catch(() => {}); }
window.addEventListener('error', e => report('Script error: ' + e.message + ' (line ' + e.lineno + ')'));

/* ---------- settings ---------- */
const DEF = {h24:false, metric:false, voice:true, city:null, view:'home', lyrics:false, panel:'art'};
let S = DEF;
try { S = Object.assign({}, DEF, JSON.parse(localStorage.getItem('dash.settings') || '{}')); } catch (e) {}
const save = () => { try { localStorage.setItem('dash.settings', JSON.stringify(S)); } catch (e) {} };

/* ---------- views ---------- */
let mapReady = false;
const VIEWS = ['home', 'music', 'maps'];
function show(v, dir) {
  if (v === 'settings') { openSheet(true); return; }
  const cur = S.view;
  document.querySelectorAll('.view').forEach(s => {
    const on = s.id === v;
    s.classList.toggle('on', on);
    s.classList.remove('from-left', 'from-right');
    if (on && dir && cur !== v) { void s.offsetWidth; s.classList.add(dir > 0 ? 'from-right' : 'from-left'); }
  });
  const hv = v === 'day' ? 'home' : v; // the Today screen lives under Home
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('on', b.dataset.view === hv));
  document.querySelectorAll('#dots i').forEach(d => d.classList.toggle('on', d.dataset.v === hv));
  if (v === 'day') paintCal(0);
  if (v === 'home') setTimeout(fitClock, 0);
  S.view = v; save();
  if (v === 'maps') { initMap(); setTimeout(() => map && map.invalidateSize(), 60); }
}
document.querySelectorAll('.nav[data-view]').forEach(b => b.onclick = () => show(b.dataset.view, VIEWS.indexOf(b.dataset.view) - VIEWS.indexOf(S.view)));
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => show(b.dataset.go, 1));
document.querySelectorAll('#dots i').forEach(d => d.onclick = () => show(d.dataset.v, VIEWS.indexOf(d.dataset.v) - VIEWS.indexOf(S.view)));
$('navTile').onclick = () => { show('maps', 1); if (!route) setTimeout(() => $('placeQ').focus(), 100); };
$('clockTile').onclick = () => show('day', 1);
$('npTile').onclick = e => { if (!e.target.closest('button')) show('music', 1); };
$('setBtn').onclick = () => openSheet(!$('settings').classList.contains('open'));

/* swipe left/right between screens (settings open from the Settings button) */
let tch = null;
document.addEventListener('touchstart', e => {
  const t = e.touches[0], tg = e.target;
  if (e.touches.length > 1 || $('settings').classList.contains('open') && !tg.closest('#grab')) { tch = null; return; }
  tch = {x: t.clientX, y: t.clientY, top: !!tg.closest('#grab'),
    // the map pans with a finger, so on Maps only swipes that start at the edge change screens
    cal: !!tg.closest('#calTile'),
    side: !tg.closest('input[type=range], #lyrics, #songs, #wxHours, .leaflet-container') || t.clientX - 88 < 36 || innerWidth - t.clientX < 36};
}, {passive: true});
document.addEventListener('touchmove', e => {
  if (!tch || !tch.top) return;
  const dy = e.touches[0].clientY - tch.y, sh = $('settings');
  if (!sh.classList.contains('open') && dy > 0) { sh.classList.add('drag'); sh.style.transform = `translateY(calc(-100% + ${Math.min(dy, innerHeight)}px))`; }
  else if (sh.classList.contains('open') && dy < 0) { sh.classList.add('drag'); sh.style.transform = `translateY(${dy}px)`; }
}, {passive: true});
document.addEventListener('touchend', e => {
  if (!tch) return;
  const t = e.changedTouches[0], dx = t.clientX - tch.x, dy = t.clientY - tch.y, sh = $('settings');
  if (sh.classList.contains('drag')) { sh.classList.remove('drag'); sh.style.transform = ''; openSheet(sh.classList.contains('open') ? dy > -70 : dy > 70); tch = null; return; }
  if (S.view === 'day') {
    if (tch.cal && Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx)) paintCal(dy < 0 ? 1 : -1); // swipe up = next month
    else if (dx > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) show('home', -1);
    tch = null; return;
  }
  if (tch.side && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) {
    const i = VIEWS.indexOf(S.view) + (dx < 0 ? 1 : -1);
    if (i >= 0 && i < VIEWS.length) show(VIEWS[i], dx < 0 ? 1 : -1);
  }
  tch = null;
}, {passive: true});
function openSheet(open) {
  $('settings').classList.toggle('open', open); $('sheetBg').classList.toggle('open', open);
  $('setBtn').classList.toggle('on', open);
}
$('sheetBg').onclick = () => openSheet(false);
$('grab').onclick = () => openSheet(false);

window.goHome = () => { if ($('settings').classList.contains('open')) openSheet(false); else show('home', -1); };

/* ---------- Today screen: calendar ---------- */
let calM = null, calSel = null, wxData = null; // calM = first day of the month shown
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function paintCal(step) {
  const now = new Date();
  if (!calM || step === 0 && !calSel) calM = new Date(now.getFullYear(), now.getMonth(), 1);
  if (step) calM = new Date(calM.getFullYear(), calM.getMonth() + step, 1);
  $('calTitle').textContent = calM.toLocaleDateString(undefined, {month: 'long', year: 'numeric'});
  const wk = []; for (let i = 0; i < 7; i++) wk.push(new Date(2023, 0, 1 + i).toLocaleDateString(undefined, {weekday: 'short'}));
  $('calWeek').innerHTML = wk.map(w => `<span>${esc(w)}</span>`).join('');
  const start = new Date(calM); start.setDate(1 - calM.getDay());
  const fc = {};
  if (wxData) wxData.daily.time.forEach((t, i) => fc[t] = wxData.daily.weather_code[i]);
  let h = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), k = ymd(d);
    const cls = [d.getMonth() !== calM.getMonth() ? 'out' : '', d.getDay() % 6 === 0 ? 'wk' : '', k === ymd(now) ? 'today' : '', k === calSel ? 'sel' : ''].join(' ');
    h += `<div class="${cls}" data-d="${k}">${d.getDate()}${fc[k] != null ? wxIcon(fc[k], true) : ''}</div>`;
  }
  const g = $('calGrid'); g.innerHTML = h;
  g.classList.remove('next', 'prev'); if (step) { void g.offsetWidth; g.classList.add(step > 0 ? 'next' : 'prev'); }
  g.querySelectorAll('[data-d]').forEach(c => c.onclick = () => { calSel = c.dataset.d; paintCal(0); paintWx(); });
  paintCalInfo();
}
function paintCalInfo() {
  const now = new Date(), k = calSel || ymd(now), d = new Date(k + 'T12:00');
  const days = Math.round((d - new Date(ymd(now) + 'T12:00')) / 864e5);
  const rel = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : days > 0 ? `In ${days} days` : `${-days} days ago`;
  $('calInfo').textContent = d.toLocaleDateString(undefined, {weekday: 'long', month: 'long', day: 'numeric'}) + ' · ' + rel;
}
$('calPrev').onclick = () => paintCal(-1);
$('calNext').onclick = () => paintCal(1);
$('calToday').onclick = () => { calSel = null; calM = null; paintCal(0); paintWx(); };

/* ---------- Today screen: weather report ---------- */
function paintWx() {
  const j = wxData; if (!j) return;
  const T = v => Math.round(v) + '°', ws = S.metric ? ' km/h' : ' mph';
  const di = Math.max(0, j.daily.time.indexOf(calSel || j.daily.time[0]));
  const isToday = di === 0, c = j.current, dl = j.daily;
  const hm = t => new Date(t).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
  if (isToday) {
    $('wxBigIcon').innerHTML = wxIcon(c.weather_code, c.is_day !== 0);
    $('wxBigTemp').textContent = T(c.temperature_2m);
    $('wxBigDesc').textContent = `${WX[c.weather_code] || ''} · Feels like ${T(c.apparent_temperature)}`;
  } else {
    $('wxBigIcon').innerHTML = wxIcon(dl.weather_code[di], true);
    $('wxBigTemp').textContent = T(dl.temperature_2m_max[di]);
    $('wxBigDesc').textContent = `${WX[dl.weather_code[di]] || ''} · ${new Date(dl.time[di] + 'T12:00').toLocaleDateString(undefined, {weekday: 'long'})}`;
  }
  $('wxHiLo').innerHTML = `H ${T(dl.temperature_2m_max[di])}<br>L ${T(dl.temperature_2m_min[di])}<small>${esc(S.city ? S.city.name : '')}</small>`;
  const stat = (k, v) => `<div><small>${k}</small>${v}</div>`;
  $('wxStats').innerHTML = (isToday ? stat('Humidity', c.relative_humidity_2m + '%') + stat('Wind', Math.round(c.wind_speed_10m) + ws) : stat('Wind', Math.round(dl.wind_speed_10m_max[di]) + ws) + stat('Rain', dl.precipitation_sum[di] + (S.metric ? ' mm' : ' in')))
    + stat('Rain chance', (dl.precipitation_probability_max[di] || 0) + '%') + stat('UV index', Math.round(dl.uv_index_max[di] || 0))
    + stat('Sunrise', hm(dl.sunrise[di])) + stat('Sunset', hm(dl.sunset[di]));
  // hourly: from now (today) or from 6 AM (another day), 12 hours
  const h = j.hourly, nowH = Date.now() - 36e5;
  let from = isToday ? h.time.findIndex(t => new Date(t).getTime() >= nowH) : h.time.indexOf(dl.time[di] + 'T06:00');
  if (from < 0) from = 0;
  let hh = '';
  for (let i = from; i < Math.min(from + 12, h.time.length); i++) {
    const t = new Date(h.time[i]), lab = isToday && i === from ? 'Now' : t.toLocaleTimeString(undefined, {hour: 'numeric'});
    const p = h.precipitation_probability[i];
    hh += `<div><small>${esc(lab)}</small>${wxIcon(h.weather_code[i], h.is_day[i] !== 0)}${T(h.temperature_2m[i])}<i>${p >= 20 ? p + '%' : ''}</i></div>`;
  }
  $('wxHours').innerHTML = hh || '<div style="flex:1;color:var(--mute)">No hourly data</div>';
  $('wxHours').scrollLeft = 0;
  const lo = Math.min(...dl.temperature_2m_min), hi = Math.max(...dl.temperature_2m_max), sp = Math.max(1, hi - lo);
  $('wxWeek').innerHTML = dl.time.map((t, i) => {
    const name = i === 0 ? 'Today' : new Date(t + 'T12:00').toLocaleDateString(undefined, {weekday: 'short'});
    const p = dl.precipitation_probability_max[i];
    return `<div class="${i === di ? 'sel' : ''}" data-d="${t}"><span>${esc(name)}</span>${wxIcon(dl.weather_code[i], true)}<span class="lo">${T(dl.temperature_2m_min[i])}</span><span class="bar"><b style="left:${(dl.temperature_2m_min[i] - lo) / sp * 100}%;right:${(hi - dl.temperature_2m_max[i]) / sp * 100}%"></b></span><span>${T(dl.temperature_2m_max[i])}</span></div>`;
  }).join('');
  $('wxWeek').querySelectorAll('[data-d]').forEach(r => r.onclick = () => { calSel = r.dataset.d === dl.time[0] ? null : r.dataset.d; calM = new Date(r.dataset.d + 'T12:00'); calM.setDate(1); paintCal(0); paintWx(); });
}

/* ---------- clock: retro flip cards ---------- */
function Flip(el) {
  el.insertAdjacentHTML('afterbegin', '<div class="half top"><span></span></div><div class="half bot"><span></span></div><div class="flap ftop"><span></span></div><div class="flap fbot"><span></span></div>');
  const q = c => el.querySelector(c + ' span');
  this.el = el; this.top = q('.top'); this.bot = q('.bot'); this.ftop = q('.ftop'); this.fbot = q('.fbot'); this.v = null;
  el.querySelector('.fbot').addEventListener('animationend', () => { this.bot.textContent = this.v; el.classList.remove('go'); });
}
Flip.prototype.set = function (v, delay) {
  if (v === this.v) return;
  if (delay && this.v !== null) { this.v2 = v; clearTimeout(this.dt); this.dt = setTimeout(() => this.set(this.v2), delay); return; }
  const old = this.v; this.v = v;
  if (old === null || document.hidden) { this.top.textContent = this.bot.textContent = this.ftop.textContent = this.fbot.textContent = v; return; }
  this.top.textContent = v; this.bot.textContent = old;   // behind: new top, old bottom
  this.ftop.textContent = old; this.fbot.textContent = v; // the falling flap: old top front, new bottom back
  this.el.classList.remove('go'); void this.el.offsetWidth; this.el.classList.add('go');
};
const FL = ['fH1', 'fH2', 'fM1', 'fM2'].map(id => new Flip($(id)));
function fitClock() { // make the flip cards fill the clock tile
  const t = $('clockTile'); if (!t.clientWidth) return;
  const cw = (t.clientWidth - 40 - 3 * 10 - 22) / 4;
  const ch = Math.max(120, Math.min(300, t.clientHeight - 40 - $('dateLine').offsetHeight - $('weather').offsetHeight - 30));
  t.style.setProperty('--ch', ch + 'px');
  t.style.setProperty('--fs', Math.round(Math.min(ch * 0.98, cw * 1.55)) + 'px');
}
addEventListener('resize', fitClock);
if (document.fonts) document.fonts.ready.then(fitClock);
/* ---------- clock ---------- */
function tick() {
  const d = new Date();
  let h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0'), ap = '';
  if (!S.h24) { ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12; }
  const digits = String(h).padStart(2, '0') + m;
  // the right-most card flips first and each one to its left follows a beat later, like a real flip clock
  for (let k = 3; k >= 0; k--) FL[k].set(digits[k], (3 - k) * 140);
  $('ampm').textContent = ap;
  $('railTime').textContent = `${h}:${m}`;
  $('dWeekday').textContent = d.toLocaleDateString(undefined, {weekday: 'long'});
  $('dDate').textContent = d.toLocaleDateString(undefined, {month: 'long', day: 'numeric'});
  const doy = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 0)) / 864e5);
  $('dYear').textContent = `Day ${doy} of ${d.getFullYear()}`;
  if (factsReady && factKey !== ymd(d)) loadFact();
}
tick(); setInterval(tick, 1000);

/* ---------- weather (Open-Meteo, no key) ---------- */
const WX = {0:'Clear',1:'Mostly clear',2:'Partly cloudy',3:'Cloudy',45:'Fog',48:'Fog',51:'Light drizzle',53:'Drizzle',55:'Heavy drizzle',61:'Light rain',63:'Rain',65:'Heavy rain',66:'Freezing rain',67:'Freezing rain',71:'Light snow',73:'Snow',75:'Heavy snow',77:'Snow grains',80:'Showers',81:'Showers',82:'Heavy showers',85:'Snow showers',86:'Snow showers',95:'Thunderstorm',96:'Thunderstorm',99:'Thunderstorm'};
function wxIcon(code, day) {
  const sun = '<circle cx="12" cy="12" r="4.5" fill="#ffc93c" stroke="none"/><g stroke="#ffc93c">' + [0,45,90,135,180,225,270,315].map(a => `<path transform="rotate(${a} 12 12)" d="M12 2.5v2.5"/>`).join('') + '</g>';
  const moon = '<path d="M15.5 3.5a8 8 0 1 0 5 13.5A7 7 0 0 1 15.5 3.5z" fill="#e9e3c9" stroke="none"/>';
  const cloud = (c, dx = 0, dy = 0) => `<path transform="translate(${dx} ${dy})" d="M7 19h10.5a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.3A3.4 3.4 0 0 0 7 19z" fill="${c}" stroke="none"/>`;
  const drops = c => `<g stroke="${c}" stroke-width="2">` + [7, 11.5, 16].map(x => `<path d="M${x} 20.5l-1 2.5"/>`).join('') + '</g>';
  const flakes = '<g fill="#fff" stroke="none">' + [7, 11.5, 16].map(x => `<circle cx="${x}" cy="21.5" r="1.3"/>`).join('') + '</g>';
  let g;
  if (code <= 1) g = day ? sun : moon;
  else if (code === 2) g = `<g transform="translate(-3 -4) scale(.85)">${day ? sun : moon}</g>` + cloud('#cfd8df', 1, 1);
  else if (code === 3) g = cloud('#8e9ba5', -2, -3) + cloud('#cfd8df', 1, 0);
  else if (code === 45 || code === 48) g = cloud('#8e9ba5', 0, -3) + '<g stroke="#cfd8df"><path d="M4 19h16M6 22h12"/></g>';
  else if (code >= 95) g = cloud('#6f7d88', 0, -3) + '<path d="M13 15l-3 5h3l-2 4" stroke="#ffc93c" stroke-width="2" fill="none"/>';
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) g = cloud('#cfd8df', 0, -4) + flakes;
  else g = cloud('#9fb0bd', 0, -4) + drops('#4cc2ff');
  return `<svg class="wx" viewBox="0 0 24 24" fill="none" stroke-linecap="round">${g}</svg>`;
}
async function loadWeather() {
  $('wxNow').classList.toggle('nocity', !S.city);
  if (!S.city) return;
  const u = S.metric ? '' : '&temperature_unit=fahrenheit&wind_speed_unit=mph';
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${S.city.lat}&longitude=${S.city.lon}&current=temperature_2m,weather_code,is_day,apparent_temperature,relative_humidity_2m,wind_speed_10m&hourly=temperature_2m,weather_code,precipitation_probability,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,precipitation_sum,uv_index_max,wind_speed_10m_max&timezone=auto&forecast_days=7${u}${S.metric ? '' : '&precipitation_unit=inch'}`);
    const j = await r.json();
    wxData = j; try { localStorage.setItem('dash.wxData', JSON.stringify(j)); } catch (e) {}
    paintWx(); if (S.view === 'day') paintCal(0);
    paintHome();
  } catch (e) {
    try { wxData = wxData || JSON.parse(localStorage.getItem('dash.wxData')); paintWx(); paintHome(); } catch (e2) {}
  }
}
function paintHome() {
  const j = wxData; if (!j || !j.current) return;
  const k = j.daily.time.indexOf(ymd(new Date())), di = k < 0 ? 0 : k;
  $('wxTemp').textContent = Math.round(j.current.temperature_2m) + '°';
  $('wxIcon').innerHTML = wxIcon(j.current.weather_code, j.current.is_day !== 0);
  $('wxDesc').textContent = WX[j.current.weather_code] || '';
  const hm = t => new Date(t).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
  const rise = j.daily.sunrise[di], set = j.daily.sunset[di];
  if (!rise || !set) return;
  const len = (new Date(set) - new Date(rise)) / 6e4;
  const sunUp = '<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-width="2"><path d="M3 18h18" stroke="#8e9ba5"/><path d="M7 18a5 5 0 0 1 10 0" stroke="#ffc93c"/><path d="M12 9V4m0 0l-2.5 2.5M12 4l2.5 2.5" stroke="#ffc93c"/></svg>';
  const sunDn = '<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-width="2"><path d="M3 18h18" stroke="#8e9ba5"/><path d="M7 18a5 5 0 0 1 10 0" stroke="#ff8a4c"/><path d="M12 4v5m0 0l-2.5-2.5M12 9l2.5-2.5" stroke="#ff8a4c"/></svg>';
  setTimeout(fitClock, 0);
  $('wxSun').innerHTML = `<div title="Sunrise">${sunUp}${hm(rise)}</div><div title="Sunset">${sunDn}${hm(set)}</div>`;
}
try { wxData = JSON.parse(localStorage.getItem('dash.wxData')); paintHome(); } catch (e) {}
loadWeather(); setInterval(loadWeather, 20 * 60 * 1000);

/* ---------- rotating card: on this day, trivia and fun facts (changes every 2 minutes, tap for the next) ---------- */
var factKey = '', factsReady = false; // var: tick() runs before this line
const FACTS = [
  'Octopuses have three hearts and blue blood.', 'Bananas are berries, but strawberries are not.',
  'A day on Venus is longer than its year: it spins once every 243 Earth days but circles the Sun in 225.',
  'Sharks are older than trees. They were around more than 50 million years before the first forests.',
  'The Eiffel Tower grows about 15 cm (6 in) taller in summer as the iron expands in the heat.',
  'Wombats make cube-shaped poop.', 'Sound travels about four times faster through water than through air.',
  'The first song beamed from Mars was "Reach for the Stars" by will.i.am, in 2012.',
  'A group of flamingos is called a flamboyance.', 'The shortest war on record, between Britain and Zanzibar in 1896, lasted about 38 minutes.',
  'Sunlight takes about 8 minutes and 20 seconds to reach Earth.', 'The first car radios went on sale in 1930, made by the company that became Motorola.',
  'The world\'s first traffic light went up in London in 1868. It ran on gas.', 'The first iPod (2001) promised "1,000 songs in your pocket."',
  'Columbia Records introduced the vinyl LP in 1948.', 'There are more possible games of chess than atoms in the observable universe.',
  'Saturn is less dense than water. In a big enough bathtub, it would float.', 'A bolt of lightning is about five times hotter than the surface of the Sun.',
  'Koalas can sleep up to 22 hours a day.', 'The Great Wall of China can\'t be seen from the Moon with the naked eye.',
  'Butterflies taste with their feet.', 'The dot over a lowercase i or j is called a tittle.', 'Mount Everest grows a few millimeters taller every year.',
  '"Rhythms" is the longest common English word without the vowels a, e, i, o or u.', 'An average puffy cumulus cloud weighs around 500 tonnes.',
  'Google\'s original name was BackRub.', 'The first thing ever sold on eBay was a broken laser pointer.', 'Antarctica is the largest desert on Earth.',
  'Cats can\'t taste sweetness.', 'Pluto hasn\'t finished a single orbit since it was discovered in 1930. One lap takes 248 years.',
  'That new-car smell comes from chemicals given off by the plastics, glues and fabrics inside.', 'Honey never really spoils. Pots thousands of years old have been found still edible.'
];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [a[i], a[k]] = [a[k], a[i]]; } return a; };
const deHtml = s => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
let fPool = {otd: [], trivia: [], fact: shuffle(FACTS.slice())}, fTurn = 0, fCur = null, fTimer = null;
function offlineFact(d) {
  const y = d.getFullYear(), day = new Date(y, d.getMonth(), d.getDate());
  const south = S.city && S.city.lat < 0;
  const marks = [[2, 20, south ? 'the autumn equinox' : 'the spring equinox', 'day and night are almost exactly the same length'],
    [5, 21, south ? 'the winter solstice' : 'the summer solstice', south ? 'the shortest day of the year' : 'the longest day of the year'],
    [8, 22, south ? 'the spring equinox' : 'the autumn equinox', 'day and night are almost exactly the same length'],
    [11, 21, south ? 'the summer solstice' : 'the winter solstice', south ? 'the longest day of the year' : 'the shortest day of the year']];
  for (const [mo, dd, name, what] of marks) {
    const n = Math.round((new Date(y, mo, dd) - day) / 864e5);
    if (n === 0) return `Today is ${name}: ${what}.`;
    if (n === 1) return `Tomorrow is ${name}: ${what}.`;
    if (n > 1 && n <= 5) return `${n} days until ${name}: ${what}.`;
  }
  return '';
}
function showFact(it) {
  fCur = it;
  const card = $('fact'); card.classList.add('fade');
  setTimeout(() => {
    $('factHead').textContent = it.head; $('factText').textContent = it.text;
    const o = $('factOpts'); o.classList.remove('shown');
    o.innerHTML = it.opts ? it.opts.map(x => `<span class="${x === it.answer ? 'ans' : ''}">${esc(x)}</span>`).join('') : '';
    card.classList.remove('fade');
  }, it.first ? 0 : 400);
}
function revealTrivia() {
  if (!fCur || !fCur.opts || fCur.shown) return false;
  fCur.shown = true; $('factHead').textContent = 'Trivia · answer';
  const o = $('factOpts'); o.classList.add('shown'); o.querySelectorAll('.ans').forEach(x => x.classList.add('right'));
  return true;
}
function nextFact(first) {
  const order = ['otd', 'trivia', 'fact', 'otd', 'fact', 'trivia'];
  for (let n = 0; n < order.length; n++) {
    const kind = order[fTurn++ % order.length], list = fPool[kind];
    if (kind === 'fact' && !list.length) fPool.fact = shuffle(FACTS.slice());
    if (kind === 'trivia' && list.length < 3) loadTrivia();
    const it = fPool[kind].shift();
    if (it) { showFact(typeof it === 'string' ? {head: 'Did you know?', text: it, first} : Object.assign({first}, it)); return; }
  }
}
function factLoop() {
  clearTimeout(fTimer);
  fTimer = setTimeout(() => { if (revealTrivia()) fTimer = setTimeout(() => { nextFact(); factLoop(); }, 20000); else { nextFact(); factLoop(); } }, 120000);
}
$('fact').onclick = e => { e.stopPropagation(); if (!revealTrivia()) nextFact(); factLoop(); };
async function loadTrivia() {
  if (loadTrivia.busy) return; loadTrivia.busy = true;
  try {
    const r = await (await fetch('https://opentdb.com/api.php?amount=30&type=multiple')).json();
    (r.results || []).filter(q => q.difficulty !== 'hard' && q.question.length < 150).forEach(q => {
      const answer = deHtml(q.correct_answer);
      fPool.trivia.push({head: 'Trivia · ' + deHtml(q.category).replace(/^(Entertainment|Science): /, ''), text: deHtml(q.question), answer,
        opts: shuffle([answer].concat(q.incorrect_answers.map(deHtml)))});
    });
  } catch (e) {}
  setTimeout(() => { loadTrivia.busy = false; }, 60000); // don't hammer it if it's down
}
async function loadFact() { // once a day: today's "on this day" list
  const d = new Date(), key = ymd(d); factKey = key;
  const sol = offlineFact(d);
  fPool.otd = sol ? [{head: 'Today', text: sol}] : [];
  let list = null; try { const c = JSON.parse(localStorage.getItem('dash.otd')); if (c && c.key === key) list = c.list; } catch (e) {}
  if (!list) {
    try {
      const mm = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
      const j = await (await fetch(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/all/${mm}/${dd}`)).json();
      const ok = e => e.text && e.year && e.text.length >= 30 && e.text.length <= 170;
      list = (j.selected || []).concat(j.events || []).filter(ok).slice(0, 25).map(e => ({head: `On this day in ${e.year}`, text: e.text}))
        .concat((j.births || []).filter(e => e.text && e.year && e.pages && e.pages.length).slice(0, 12).map(e => ({head: `Born on this day in ${e.year}`, text: e.text})));
      localStorage.setItem('dash.otd', JSON.stringify({key, list}));
    } catch (e) { list = []; setTimeout(() => { if (factKey === key) factKey = ''; }, 10 * 60 * 1000); }
  }
  fPool.otd = fPool.otd.concat(shuffle(list.slice()));
  if (!fCur) { nextFact(true); factLoop(); }
}
loadTrivia();
factsReady = true; loadFact();

$('citySave').onclick = async () => {
  const q = $('cityQ').value.trim(); if (!q) return;
  $('cityMsg').textContent = 'Looking up…';
  try {
    const name = q.split(',')[0].trim();
    const j = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10`)).json();
    const rest = q.split(',').slice(1).join(' ').trim().toLowerCase();
    const hit = (j.results || []).find(r => !rest || [r.admin1, r.country, r.country_code].some(x => x && x.toLowerCase().includes(rest))) || (j.results || [])[0];
    if (!hit) { $('cityMsg').textContent = 'City not found. Try just the city name.'; return; }
    S.city = {name: hit.name, lat: hit.latitude, lon: hit.longitude}; save();
    $('cityMsg').textContent = `Saved: ${hit.name}${hit.admin1 ? ', ' + hit.admin1 : ''}, ${hit.country}`;
    loadWeather();
  } catch (e) { $('cityMsg').textContent = 'No internet connection.'; }
};
if (S.city) $('cityQ').value = S.city.name;

/* ---------- options ---------- */
[['opt24','h24'],['optMetric','metric'],['optVoice','voice']].forEach(([id, k]) => {
  $(id).checked = S[k];
  $(id).onchange = () => { S[k] = $(id).checked; save(); tick(); if (k === 'metric') { loadWeather(); updSpeedUnit(); } };
});

/* ---------- phone: music over AirPlay, location from the Shortcut ---------- */
let lastLoc = null, lastLocAge = -1, artVer = -1, st = {};
const PLAY = '<path d="M7 4l13 8-13 8z"/>', PAUSE = '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>';
const fmt = t => isFinite(t) && t > 0 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : '0:00';
let toastT = null;
function toast(msg) {
  let t = $('toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3500);
}
const CTRL_MSG = {
  nophone: 'Start music on your iPhone first, then the buttons can control it.',
  finding: 'Still linking the buttons to your iPhone. Try again in a few seconds.',
  refused: 'Your iPhone turned that down. Pick Dash in AirPlay again to relink.',
  noanswer: 'Your iPhone didn\u2019t answer. Relinking the buttons, so try again in a moment.'
};
document.querySelectorAll('[data-cmd]').forEach(b => b.onclick = async () => {
  const cmd = b.dataset.cmd;
  b.classList.add('busy');
  const flip = cmd === 'playpause' && st.canControl;
  if (flip) { st.playing = !st.playing; paintIcons(); holdIcon = Date.now(); }
  let r = 'noanswer';
  try { r = (await (await fetch('/api/control?cmd=' + cmd)).text()).trim(); } catch (e) {}
  b.classList.remove('busy');
  if (r !== 'OK') {
    if (flip) { st.playing = !st.playing; paintIcons(); holdIcon = 0; }
    b.classList.add('fail'); setTimeout(() => b.classList.remove('fail'), 600);
    toast(CTRL_MSG[r] || CTRL_MSG.noanswer);
  }
});
let holdIcon = 0; // keep the tapped play/pause icon for a moment while the phone catches up
function paintIcons() { document.querySelectorAll('.ip').forEach(i => i.innerHTML = st.playing ? PAUSE : PLAY); }
const ago = ms => ms < 0 ? 'never' : ms < 5000 ? 'just now' : ms < 60000 ? Math.round(ms / 1000) + ' s ago' : Math.round(ms / 60000) + ' min ago';
let bootSynced = false;
$('optBoot').onchange = () => fetch('/api/pref?boot=' + ($('optBoot').checked ? 1 : 0)).catch(() => {});
function paintProg() {
  const pos = Math.min(st.dur || 0, st.pos + (st.playing ? (Date.now() - stAt) / 1000 : 0));
  const p = st.dur > 0 ? Math.min(1, pos / st.dur) : 0;
  $('mProg').style.width = $('homeProg').style.width = (p * 100) + '%';
  $('tCur').textContent = fmt(pos);
}
setInterval(paintProg, 500);
function autoCity() { // no city set: use where the phone is
  if (st.lat && st.locAge >= 0 && (!S.city || S.city.auto)) {
    const far = !S.city || Math.abs(S.city.lat - st.lat) + Math.abs(S.city.lon - st.lon) > 0.25;
    if (far) { S.city = {name: 'Near you', lat: +st.lat.toFixed(3), lon: +st.lon.toFixed(3), auto: true}; save(); loadWeather(); }
  }
}
async function poll() {
  const keep = Date.now() - holdIcon < 2500 ? st.playing : null;
  try { st = await (await fetch('/api/state')).json(); stAt = Date.now(); } catch (e) { return; }
  if (keep !== null && st.playing !== keep) st.playing = keep;
  autoCity();
  if (typeof loadLyrics === 'function' && st.title && (st.artist || '') + '|' + st.title !== lyr.key) { loadLyrics(); }
  else if (!st.title && lyr.key) { lyr = {key: ''}; paintLyrics(); }
  if (typeof paintList === 'function') paintList();
  if (!bootSynced) { bootSynced = true; $('optBoot').checked = st.bootStart; }
  const has = st.connected && (st.title || st.artist);

  $('music').classList.toggle('live', !!st.connected);
  $('music').classList.toggle('playing', !!has);
  const light = (id, cls, title) => { $(id).className = 'light ' + cls; $(id).title = title; };
  light('lPhone', st.connected ? 'blue' : st.airState < 0 ? 'bad' : '', st.connected ? 'iPhone connected' : 'iPhone not connected');
  light('lWifi', st.hotspot ? 'ok' : st.ip ? 'warn' : 'bad', st.hotspot ? 'On the iPhone hotspot' : st.ip ? 'On another Wi-Fi' : 'No Wi-Fi');
  light('lLoc', st.locSrc === 'phone' && st.locAge < 30000 ? 'ok' : st.locAge >= 0 ? 'warn' : '', 'Car location');
  $('k1').classList.toggle('ok', !!st.hotspot);
  $('k1s').textContent = st.hotspot ? `Connected to ${st.ssid || 'the hotspot'}` : st.ip ? `On "${st.ssid || 'another network'}". Switch to your iPhone's hotspot` : 'Not on Wi-Fi';
  $('k3').classList.toggle('ok', !!st.connected);
  $('log').innerHTML = (st.events || []).map(e => `<li>${esc(e)}</li>`).join('') || '<li>Nothing yet</li>';
  $('homeTitle').textContent = $('mTitle').textContent = has ? (st.title || 'Unknown song') : (st.connected ? 'Connected' : 'Nothing playing');
  $('homeArtist').textContent = has ? (st.artist || '') : (st.connected ? 'Waiting for music…' : 'AirPlay from your iPhone to start');
  $('mArtist').textContent = has ? (st.artist || '') : '\u00a0';
  $('mAlbum').textContent = has && st.album ? st.album : '\u00a0';
  const src = st.connected ? 'Playing from ' + (st.device || 'iPhone') : 'Not connected';
  $('mSrc').textContent = src; $('homeSrc').textContent = st.connected ? src : 'Now playing';
  const p = st.dur > 0 ? Math.min(1, st.pos / st.dur) : 0;
  paintProg();
  $('tDur').textContent = fmt(st.dur);
  paintIcons();
  if (st.artVer !== artVer) {
    artVer = st.artVer;
    const bg = st.artVer ? `url(/api/art?v=${st.artVer})` : '';
    $('art').style.backgroundImage = bg; $('homeArt').style.backgroundImage = bg;
    $('art').classList.toggle('has', !!st.artVer);
  }
  document.querySelectorAll('.airName').forEach(e => e.textContent = st.airName);
  $('sIp').textContent = st.ip || 'Not on Wi-Fi';
  $('sUrl').textContent = `http://${st.hotspot ? st.ip : '172.20.10.2'}:8080/loc?lat=`;
  $('sMusic').textContent = st.connected ? `Connected (${st.device || 'iPhone'})` + (st.canControl ? '' : ', controls not found yet') : 'Not connected';
  $('sLoc').textContent = st.locAge < 0 ? 'Waiting for the phone' : `${st.locSrc === 'phone' ? 'From phone' : 'Tablet estimate'} · ${ago(st.locAge)}`;
  if (st.locAge >= 0 && (lastLocAge < 0 || st.locAge < lastLocAge)) { lastLoc = st; onPos(st); }
  lastLocAge = st.locAge;
}
setInterval(poll, 1000); poll();

/* ---------- maps ---------- */
let map = null, meMarker = null, accCircle = null, follow = true, pos = null, route = null, routeLine = null, destMarker = null;
let nextIdx = 1, spoken = {}, offCount = 0, lastReroute = 0, dest = null;
const R = 6371000, rad = x => x * Math.PI / 180;
const dist = (a, b) => { const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]); const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
function segDist(p, a, b) { // metres from p to segment ab (flat approx)
  const k = Math.cos(rad(p[0])), ax = (a[1] - p[1]) * k, ay = a[0] - p[0], bx = (b[1] - p[1]) * k, by = b[0] - p[0];
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  let t = L ? -(ax * dx + ay * dy) / L : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + t * dx, ay + t * dy) * 111320;
}
const fmtDist = m => S.metric ? (m >= 1000 ? (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km' : Math.round(m / 10) * 10 + ' m')
  : (m >= 160 ? (m / 1609.34).toFixed(m < 16093 ? 1 : 0) + ' mi' : Math.round(m * 3.281 / 10) * 10 + ' ft');
const updSpeedUnit = () => $('spdU').textContent = S.metric ? 'km/h' : 'mph';
updSpeedUnit();

function initMap() {
  if (mapReady || !window.L) { if (!window.L) $('gpsNote').hidden = false, $('gpsNote').textContent = 'Maps need an internet connection the first time.'; return; }
  mapReady = true;
  const start = S.city ? [S.city.lat, S.city.lon] : [39.5, -98.35];
  map = L.map('map', {zoomControl: false, attributionControl: true}).setView(start, S.city ? 12 : 4);
  let loaded = 0, failed = 0, backup = false;
  const tiles = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 19, subdomains: 'abcd',
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/attributions">CARTO</a>'
  }).addTo(map);
  tiles.on('tileload', () => { if (!loaded++) report(backup ? 'Map loaded (backup map)' : 'Map loaded'); });
  tiles.on('tileerror', () => {
    failed++;
    if (failed === 1) report('Map pictures failed to load. Is the tablet online?');
    if (!backup && failed >= 6 && !loaded) { // switch to the standard OpenStreetMap pictures
      backup = true; failed = 0;
      tiles.setUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
      report('Switched to the backup map');
    }
  });
  map.on('dragstart', () => follow = false);
  if (lastLoc) onPos(lastLoc);
}
function gpsMsg(t) { $('gpsNote').hidden = !t; $('gpsNote').textContent = t || ''; }
function onPos(c) {
  pos = [c.lat, c.lon];
  const acc = c.acc > 0 ? c.acc : 30;
  gpsMsg(c.locSrc === 'tablet' && acc > 150 ? `Using the tablet's rough location (±${fmtDist(acc)}). Run the location Shortcut on your iPhone for accurate position.` : '');
  $('spd').textContent = c.speed >= 0 ? Math.round(c.speed * (S.metric ? 3.6 : 2.237)) : '--';
  if (!map) return;
  if (!meMarker) {
    meMarker = L.marker(pos, {icon: L.divIcon({className: '', html: '<div class="carDot"><svg viewBox="0 0 24 24"><path d="M12 2l7 19-7-4-7 4z"/></svg></div>', iconSize: [26, 26]}), interactive: false}).addTo(map);
    accCircle = L.circle(pos, {radius: acc, color: '#4cc2ff', weight: 1, fillOpacity: .08, interactive: false}).addTo(map);
    map.setView(pos, 15);
  } else { meMarker.setLatLng(pos); accCircle.setLatLng(pos).setRadius(acc); }
  const svg = meMarker.getElement() && meMarker.getElement().querySelector('svg');
  if (svg) svg.style.transform = c.heading >= 0 ? `rotate(${c.heading}deg)` : '';
  if (follow) map.panTo(pos, {animate: true});
  if (route) guideStep(c.acc > 0 ? c.acc : 30);
}
$('recenter').onclick = () => { follow = true; if (pos && map) map.setView(pos, Math.max(map.getZoom(), 15)); };

/* search (Nominatim) */
$('searchForm').onsubmit = async e => {
  e.preventDefault();
  const q = $('placeQ').value.trim(); if (!q) return;
  $('results').innerHTML = '<li><span>Searching…</span></li>';
  const near = pos || (map ? [map.getCenter().lat, map.getCenter().lng] : null);
  const vb = near ? `&viewbox=${near[1] - 1},${near[0] + 1},${near[1] + 1},${near[0] - 1}` : '';
  try {
    const j = await (await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&q=${encodeURIComponent(q)}${vb}`)).json();
    $('results').innerHTML = j.length ? j.map((r, i) => {
      const parts = r.display_name.split(', ');
      return `<li data-i="${i}"><b>${esc(r.name || parts[0])}</b><span>${esc(parts.slice(r.name ? 1 : 1, 5).join(', '))}${near ? ' · ' + esc(fmtDist(dist(near, [+r.lat, +r.lon]))) : ''}</span></li>`;
    }).join('') : '<li><span>No places found.</span></li>';
    $('results').onclick = ev => {
      const li = ev.target.closest('li[data-i]'); if (!li) return;
      const r = j[+li.dataset.i];
      $('results').innerHTML = ''; $('placeQ').blur();
      navigateTo({lat: +r.lat, lon: +r.lon, name: r.name || r.display_name.split(', ')[0]});
    };
  } catch (err) { $('results').innerHTML = '<li><span>Search failed. Check the tablet is online.</span></li>'; report('Place search failed: ' + err.message); }
};

/* routing (OSRM) */
async function navigateTo(d, reroute) {
  dest = d;
  if (!pos) { // no location yet: just show the place
    if (destMarker) destMarker.remove();
    destMarker = L.circleMarker([d.lat, d.lon], {radius: 10, color: '#fff', weight: 3, fillColor: '#ff6b4a', fillOpacity: 1}).addTo(map);
    map.setView([d.lat, d.lon], 15); follow = false;
    gpsMsg('Directions start once the tablet knows where the car is. Run the location Shortcut on your iPhone.');
    return;
  }
  try {
    const j = await (await fetch(`https://router.project-osrm.org/route/v1/driving/${pos[1]},${pos[0]};${d.lon},${d.lat}?overview=full&geometries=geojson&steps=true`)).json();
    if (!j.routes || !j.routes.length) { gpsMsg('No driving route found.'); return; }
    route = j.routes[0];
    route.pts = route.geometry.coordinates.map(c => [c[1], c[0]]);
    route.steps = route.legs[0].steps;
    if (routeLine) routeLine.remove();
    if (destMarker) destMarker.remove();
    routeLine = L.polyline(route.pts, {color: '#4cc2ff', weight: 7, opacity: .9}).addTo(map);
    destMarker = L.circleMarker([d.lat, d.lon], {radius: 10, color: '#fff', weight: 3, fillColor: '#ff6b4a', fillOpacity: 1}).addTo(map);
    nextIdx = 1; spoken = {}; offCount = 0;
    if (!reroute) { map.fitBounds(routeLine.getBounds(), {padding: [60, 60]}); follow = false; setTimeout(() => follow = true, 6000); say(`Starting route to ${d.name}. ${instr(route.steps[1] || route.steps[0])}`); }
    $('mapSearch').hidden = true; $('guide').hidden = false;
    guideStep(0);
  } catch (e) { gpsMsg('Could not get directions. Check the internet connection.'); report('Directions failed: ' + e.message); }
}
$('endNav').onclick = endNav;
function endNav() {
  route = null; dest = null;
  if (routeLine) routeLine.remove(); if (destMarker) destMarker.remove();
  routeLine = destMarker = null;
  $('guide').hidden = true; $('mapSearch').hidden = false;
  $('navTile').classList.remove('active'); $('navTileMain').textContent = 'Where to?'; $('navTileSub').textContent = 'Search a place to get directions';
  speechSynthesis && speechSynthesis.cancel();
}

const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
function instr(s) {
  const m = s.maneuver, mod = m.modifier || '', road = s.name || s.ref || '';
  const onto = road ? ` onto ${road}` : '';
  const turn = mod.includes('left') ? (mod.includes('slight') ? 'Bear left' : mod.includes('sharp') ? 'Make a sharp left' : 'Turn left')
    : mod.includes('right') ? (mod.includes('slight') ? 'Bear right' : mod.includes('sharp') ? 'Make a sharp right' : 'Turn right')
    : mod === 'uturn' ? 'Make a U-turn' : 'Continue';
  switch (m.type) {
    case 'depart': return `Head ${m.bearing_after != null ? ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(m.bearing_after / 45) % 8] : 'out'}${road ? ' on ' + road : ''}`;
    case 'arrive': return 'You have arrived' + (mod.includes('left') ? ', destination on the left' : mod.includes('right') ? ', destination on the right' : '');
    case 'roundabout': case 'rotary': return `At the roundabout, take the ${ORD[m.exit] || m.exit + 'th'} exit${onto}`;
    case 'merge': return `Merge${onto || (mod.includes('left') ? ' left' : ' right')}`;
    case 'on ramp': return `Take the ramp${mod.includes('left') ? ' on the left' : ''}${s.destinations ? ' toward ' + s.destinations : onto}`;
    case 'off ramp': return `Take the exit${s.exits ? ' ' + s.exits : ''}${s.destinations ? ' toward ' + s.destinations : onto}`;
    case 'fork': return `Keep ${mod.includes('left') ? 'left' : 'right'}${s.destinations ? ' toward ' + s.destinations : onto}`;
    case 'end of road': return `At the end of the road, ${turn.toLowerCase()}${onto}`;
    case 'new name': case 'continue': return mod && !mod.includes('straight') ? `${turn}${onto}` : `Continue${onto}`;
    default: return `${turn}${onto}`;
  }
}
const ARROWS = {
  left: '<path d="M14 20v-8a3 3 0 0 0-3-3H5M9 5L5 9l4 4"/>', right: '<path d="M10 20v-8a3 3 0 0 1 3-3h6M15 5l4 4-4 4"/>',
  'slight left': '<path d="M15 21v-7L8 7M8 13V7h6"/>', 'slight right': '<path d="M9 21v-7l7-7M16 13V7h-6"/>',
  straight: '<path d="M12 21V4M6 10l6-6 6 6"/>', uturn: '<path d="M8 21V9a4 4 0 0 1 8 0v6M12 11l4 4 4-4"/>',
  arrive: '<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  round: '<circle cx="12" cy="10" r="4"/><path d="M12 14v7M15 7l3-3M18 8V4h-4"/>'
};
function arrowFor(s) {
  const m = s.maneuver, mod = (m.modifier || 'straight').replace('sharp ', '');
  if (m.type === 'arrive') return ARROWS.arrive;
  if (m.type === 'roundabout' || m.type === 'rotary') return ARROWS.round;
  return ARROWS[mod] || ARROWS.straight;
}
function say(t) {
  if (!S.voice || !('speechSynthesis' in window)) return;
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.rate = 1; speechSynthesis.speak(u); } catch (e) {}
}
function guideStep(acc) {
  const st = route.steps;
  // advance past maneuvers we've reached
  while (nextIdx < st.length - 1 && dist(pos, [st[nextIdx].maneuver.location[1], st[nextIdx].maneuver.location[0]]) < 30) nextIdx++;
  const s = st[nextIdx] || st[st.length - 1];
  const d = dist(pos, [s.maneuver.location[1], s.maneuver.location[0]]);
  const text = instr(s);
  $('gArrow').innerHTML = `<svg viewBox="0 0 24 24">${arrowFor(s)}</svg>`;
  $('gDist').textContent = fmtDist(d); $('gText').textContent = text;
  let rem = d, dur = 0;
  for (let i = nextIdx; i < st.length; i++) { rem += st[i].distance; dur += st[i].duration; }
  const prev = st[nextIdx - 1]; if (prev && prev.distance) dur += prev.duration * Math.min(1, d / prev.distance);
  const eta = new Date(Date.now() + dur * 1000).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit', hour12: !S.h24});
  $('gEta').textContent = `${fmtDist(rem)} · ${Math.round(dur / 60)} min · arrive ${eta}`;
  $('navTile').classList.add('active');
  $('navTileMain').textContent = `${fmtDist(d)} · ${text}`;
  $('navTileSub').textContent = `To ${dest.name} · arrive ${eta}`;
  // voice prompts
  const far = S.metric ? 500 : 0.25 * 1609, near = 60;
  if (d < far && d > near * 2 && !spoken[nextIdx + 'f']) { spoken[nextIdx + 'f'] = 1; say(`In ${fmtDist(d).replace('mi', 'miles').replace('ft', 'feet').replace('km', 'kilometers').replace(/ m$/, ' meters')}, ${text}`); }
  if (d <= near && !spoken[nextIdx + 'n']) { spoken[nextIdx + 'n'] = 1; say(text); }
  if (s.maneuver.type === 'arrive' && d < 40) { say(text); setTimeout(endNav, 8000); return; }
  // off-route check (only trust decent fixes)
  if (acc && acc < 60) {
    let min = Infinity;
    for (let i = 1; i < route.pts.length; i++) { const x = segDist(pos, route.pts[i - 1], route.pts[i]); if (x < min) min = x; if (min < 20) break; }
    offCount = min > 70 ? offCount + 1 : 0;
    if (offCount >= 3 && Date.now() - lastReroute > 20000) { lastReroute = Date.now(); offCount = 0; say('Rerouting'); navigateTo(dest, true); }
  }
}

/* ---------- lyrics (LRCLIB, free, no account) ---------- */
let lyr = {key: ''}, stAt = Date.now(), lastNow = -1;
let panel = ['art','lyrics','playlists'].includes(S.panel) ? S.panel : (S.lyrics ? 'lyrics' : 'art');
let lyrOn = panel === 'lyrics';
const LYR_DELAY = 0.12; // the position now comes from the tablet's own speaker; this covers the sound chip's small lag
function parseLrc(t) {
  if (!t) return null;
  const out = [];
  t.split('\n').forEach(l => {
    const m = l.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)/);
    if (m) out.push({t: +m[1] * 60 + +m[2], s: m[3].trim()});
  });
  return out.length ? out : null;
}
async function getJson(u) { const r = await fetch(u); if (r.status === 404) return null; if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
async function loadLyrics() {
  const key = (st.artist || '') + '|' + (st.title || '');
  if (!st.title || key === lyr.key) return;
  lyr = {key, state: 'loading'}; paintLyrics();
  const enc = encodeURIComponent;
  let j = null, err = false;
  try {
    j = await getJson(`https://lrclib.net/api/get?artist_name=${enc(st.artist || '')}&track_name=${enc(st.title)}` + (st.album ? `&album_name=${enc(st.album)}` : '') + (st.dur > 0 ? `&duration=${Math.round(st.dur)}` : ''));
    if (!j) { const a = await getJson(`https://lrclib.net/api/search?track_name=${enc(st.title)}&artist_name=${enc(st.artist || '')}`); j = a && (a.find(x => x.syncedLyrics) || a[0]) || null; }
  } catch (e) { err = true; report('Lyrics service unreachable: ' + e.message); }
  if (key !== lyr.key) return;
  lyr.lines = j && parseLrc(j.syncedLyrics); lyr.plain = j && j.plainLyrics;
  lyr.state = err ? 'error' : !j ? 'none' : j.instrumental ? 'instrumental' : (lyr.lines || lyr.plain) ? 'ok' : 'none';
  lastNow = -1; paintLyrics();
}
function paintOff() { const o = S.lyrOff || 0; $('lyrOff').textContent = o ? (o > 0 ? 'Later ' : 'Earlier ') + Math.abs(o).toFixed(1) + 's' : 'Timing'; }
function nudge(d) { S.lyrOff = Math.round(((S.lyrOff || 0) + d) * 10) / 10; save(); paintOff(); lastNow = -1; tickLyrics(); }
$('lyrEarly').onclick = () => nudge(-0.3);
$('lyrLate').onclick = () => nudge(0.3);
paintOff();
function paintLyrics() {
  const box = $('lyrics');
  box.hidden = !lyrOn; $('lyrAdj').hidden = !(lyrOn && lyr.lines);
  if (!lyrOn) return;
  box.classList.toggle('plain', !lyr.lines && !!lyr.plain);
  const msg = t => `<p class="msg">${t}</p>`;
  if (!st.title) box.innerHTML = msg('Lyrics show here when a song is playing.');
  else if (lyr.state === 'loading') box.innerHTML = msg('Finding lyrics…');
  else if (lyr.state === 'error') box.innerHTML = msg('Couldn’t reach the lyrics service. Check the tablet is online.');
  else if (lyr.state === 'instrumental') box.innerHTML = msg('Instrumental');
  else if (lyr.state === 'none') box.innerHTML = msg('No lyrics found for this song.');
  else if (lyr.lines) box.innerHTML = lyr.lines.map((l, i) => `<p data-i="${i}">${esc(l.s) || '♪'}</p>`).join('');
  else box.innerHTML = lyr.plain.split('\n').map(l => `<p>${esc(l) || '&nbsp;'}</p>`).join('');
  box.scrollTop = 0;
}
function tickLyrics() {
  if (!lyrOn || !lyr.lines) return;
  const t = st.pos + (st.playing ? (Date.now() - stAt) / 1000 : 0) - LYR_DELAY - (S.lyrOff || 0);
  let i = -1;
  for (let k = 0; k < lyr.lines.length; k++) { if (lyr.lines[k].t <= t) i = k; else break; }
  if (i === lastNow) return;
  const box = $('lyrics'), old = box.querySelector('.now'); if (old) old.classList.remove('now');
  lastNow = i; if (i < 0) return;
  const p = box.querySelector(`[data-i="${i}"]`);
  if (p) { p.classList.add('now'); box.scrollTop = p.offsetTop - box.clientHeight / 2 + p.offsetHeight / 2; }
}
function setPanel(p) {
  panel = p; lyrOn = p === 'lyrics'; S.panel = p; save();
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.p === p));
  $('art').classList.toggle('lyr', p !== 'art');
  $('list').hidden = !(p === 'playlists' || p === 'queue');
  paintLyrics(); if (lyrOn) loadLyrics(); paintList(true);
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => setPanel(b.dataset.p));
let listSig = '';
function paintList(force) {
  if (panel !== 'playlists' && panel !== 'queue') return;
  const box = $('list');
  const sig = panel + JSON.stringify([st.playlists, st.tracks, st.history, st.title, st.pending, st.lastAsked]);
  if (!force && sig === listSig) return;
  listSig = sig;
  const msg = t => `<div class="msg">${t}</div>`;
  if (panel === 'playlists') {
    const pl = st.playlists || [];
    if (!pl.length) { box.innerHTML = msg('Your Apple Music playlists show up here once the iPhone Shortcut sends them.<br>Tap one and the Shortcut starts it on your iPhone.'); return; }
    box.innerHTML = `<h4>Playlists · tap to play on your iPhone</h4>` + pl.map(n => {
      const tag = st.pending === n ? 'Waiting for the iPhone…' : st.lastAsked === n && st.tracksOf === n ? 'Playing' : '';
      return `<button class="it${st.lastAsked === n ? ' now' : ''}" data-pl="${esc(n)}"><b>${esc(n)}</b><span class="tag">${tag}</span></button>`;
    }).join('');
    box.querySelectorAll('[data-pl]').forEach(b => b.onclick = () => { fetch('/api/play?playlist=' + encodeURIComponent(b.dataset.pl)).then(poll).catch(() => {}); });
    return;
  }
  const tr = st.tracks || [], cur = (st.title || '').toLowerCase();
  if (tr.length) {
    let at = tr.findIndex(t => cur && t.toLowerCase().startsWith(cur));
    box.innerHTML = `<h4>Up next${st.tracksOf ? ' from ' + esc(st.tracksOf) : ''}</h4>` + tr.map((t, i) =>
      `<div class="it${i === at ? ' now' : at >= 0 && i < at ? ' past' : ''}"><b>${esc(t)}</b>${i === at ? '<span class="tag">Now</span>' : ''}</div>`).join('');
    const now = box.querySelector('.now'); if (now) box.scrollTop = now.offsetTop - 60;
    return;
  }
  const hi = st.history || [];
  if (!hi.length) { box.innerHTML = msg('Songs you play show up here.<br>When you start a playlist from the Playlists tab, its next songs show here too.'); return; }
  box.innerHTML = '<h4>Recently played</h4>' + hi.map((x, i) =>
    `<div class="it${i === 0 && st.title === x[0] ? ' now' : ''}"><b>${esc(x[0])}<small>${esc(x[1])}</small></b>${i === 0 && st.title === x[0] ? '<span class="tag">Now</span>' : ''}</div>`).join('');
}
setInterval(tickLyrics, 250);
setPanel(panel);

/* ---------- start ---------- */
show(VIEWS.includes(S.view) && S.view !== 'maps' ? S.view : 'home');
}
