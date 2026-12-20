{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- settings ---------- */
const DEF = {h24:false, metric:false, voice:true, awake:true, city:null, shuffle:false, repeat:false, lastSong:null, view:'home'};
let S = DEF;
try { S = Object.assign({}, DEF, JSON.parse(localStorage.getItem('dash.settings') || '{}')); } catch (e) {}
const save = () => { try { localStorage.setItem('dash.settings', JSON.stringify(S)); } catch (e) {} };

/* ---------- views ---------- */
let mapReady = false;
function show(v) {
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === v));
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  S.view = v; save();
  if (v === 'maps') { initMap(); setTimeout(() => map && map.invalidateSize(), 50); }
}
document.querySelectorAll('.nav').forEach(b => b.onclick = () => show(b.dataset.view));
$('navTile').onclick = () => { show('maps'); if (!route) setTimeout(() => $('placeQ').focus(), 100); };

$('fsBtn').onclick = () => {
  const d = document;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else { const el = d.documentElement; const f = el.requestFullscreen || el.webkitRequestFullscreen; f && Promise.resolve(f.call(el)).catch(() => {}); }
};

/* ---------- clock ---------- */
function tick() {
  const d = new Date();
  let h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0'), ap = '';
  if (!S.h24) { ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12; }
  $('bigTime').innerHTML = `${h}:${m}${ap ? `<small>${ap}</small>` : ''}`;
  $('railTime').textContent = `${h}:${m}`;
  $('bigDate').textContent = d.toLocaleDateString(undefined, {weekday:'long', month:'long', day:'numeric'});
}
tick(); setInterval(tick, 1000);

