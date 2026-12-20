{
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- report problems to the app's log ---------- */
const sent = {};
function report(msg) { if (sent[msg]) return; sent[msg] = 1; fetch('/api/log?msg=' + encodeURIComponent(msg)).catch(() => {}); }
window.addEventListener('error', e => report('Script error: ' + e.message + ' (line ' + e.lineno + ')'));

/* ---------- settings ---------- */
const DEF = {h24:false, metric:false, voice:true, city:null, view:'home', lyrics:false};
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
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  document.querySelectorAll('#dots i').forEach(d => d.classList.toggle('on', d.dataset.v === v));
  S.view = v; save();
  if (v === 'maps') { initMap(); setTimeout(() => map && map.invalidateSize(), 60); }
}
document.querySelectorAll('.nav[data-view]').forEach(b => b.onclick = () => show(b.dataset.view, VIEWS.indexOf(b.dataset.view) - VIEWS.indexOf(S.view)));
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => show(b.dataset.go, 1));
document.querySelectorAll('#dots i').forEach(d => d.onclick = () => show(d.dataset.v, VIEWS.indexOf(d.dataset.v) - VIEWS.indexOf(S.view)));
$('navTile').onclick = () => { show('maps', 1); if (!route) setTimeout(() => $('placeQ').focus(), 100); };
$('setBtn').onclick = () => openSheet(!$('settings').classList.contains('open'));

/* swipe left/right between screens; pull down from the top for settings */
let tch = null;
document.addEventListener('touchstart', e => {
  const t = e.touches[0], tg = e.target;
  if (e.touches.length > 1 || $('settings').classList.contains('open') && !tg.closest('#grab')) { tch = null; return; }
  tch = {x: t.clientX, y: t.clientY, top: t.clientY < 40 || !!tg.closest('#grab'),
    // the map pans with a finger, so on Maps only swipes that start at the edge change screens
    side: !tg.closest('input[type=range], #lyrics, #songs, .leaflet-container') || t.clientX - 88 < 36 || innerWidth - t.clientX < 36};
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

/* ---------- clock ---------- */
function tick() {
  const d = new Date();
  let h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0'), ap = '';
  if (!S.h24) { ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12; }
  const hh = String(h).padStart(2, '!'); // "!" is a blank digit in the segment font
  const colon = d.getSeconds() % 2 ? ' ' : ':';
  $('litTime').textContent = hh + colon + m;
  $('ghostTime').textContent = '88:88';
  $('ampm').textContent = ap;
  $('railTime').textContent = `${h}:${m}`;
  const dt = (d.toLocaleDateString('en-US', {weekday: 'short'}) + ' ' + d.toLocaleDateString('en-US', {month: 'short'}) + ' ' + String(d.getDate()).padStart(2, '!')).toUpperCase();
  $('litDate').textContent = dt; $('ghostDate').textContent = dt.replace(/[^ ]/g, '~');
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
  if (!S.city) return;
  const u = S.metric ? '' : '&temperature_unit=fahrenheit&wind_speed_unit=mph';
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${S.city.lat}&longitude=${S.city.lon}&current=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=4${u}`);
    const j = await r.json();
    $('wxTemp').textContent = Math.round(j.current.temperature_2m) + '°';
    $('wxIcon').innerHTML = wxIcon(j.current.weather_code, j.current.is_day !== 0);
    $('wxDesc').textContent = `${WX[j.current.weather_code] || ''} · ${S.city.name}`;
    $('wxDays').innerHTML = j.daily.time.slice(1).map((t, i) => {
      const day = new Date(t + 'T12:00').toLocaleDateString(undefined, {weekday:'short'});
      return `<div>${wxIcon(j.daily.weather_code[i+1], true)}<span>${esc(day)}</span><b>${Math.round(j.daily.temperature_2m_max[i+1])}° / ${Math.round(j.daily.temperature_2m_min[i+1])}°</b>${esc(WX[j.daily.weather_code[i+1]] || '')}</div>`;
    }).join('');
    localStorage.setItem('dash.wx', $('weather').innerHTML);
  } catch (e) {
    const c = localStorage.getItem('dash.wx'); if (c) $('weather').innerHTML = c;
  }
}
loadWeather(); setInterval(loadWeather, 20 * 60 * 1000);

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
document.querySelectorAll('[data-cmd]').forEach(b => b.onclick = () => {
  fetch('/api/control?cmd=' + b.dataset.cmd).catch(() => {});
  if (b.dataset.cmd === 'playpause' && st.canControl) { st.playing = !st.playing; paintIcons(); }
});
function paintIcons() { document.querySelectorAll('.ip').forEach(i => i.innerHTML = st.playing ? PAUSE : PLAY); }
const ago = ms => ms < 0 ? 'never' : ms < 5000 ? 'just now' : ms < 60000 ? Math.round(ms / 1000) + ' s ago' : Math.round(ms / 60000) + ' min ago';
let scrubbing = false, scrubAt = 0;
$('mSeek').addEventListener('input', () => {
  scrubbing = true; $('tCur').textContent = fmt($('mSeek').value / 1000 * st.dur);
  $('mSeek').style.setProperty('--p', $('mSeek').value / 10 + '%');
});
$('mSeek').addEventListener('change', () => {
  const sec = $('mSeek').value / 1000 * st.dur;
  fetch('/api/seek?ms=' + Math.round(sec * 1000)).catch(() => {});
  st.pos = sec; stAt = Date.now(); scrubbing = false; scrubAt = Date.now(); lastNow = -1;
});
async function poll() {
  try { st = await (await fetch('/api/state')).json(); stAt = Date.now(); } catch (e) { return; }
  if (typeof loadLyrics === 'function' && st.title && (st.artist || '') + '|' + st.title !== lyr.key) { loadLyrics(); }
  else if (!st.title && lyr.key) { lyr = {key: ''}; paintLyrics(); }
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
  $('homeProg').style.width = (p * 100) + '%';
  if (!scrubbing && Date.now() - scrubAt > 2500) { $('mSeek').value = p * 1000; $('tCur').textContent = fmt(st.pos); }
  $('mSeek').disabled = !(st.dur > 0 && st.canControl);
  $('mSeek').style.setProperty('--p', $('mSeek').value / 10 + '%');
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
let lyr = {key: ''}, lyrOn = !!S.lyrics, stAt = Date.now(), lastNow = -1;
const LYR_DELAY = 1.0; // the tablet plays about a second behind the phone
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
function paintLyrics() {
  const box = $('lyrics');
  $('lyrBtn').classList.toggle('on', lyrOn);
  $('art').classList.toggle('lyr', lyrOn); box.hidden = !lyrOn;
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
  const t = st.pos + (st.playing ? (Date.now() - stAt) / 1000 : 0) - LYR_DELAY;
  let i = -1;
  for (let k = 0; k < lyr.lines.length; k++) { if (lyr.lines[k].t <= t) i = k; else break; }
  if (i === lastNow) return;
  const box = $('lyrics'), old = box.querySelector('.now'); if (old) old.classList.remove('now');
  lastNow = i; if (i < 0) return;
  const p = box.querySelector(`[data-i="${i}"]`);
  if (p) { p.classList.add('now'); box.scrollTop = p.offsetTop - box.clientHeight / 2 + p.offsetHeight / 2; }
}
$('lyrBtn').onclick = () => { lyrOn = !lyrOn; S.lyrics = lyrOn; save(); paintLyrics(); loadLyrics(); };
setInterval(tickLyrics, 250);
paintLyrics();

/* ---------- start ---------- */
show(VIEWS.includes(S.view) && S.view !== 'maps' ? S.view : 'home');
}