/* ---------- weather (Open-Meteo, no key) ---------- */
const WX = {0:'Clear',1:'Mostly clear',2:'Partly cloudy',3:'Cloudy',45:'Fog',48:'Fog',51:'Light drizzle',53:'Drizzle',55:'Heavy drizzle',61:'Light rain',63:'Rain',65:'Heavy rain',66:'Freezing rain',67:'Freezing rain',71:'Light snow',73:'Snow',75:'Heavy snow',77:'Snow grains',80:'Showers',81:'Showers',82:'Heavy showers',85:'Snow showers',86:'Snow showers',95:'Thunderstorm',96:'Thunderstorm',99:'Thunderstorm'};
async function loadWeather() {
  if (!S.city) return;
  const u = S.metric ? '' : '&temperature_unit=fahrenheit&wind_speed_unit=mph';
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${S.city.lat}&longitude=${S.city.lon}&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=4${u}`);
    const j = await r.json();
    $('wxTemp').textContent = Math.round(j.current.temperature_2m) + '°';
    $('wxDesc').textContent = `${WX[j.current.weather_code] || ''} · ${S.city.name}`;
    $('wxDays').innerHTML = j.daily.time.slice(1).map((t, i) => {
      const day = new Date(t + 'T12:00').toLocaleDateString(undefined, {weekday:'short'});
      return `<div>${esc(day)}<b>${Math.round(j.daily.temperature_2m_max[i+1])}° / ${Math.round(j.daily.temperature_2m_min[i+1])}°</b>${esc(WX[j.daily.weather_code[i+1]] || '')}</div>`;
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
[['opt24','h24'],['optMetric','metric'],['optVoice','voice'],['optAwake','awake']].forEach(([id, k]) => {
  $(id).checked = S[k];
  $(id).onchange = () => { S[k] = $(id).checked; save(); tick(); if (k === 'metric') { loadWeather(); updSpeedUnit(); } if (k === 'awake') wake(); };
});

/* ---------- keep screen on ---------- */
let lock = null;
async function wake() {
  try {
    if (S.awake && 'wakeLock' in navigator && document.visibilityState === 'visible') lock = await navigator.wakeLock.request('screen');
    else if (!S.awake && lock) { lock.release(); lock = null; }
  } catch (e) {}
}
document.addEventListener('visibilitychange', wake);
document.addEventListener('click', function once() { wake(); document.removeEventListener('click', once); });

/* ---------- song storage (IndexedDB) ---------- */
let db = null;
const dbReady = new Promise(res => {
  try {
    const r = indexedDB.open('dash', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('songs', {keyPath:'id'});
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = () => res();
  } catch (e) { res(); }
});
const tx = (mode, fn) => new Promise((res, rej) => {
  if (!db) return res(null);
  const t = db.transaction('songs', mode), st = t.objectStore('songs'); let out;
  const q = fn(st); if (q) q.onsuccess = () => out = q.result;
  t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(t.error);
});

/* minimal ID3v2 reader: title, artist, album, cover */
async function readTags(file) {
  const out = {};
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head[0] !== 73 || head[1] !== 68 || head[2] !== 51) return out;
    const ver = head[3], size = (head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9];
    const b = new Uint8Array(await file.slice(10, 10 + Math.min(size, 4e6)).arrayBuffer());
    let p = 0;
    if (head[5] & 0x40) p = ver === 4 ? ((b[0] << 21) | (b[1] << 14) | (b[2] << 7) | b[3]) : (((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) + 4);
    const dec = (bytes, enc) => {
      const lab = ['latin1', 'utf-16', 'utf-16be', 'utf-8'][enc] || 'latin1';
      try { return new TextDecoder(lab).decode(bytes).replace(/\0+$/, '').replace(/^\uFEFF/, '').split('\0')[0].trim(); } catch (e) { return ''; }
    };
    while (p + 10 < b.length) {
      const id = String.fromCharCode(b[p], b[p+1], b[p+2], b[p+3]);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const sz = ver === 4 ? ((b[p+4] << 21) | (b[p+5] << 14) | (b[p+6] << 7) | b[p+7]) : ((b[p+4] << 24) | (b[p+5] << 16) | (b[p+6] << 8) | b[p+7]) >>> 0;
      const d = b.subarray(p + 10, p + 10 + sz);
      if (id === 'TIT2') out.title = dec(d.subarray(1), d[0]);
      else if (id === 'TPE1') out.artist = dec(d.subarray(1), d[0]);
      else if (id === 'TALB') out.album = dec(d.subarray(1), d[0]);
      else if (id === 'APIC' && !out.art) {
        const enc = d[0]; let i = 1;
        while (i < d.length && d[i]) i++;
        const mime = dec(d.subarray(1, i), 0) || 'image/jpeg'; i += 2; // skip null + picture type
        if (enc === 1 || enc === 2) { while (i + 1 < d.length && (d[i] || d[i+1])) i += 2; i += 2; }
        else { while (i < d.length && d[i]) i++; i++; }
        out.art = new Blob([d.slice(i)], {type: mime.includes('/') ? mime : 'image/' + mime.toLowerCase()});
      }
      p += 10 + sz;
    }
  } catch (e) {}
  return out;
}

let songs = [], cur = -1, order = [];
const audio = $('audio');

function fromName(n) {
  const base = n.replace(/\.[^.]+$/, '').replace(/^\d+[\s.\-_]+/, '').replace(/_/g, ' ');
  const m = base.split(' - ');
  return m.length > 1 ? {artist: m[0].trim(), title: m.slice(1).join(' - ').trim()} : {artist: '', title: base.trim()};
}

async function addFiles(list) {
  const files = [...list].filter(f => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(f.name));
  if (!files.length) return;
  $('libCount').textContent = `Adding ${files.length} song${files.length > 1 ? 's' : ''}…`;
  let n = 0;
  for (const f of files) {
    const t = await readTags(f), g = fromName(f.name);
    const s = {id: f.name + ':' + f.size, title: t.title || g.title, artist: t.artist || g.artist || 'Unknown artist', album: t.album || '', art: t.art || null, blob: f};
    if (songs.some(x => x.id === s.id)) continue;
    songs.push(s); n++;
    try { await tx('readwrite', st => st.put(s)); } catch (e) { s.unsaved = true; }
    if (n % 5 === 0) $('libCount').textContent = `Adding… ${n} of ${files.length}`;
  }
  sortSongs(); renderSongs();
}
$('addFiles').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
$('addFolder').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
$('clearLib').onclick = async () => {
  if ($('clearLib').dataset.sure !== '1') { $('clearLib').dataset.sure = '1'; $('clearLib').textContent = 'Tap again to remove all songs'; return; }
  $('clearLib').dataset.sure = ''; $('clearLib').textContent = 'Remove all songs';
  audio.pause(); audio.removeAttribute('src'); songs = []; cur = -1;
  try { await tx('readwrite', st => st.clear()); } catch (e) {}
  renderSongs(); updNow();
};

const sortSongs = () => {
  const id = songs[cur] && songs[cur].id;
  songs.sort((a, b) => (a.artist + a.title).localeCompare(b.artist + b.title));
  cur = songs.findIndex(s => s.id === id); makeOrder();
};
function renderSongs() {
  const q = $('libSearch').value.trim().toLowerCase();
  const unsaved = songs.some(s => s.unsaved);
  $('libCount').textContent = songs.length ? `${songs.length} songs${unsaved ? ' · some could not be saved and will be gone after reload' : ''}` : '';
  const rows = songs.map((s, i) => [s, i]).filter(([s]) => !q || (s.title + ' ' + s.artist + ' ' + s.album).toLowerCase().includes(q));
  $('songs').innerHTML = rows.length ? rows.map(([s, i]) =>
    `<li data-i="${i}" class="${i === cur ? 'on' : ''}"><span class="t">${esc(s.title)}</span><span class="a">${esc(s.artist)}${s.album ? ' · ' + esc(s.album) : ''}</span></li>`).join('')
    : `<li class="empty">${songs.length ? 'No matches.' : 'No songs yet. Tap “Add songs” or “Add folder” to pick music saved on this tablet (Music folder or SD card). Songs stay here after you close the app.'}</li>`;
}
$('songs').onclick = e => { const li = e.target.closest('li[data-i]'); if (li) play(+li.dataset.i); };
$('libSearch').oninput = renderSongs;

function makeOrder() {
  order = songs.map((_, i) => i);
  if (S.shuffle) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
}
let objUrl = null, artUrl = null;
function play(i, autoplay = true) {
  const s = songs[i]; if (!s) return;
  cur = i;
  if (objUrl) URL.revokeObjectURL(objUrl);
  objUrl = URL.createObjectURL(s.blob);
  audio.src = objUrl;
  if (autoplay) audio.play().catch(() => {});
  S.lastSong = s.id; save();
  updNow(); renderSongs();
}
function step(dir) {
  if (!songs.length) return;
  if (dir < 0 && audio.currentTime > 4) { audio.currentTime = 0; return; }
  let k = order.indexOf(cur) + dir;
  if (k >= order.length) { if (!S.repeat && dir > 0 && audio.ended) return; k = 0; }
  if (k < 0) k = order.length - 1;
  play(order[k]);
}
function toggle() {
  if (cur < 0) { if (songs.length) play(order[0]); return; }
  audio.paused ? audio.play().catch(() => {}) : audio.pause();
}
document.querySelectorAll('[data-act]').forEach(b => b.onclick = () => ({prev: () => step(-1), next: () => step(1), toggle})[b.dataset.act]());
audio.onended = () => step(1);

const PLAY = '<path d="M7 4l13 8-13 8z"/>', PAUSE = '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>';
const fmt = t => isFinite(t) ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : '0:00';
function updNow() {
  const s = songs[cur];
  $('mTitle').textContent = $('homeTitle').textContent = s ? s.title : 'Nothing playing';
  $('mArtist').textContent = s ? s.artist : '\u00a0';
  $('homeArtist').textContent = s ? s.artist : (songs.length ? 'Tap play to start' : 'Tap Music to add songs');
  if (artUrl) { URL.revokeObjectURL(artUrl); artUrl = null; }
  if (s && s.art) { artUrl = URL.createObjectURL(s.art); $('art').innerHTML = `<img src="${artUrl}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:18px">`; }
  else $('art').innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';
  if ('mediaSession' in navigator && s) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({title: s.title, artist: s.artist, album: s.album, artwork: artUrl ? [{src: artUrl}] : []});
      [['play', toggle], ['pause', toggle], ['previoustrack', () => step(-1)], ['nexttrack', () => step(1)]].forEach(([a, f]) => navigator.mediaSession.setActionHandler(a, f));
    } catch (e) {}
  }
}
const updIcon = () => document.querySelectorAll('.ip').forEach(i => i.innerHTML = audio.paused ? PLAY : PAUSE);
audio.onplay = audio.onpause = updIcon;
let seeking = false;
audio.ontimeupdate = () => {
  const p = audio.duration ? audio.currentTime / audio.duration : 0;
  $('homeProg').style.width = (p * 100) + '%';
  if (!seeking) $('seek').value = p * 1000;
  $('tCur').textContent = fmt(audio.currentTime); $('tDur').textContent = fmt(audio.duration);
};
$('seek').oninput = () => { seeking = true; if (audio.duration) $('tCur').textContent = fmt($('seek').value / 1000 * audio.duration); };
$('seek').onchange = () => { if (audio.duration) audio.currentTime = $('seek').value / 1000 * audio.duration; seeking = false; };
const updModes = () => { $('shufBtn').classList.toggle('on', S.shuffle); $('repBtn').classList.toggle('on', S.repeat); };
$('shufBtn').onclick = () => { S.shuffle = !S.shuffle; save(); makeOrder(); updModes(); };
$('repBtn').onclick = () => { S.repeat = !S.repeat; save(); updModes(); };
updModes();

dbReady.then(async () => {
  try { songs = (await tx('readonly', st => st.getAll())) || []; } catch (e) { songs = []; }
  sortSongs(); renderSongs();
  const i = songs.findIndex(s => s.id === S.lastSong);
  if (i >= 0) play(i, false); else updNow();
});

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
  L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 19, subdomains: 'abcd',
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/attributions">CARTO</a>'
  }).addTo(map);
  map.on('dragstart', () => follow = false);
  startGps();
}
function startGps() {
  if (!('geolocation' in navigator)) { gpsMsg('This browser cannot share location.'); return; }
  navigator.geolocation.watchPosition(onPos, err => gpsMsg(err.code === 1
    ? 'Location is blocked. Allow location for this site in Silk settings, and turn on Location in the tablet settings.'
    : 'Waiting for location… The Fire has no GPS, so it uses nearby Wi-Fi to find itself.'), {enableHighAccuracy: true, maximumAge: 2000, timeout: 20000});
}
function gpsMsg(t) { $('gpsNote').hidden = !t; $('gpsNote').textContent = t || ''; }
function onPos(p) {
  const c = p.coords; pos = [c.latitude, c.longitude];
  gpsMsg(c.accuracy > 150 ? `Location is approximate (±${fmtDist(c.accuracy)}). The Fire has no GPS chip, so it guesses from Wi-Fi.` : '');
  $('spd').textContent = c.speed != null && c.speed >= 0 ? Math.round(c.speed * (S.metric ? 3.6 : 2.237)) : '--';
  if (!map) return;
  if (!meMarker) {
    meMarker = L.marker(pos, {icon: L.divIcon({className: '', html: '<div class="me"></div>', iconSize: [20, 20]}), interactive: false}).addTo(map);
    accCircle = L.circle(pos, {radius: c.accuracy, color: '#4cc2ff', weight: 1, fillOpacity: .08, interactive: false}).addTo(map);
    map.setView(pos, 15);
  } else { meMarker.setLatLng(pos); accCircle.setLatLng(pos).setRadius(c.accuracy); }
  if (follow) map.panTo(pos, {animate: true});
  if (route) guideStep(c.accuracy);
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
  } catch (err) { $('results').innerHTML = '<li><span>No internet connection.</span></li>'; }
};

/* routing (OSRM) */
async function navigateTo(d, reroute) {
  dest = d;
  if (!pos) { // no location yet: just show the place
    if (destMarker) destMarker.remove();
    destMarker = L.circleMarker([d.lat, d.lon], {radius: 10, color: '#fff', weight: 3, fillColor: '#ff6b4a', fillOpacity: 1}).addTo(map);
    map.setView([d.lat, d.lon], 15); follow = false;
    gpsMsg('Directions start once the tablet knows where it is.');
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
  } catch (e) { gpsMsg('Could not get directions. Check the internet connection.'); }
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

/* ---------- start ---------- */
show(S.view === 'maps' ? 'home' : S.view);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
