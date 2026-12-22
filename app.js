// Whether — Zero-Cost Weather Finder
// Uses Open-Meteo (weather + geocoding), jsDelivr GeoNames cities.json, OSRM (drive times),
// RainViewer (live radar tiles), and Leaflet/Esri/OSM (map).

const STORAGE_KEY = "whether_saved_home_v1";
const HIDDEN_KEY = "whether_hidden_places_v1";
const SAVED_SEARCHES_KEY = "whether_saved_searches_v1";
const UNITS_KEY = "whether_units_v1";
const CUSTOM_VIBE_KEY = "whether_custom_vibe_v1";

const elements = {
  form: document.getElementById("searchForm"),
  locationInput: document.getElementById("locationInput"),
  radiusInput: document.getElementById("radiusInput"),
  radiusValue: document.getElementById("radiusValue"),
  windowSelect: document.getElementById("windowSelect"),
  betterOnlyToggle: document.getElementById("betterOnlyToggle"),
  sortSelect: document.getElementById("sortSelect"),
  presetBtns: document.querySelectorAll(".preset-btn"),
  btnTweakVibe: document.getElementById("btnTweakVibe"),
  customVibePanel: document.getElementById("customVibePanel"),
  sliderIdealTemp: document.getElementById("sliderIdealTemp"),
  valIdealTemp: document.getElementById("valIdealTemp"),
  sliderMaxWind: document.getElementById("sliderMaxWind"),
  valMaxWind: document.getElementById("valMaxWind"),
  sliderRainTol: document.getElementById("sliderRainTol"),
  valRainTol: document.getElementById("valRainTol"),
  sliderCloudPref: document.getElementById("sliderCloudPref"),
  valCloudPref: document.getElementById("valCloudPref"),
  btnUnits: document.getElementById("btnUnits"),
  btnGeo: document.getElementById("btnGeo"),
  btnList: document.getElementById("btnList"),
  btnMap: document.getElementById("btnMap"),
  btnShowHidden: document.getElementById("btnShowHidden"),
  hiddenCount: document.getElementById("hiddenCount"),
  btnSaveSearch: document.getElementById("btnSaveSearch"),
  btnShare: document.getElementById("btnShare"),
  savedSearchesBar: document.getElementById("savedSearchesBar"),
  statusBar: document.getElementById("statusBar"),
  bestPickBanner: document.getElementById("bestPickBanner"),
  originCard: document.getElementById("originCard"),
  listView: document.getElementById("listView"),
  mapView: document.getElementById("mapView"),
  radarToggle: document.getElementById("radarToggle"),
  radarStatus: document.getElementById("radarStatus"),
};

let map = null;
let markersLayer = null;
let radarLayer = null;
let lastOrigin = null;
let lastOriginSnap = null;
let lastResults = [];
let activePreset = "all";
let units = loadUnits(); // "imperial" or "metric"
let hiddenPlaces = loadHiddenPlaces();
let savedSearches = loadSavedSearches();

// Activity preset scoring configs (temperatures always stored internally in °F, wind in mph)
const PRESETS = {
  all: { label: "Balanced", idealTemp: 70, tempTol: 10, cloudWeight: 0.25, precipWeight: 0.45, windMax: 15, windPenalty: 1.2 },
  hiking: { label: "Hiking", idealTemp: 59, tempTol: 9, cloudWeight: 0.15, precipWeight: 0.65, windMax: 12, windPenalty: 1.6 },
  beach: { label: "Beach / Patio", idealTemp: 78, tempTol: 8, cloudWeight: 0.4, precipWeight: 0.6, windMax: 10, windPenalty: 1.5 },
  photo: { label: "Photo / Clear Sky", idealTemp: 62, tempTol: 18, cloudWeight: 0.55, precipWeight: 0.5, windMax: 14, windPenalty: 1.0 },
  custom: loadCustomVibe(),
};

const LEVEL_LABELS = ["Very Low", "Low", "Medium", "High", "Strict"];
const RAIN_WEIGHTS = [0.15, 0.3, 0.45, 0.65, 0.85];
const CLOUD_WEIGHTS = [0.05, 0.15, 0.25, 0.4, 0.55];

function loadCustomVibe() {
  const defaults = { label: "Custom", idealTemp: 70, tempTol: 10, cloudWeight: 0.25, precipWeight: 0.45, windMax: 15, windPenalty: 1.3, rainLevel: 3, cloudLevel: 3 };
  try {
    const raw = localStorage.getItem(CUSTOM_VIBE_KEY);
    return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
  } catch (_) {
    return defaults;
  }
}

function saveCustomVibe() {
  try {
    localStorage.setItem(CUSTOM_VIBE_KEY, JSON.stringify(PRESETS.custom));
  } catch (_) {}
}

function loadUnits() {
  try {
    return localStorage.getItem(UNITS_KEY) === "metric" ? "metric" : "imperial";
  } catch (_) {
    return "imperial";
  }
}

function saveUnits() {
  try {
    localStorage.setItem(UNITS_KEY, units);
  } catch (_) {}
}

// Unit formatters (internal values are always °F, mph, miles)
function fmtTemp(tempF) {
  if (units === "metric") {
    return `${Math.round(((tempF - 32) * 5) / 9)}°C`;
  }
  return `${Math.round(tempF)}°F`;
}

function fmtTempShort(tempF) {
  if (units === "metric") {
    return `${Math.round(((tempF - 32) * 5) / 9)}°`;
  }
  return `${Math.round(tempF)}°`;
}

function fmtWind(windMph) {
  if (units === "metric") {
    return `${Math.round(windMph * 1.60934)} km/h`;
  }
  return `${Math.round(windMph)} mph`;
}

function fmtDist(miles) {
  if (units === "metric") {
    return `${(miles * 1.60934).toFixed(1)} km`;
  }
  return `${miles.toFixed(1)} mi`;
}

function fmtDriveTime(minutes) {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return "";
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const hrs = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
}

function syncUnitLabels() {
  if (elements.btnUnits) {
    elements.btnUnits.textContent = units === "metric" ? "°C / km/h" : "°F / mph";
  }
  syncCustomVibeUI();
}

function syncCustomVibeUI() {
  const c = PRESETS.custom;
  if (elements.sliderIdealTemp) elements.sliderIdealTemp.value = String(c.idealTemp);
  if (elements.valIdealTemp) elements.valIdealTemp.textContent = fmtTemp(c.idealTemp);
  if (elements.sliderMaxWind) elements.sliderMaxWind.value = String(c.windMax);
  if (elements.valMaxWind) elements.valMaxWind.textContent = fmtWind(c.windMax);
  if (elements.sliderRainTol) elements.sliderRainTol.value = String(c.rainLevel || 3);
  if (elements.valRainTol) elements.valRainTol.textContent = LEVEL_LABELS[(c.rainLevel || 3) - 1] || "Medium";
  if (elements.sliderCloudPref) elements.sliderCloudPref.value = String(c.cloudLevel || 3);
  if (elements.valCloudPref) elements.valCloudPref.textContent = LEVEL_LABELS[(c.cloudLevel || 3) - 1] || "Medium";
}

// WMO Weather Interpretation Codes -> label & emoji
const WMO_CODES = {
  0: { label: "Clear sky", icon: "☀️", bonus: 25 },
  1: { label: "Mainly clear", icon: "🌤️", bonus: 20 },
  2: { label: "Partly cloudy", icon: "⛅", bonus: 12 },
  3: { label: "Overcast", icon: "☁️", bonus: -10 },
  45: { label: "Fog", icon: "🌫️", bonus: -15 },
  48: { label: "Rime fog", icon: "🌫️", bonus: -20 },
  51: { label: "Light drizzle", icon: "🌦️", bonus: -20 },
  53: { label: "Drizzle", icon: "🌦️", bonus: -25 },
  55: { label: "Heavy drizzle", icon: "🌧️", bonus: -30 },
  61: { label: "Light rain", icon: "🌧️", bonus: -30 },
  63: { label: "Rain", icon: "🌧️", bonus: -40 },
  65: { label: "Heavy rain", icon: "🌧️", bonus: -50 },
  71: { label: "Light snow", icon: "🌨️", bonus: -25 },
  73: { label: "Snow", icon: "❄️", bonus: -35 },
  75: { label: "Heavy snow", icon: "❄️", bonus: -45 },
  80: { label: "Rain showers", icon: "🌦️", bonus: -25 },
  81: { label: "Moderate showers", icon: "🌧️", bonus: -35 },
  82: { label: "Violent showers", icon: "⛈️", bonus: -50 },
  95: { label: "Thunderstorm", icon: "⛈️", bonus: -55 },
};

function getWmoInfo(code) {
  return WMO_CODES[code] || { label: "Mixed", icon: "🌡️", bonus: 0 };
}

function setStatus(message, isError = false) {
  elements.statusBar.textContent = message;
  elements.statusBar.classList.remove("hidden", "error");
  if (isError) elements.statusBar.classList.add("error");
}

function hideStatus() {
  elements.statusBar.classList.add("hidden");
}

// Haversine distance in miles
function distanceMiles(lat1, lon1, lat2, lon2) {
  const R = 3958.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// 1. Geocode text address -> { name, lat, lon }
async function geocodeAddress(query) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    query
  )}&count=1&language=en&format=json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("Geocoding service unavailable.");
  const data = await res.json();
  if (!data.results || data.results.length === 0) {
    throw new Error(`Could not find "${query}". Try "City, ST" (e.g., Seattle, WA).`);
  }
  const r = data.results[0];
  const label = [r.name, r.admin1, r.country_code].filter(Boolean).join(", ");
  return { name: label, lat: r.latitude, lon: r.longitude };
}

// 2. Find nearby cities/towns anywhere using free CDN GeoNames dataset, with US_PLACES fallback
let cachedCities = null;

async function loadGlobalCities() {
  if (cachedCities) return cachedCities;
  try {
    const res = await fetch("https://cdn.jsdelivr.net/npm/cities.json@1.1.49/cities.json");
    if (!res.ok) throw new Error("CDN unavailable");
    const data = await res.json();
    cachedCities = data.map((c) => [
      c.name,
      c.admin1 || c.country,
      parseFloat(c.lat),
      parseFloat(c.lng),
      c.country,
    ]);
    return cachedCities;
  } catch (err) {
    console.warn("Falling back to bundled US_PLACES:", err);
    return typeof US_PLACES !== "undefined"
      ? US_PLACES.map(([n, s, la, lo]) => [n, s, la, lo, "US"])
      : [];
  }
}

async function fetchNearbyPlaces(lat, lon, radiusMiles) {
  const catalog = await loadGlobalCities();
  const seen = new Set();
  const places = [];

  const latDelta = radiusMiles / 69.0;
  const lonDelta = radiusMiles / (69.172 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));

  for (let i = 0; i < catalog.length; i++) {
    const [name, admin, pLat, pLon] = catalog[i];
    if (Math.abs(pLat - lat) > latDelta || Math.abs(pLon - lon) > lonDelta) continue;
    const dist = distanceMiles(lat, lon, pLat, pLon);
    if (dist < 2 || dist > radiusMiles) continue;

    const key = `${name}|${admin}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    places.push({
      name: admin ? `${name}, ${admin}` : name,
      lat: pLat,
      lon: pLon,
      distance: dist,
      driveMiles: null,
      driveMin: null,
      isRemoteFallback: false,
    });
  }

  // Remote fallback (e.g. Attu Station): if nothing is within the radius,
  // grab the 4 closest towns on Earth instead of showing an empty screen.
  if (places.length === 0) {
    const allSeen = new Set();
    const closest = [];
    for (let i = 0; i < catalog.length; i++) {
      const [name, admin, pLat, pLon] = catalog[i];
      const dist = distanceMiles(lat, lon, pLat, pLon);
      if (dist < 2) continue;
      const key = `${name}|${admin}`.toLowerCase();
      if (allSeen.has(key)) continue;
      allSeen.add(key);
      closest.push({
        name: admin ? `${name}, ${admin}` : name,
        lat: pLat,
        lon: pLon,
        distance: dist,
        driveMiles: null,
        driveMin: null,
        isRemoteFallback: true,
      });
    }
    closest.sort((a, b) => a.distance - b.distance);
    return closest.slice(0, 4);
  }

  places.sort((a, b) => a.distance - b.distance);
  if (places.length > 24) {
    const step = places.length / 24;
    const sampled = [];
    for (let i = 0; i < 24; i++) {
      sampled.push(places[Math.floor(i * step)]);
    }
    return sampled;
  }
  return places;
}

// 2b. Fetch real driving distances & times using free public OSRM Table API
async function enrichWithDriveTimes(origin, places) {
  if (!origin || !places || places.length === 0) return;
  try {
    const coords = [origin, ...places]
      .map((p) => `${p.lon.toFixed(4)},${p.lat.toFixed(4)}`)
      .join(";");
    const destIndices = places.map((_, i) => i + 1).join(";");
    const url = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&destinations=${destIndices}&annotations=duration,distance`;
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    if (data.code !== "Ok" || !data.durations?.[0] || !data.distances?.[0]) return;
    places.forEach((p, idx) => {
      const durSec = data.durations[0][idx];
      const distMeters = data.distances[0][idx];
      if (typeof durSec === "number" && Number.isFinite(durSec)) {
        p.driveMin = durSec / 60;
      }
      if (typeof distMeters === "number" && Number.isFinite(distMeters)) {
        p.driveMiles = distMeters / 1609.344;
      }
    });
  } catch (err) {
    console.warn("OSRM drive-time lookup skipped:", err);
  }
}

// 3. Batch fetch weather (current + hourly + 4 days daily + sunrise/sunset)
async function fetchBatchWeather(points) {
  const lats = points.map((p) => p.lat.toFixed(4)).join(",");
  const lons = points.map((p) => p.lon.toFixed(4)).join(",");

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}` +
    `&current=temperature_2m,apparent_temperature,precipitation_probability,weather_code,cloud_cover,wind_speed_10m` +
    `&hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,cloud_cover,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset` +
    `&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto&forecast_days=4`;

  const res = await fetch(url);
  if (!res.ok) throw new Error("Weather service unavailable.");
  const data = await res.json();
  return Array.isArray(data) ? data : [data];
}

// Format "YYYY-MM-DDTHH:MM" into "7:42 AM"
function formatClockTime(isoDateTime) {
  if (!isoDateTime || !isoDateTime.includes("T")) return "";
  const [hStr, mStr] = isoDateTime.split("T")[1].split(":");
  let h = parseInt(hStr, 10);
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${mStr} ${ampm}`;
}

function formatShortHour(isoDateTime) {
  if (!isoDateTime || !isoDateTime.includes("T")) return "";
  const h = parseInt(isoDateTime.split("T")[1].split(":")[0], 10);
  const ampm = h >= 12 ? "p" : "a";
  return `${h % 12 || 12}${ampm}`;
}

// Extract next 12 hours for the expandable mini-chart
function extractNext12Hours(weatherObj) {
  const times = weatherObj.hourly?.time;
  if (!times || !weatherObj.current?.time) return [];
  const nowStr = weatherObj.current.time.slice(0, 13);
  let startIdx = times.findIndex((t) => t.startsWith(nowStr));
  if (startIdx === -1) startIdx = 0;
  const rows = [];
  for (let i = startIdx; i < Math.min(startIdx + 12, times.length); i++) {
    rows.push({
      label: i === startIdx ? "Now" : formatShortHour(times[i]),
      temp: weatherObj.hourly.temperature_2m[i],
      precip: weatherObj.hourly.precipitation_probability[i] ?? 0,
      clouds: weatherObj.hourly.cloud_cover[i] ?? 0,
      code: weatherObj.hourly.weather_code[i],
    });
  }
  return rows;
}

// Find best upcoming 2-hour window within next 12 hours
function findBest2HrWindow(weatherObj, presetKey) {
  const times = weatherObj.hourly?.time;
  if (!times || !weatherObj.current?.time) return "";
  const nowStr = weatherObj.current.time.slice(0, 13);
  let startIdx = times.findIndex((t) => t.startsWith(nowStr));
  if (startIdx === -1) startIdx = 0;

  let bestScore = -1;
  let bestIdx = startIdx;
  const end = Math.min(startIdx + 11, times.length - 2);
  for (let i = startIdx; i <= end; i++) {
    const s1 = calculateScore({
      temp: weatherObj.hourly.temperature_2m[i],
      precip: weatherObj.hourly.precipitation_probability[i] ?? 0,
      clouds: weatherObj.hourly.cloud_cover[i] ?? 0,
      wind: weatherObj.hourly.wind_speed_10m[i] ?? 0,
      code: weatherObj.hourly.weather_code[i],
    }, presetKey);
    const s2 = calculateScore({
      temp: weatherObj.hourly.temperature_2m[i + 1],
      precip: weatherObj.hourly.precipitation_probability[i + 1] ?? 0,
      clouds: weatherObj.hourly.cloud_cover[i + 1] ?? 0,
      wind: weatherObj.hourly.wind_speed_10m[i + 1] ?? 0,
      code: weatherObj.hourly.weather_code[i + 1],
    }, presetKey);
    const avg = (s1 + s2) / 2;
    if (avg > bestScore) {
      bestScore = avg;
      bestIdx = i;
    }
  }
  return `${formatClockTime(times[bestIdx])}–${formatClockTime(times[bestIdx + 2] || times[bestIdx + 1])}`;
}

// Pick the right forecast snapshot based on the "When" dropdown
function pickSnapshot(weatherObj, mode, presetKey) {
  if (mode === "now") {
    return {
      label: "Right now",
      temp: weatherObj.current.temperature_2m,
      feelsLike: weatherObj.current.apparent_temperature ?? weatherObj.current.temperature_2m,
      precip: weatherObj.current.precipitation_probability ?? 0,
      clouds: weatherObj.current.cloud_cover ?? 0,
      wind: weatherObj.current.wind_speed_10m ?? 0,
      code: weatherObj.current.weather_code,
    };
  }

  const times = weatherObj.hourly.time;
  const nowStr = weatherObj.current.time.slice(0, 13);
  let startIdx = times.findIndex((t) => t.startsWith(nowStr));
  if (startIdx === -1) startIdx = 0;

  let candidates = [];
  if (mode === "today") {
    candidates = times.map((_, i) => i).filter((i) => i >= startIdx && i <= startIdx + 12);
  } else {
    candidates = times
      .map((_, i) => i)
      .filter((i) => {
        if (i < startIdx + 16) return false;
        const hour = parseInt(times[i].slice(11, 13), 10);
        return hour >= 12 && hour <= 18;
      });
    if (candidates.length === 0) candidates = [Math.min(startIdx + 24, times.length - 1)];
  }

  let best = null;
  for (const idx of candidates) {
    const snap = {
      label: formatClockTime(times[idx]),
      temp: weatherObj.hourly.temperature_2m[idx],
      feelsLike: weatherObj.hourly.apparent_temperature?.[idx] ?? weatherObj.hourly.temperature_2m[idx],
      precip: weatherObj.hourly.precipitation_probability[idx] ?? 0,
      clouds: weatherObj.hourly.cloud_cover[idx] ?? 0,
      wind: weatherObj.hourly.wind_speed_10m[idx] ?? 0,
      code: weatherObj.hourly.weather_code[idx],
    };
    snap.score = calculateScore(snap, presetKey);
    if (!best || snap.score > best.score) best = snap;
  }
  return best;
}

// 4. Score "Nice Weather" from 0 to 100 using active preset weights
function calculateScore(snap, presetKey = activePreset) {
  const cfg = PRESETS[presetKey] || PRESETS.all;
  let score = 50;
  const wmo = getWmoInfo(snap.code);
  score += wmo.bonus;

  // Clouds (0–100%)
  score += (100 - snap.clouds) * cfg.cloudWeight - 12 * (cfg.cloudWeight / 0.25);

  // Precipitation probability (0–100%)
  score -= snap.precip * cfg.precipWeight;

  // Comfort temperature sweet spot
  const tempDiff = Math.abs(snap.temp - cfg.idealTemp);
  if (tempDiff <= cfg.tempTol) {
    score += 12;
  } else {
    score -= (tempDiff - cfg.tempTol) * 0.7;
  }

  // Wind penalty
  if (snap.wind > cfg.windMax) {
    score -= (snap.wind - cfg.windMax) * cfg.windPenalty;
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}


// Temperature color bucket helper (internal value is always °F)
function getTempMeta(tempF) {
  if (tempF < 40) return { cls: "temp-cold", stroke: "#2563eb", label: "Cold" };
  if (tempF < 55) return { cls: "temp-cool", stroke: "#0284c7", label: "Cool" };
  if (tempF < 70) return { cls: "temp-mild", stroke: "#0f766e", label: "Mild" };
  if (tempF < 82) return { cls: "temp-warm", stroke: "#d97706", label: "Warm" };
  return { cls: "temp-hot", stroke: "#ea580c", label: "Hot" };
}

// Build compact inline SVG sparkline for the 12-hour forecast panel
function buildTempSparkline(hours) {
  if (!hours || hours.length < 2) return "";
  const temps = hours.map((h) => h.temp);
  const minT = Math.min(...temps);
  const maxT = Math.max(...temps);
  const span = Math.max(1, maxT - minT);
  const W = 240;
  const H = 36;
  const padX = 6;
  const padY = 6;

  const pts = hours.map((h, i) => {
    const x = padX + (i / (hours.length - 1)) * (W - padX * 2);
    const y = padY + (1 - (h.temp - minT) / span) * (H - padY * 2);
    return { x, y };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const avgT = temps.reduce((a, b) => a + b, 0) / temps.length;
  const stroke = getTempMeta(avgT).stroke;
  const first = pts[0];
  const last = pts[pts.length - 1];

  return `
    <div class="sparkline-wrap">
      <div class="sparkline-header">
        <span>12-hr temp trend</span>
        <span>Low ${fmtTempShort(minT)} · High ${fmtTempShort(maxT)}</span>
      </div>
      <svg class="sparkline-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        <path d="${linePath}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${first.x.toFixed(1)}" cy="${first.y.toFixed(1)}" r="2.8" fill="${stroke}" />
        <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="2.8" fill="${stroke}" />
      </svg>
    </div>
  `;
}

// Render pulsing skeleton placeholder cards while fetching weather & drive times
function showSkeletonCards(count = 6) {
  if (!elements.listView) return;
  elements.listView.innerHTML = Array.from({ length: count })
    .map(
      () => `
      <div class="skeleton-card" aria-hidden="true">
        <div class="skel-row">
          <div class="skel-line skel-title"></div>
          <div class="skel-line skel-badge"></div>
        </div>
        <div class="skel-line skel-meta"></div>
        <div class="skel-line skel-temp"></div>
        <div class="skel-block skel-info"></div>
        <div class="skel-line skel-stats"></div>
        <div class="skel-days">
          <div class="skel-block skel-day"></div>
          <div class="skel-block skel-day"></div>
          <div class="skel-block skel-day"></div>
        </div>
      </div>`
    )
    .join("");
}


function getIconHaloClass(code) {
  if (code === 0 || code === 1) return "halo-sun";
  if (code === 95) return "halo-storm";
  if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code)) return "halo-rain";
  return "halo-cloud";
}

function buildScoreRingSvg(score) {
  const r = 5.2;
  const circ = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  const dash = (pct * circ).toFixed(2);
  const stroke = score >= 65 ? "#16a34a" : score >= 42 ? "#d97706" : "#64748b";
  return `
    <svg class="score-ring" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="${r}" fill="none" stroke="rgba(15,23,42,0.14)" stroke-width="2.2" />
      <circle cx="8" cy="8" r="${r}" fill="none" stroke="${stroke}" stroke-width="2.2"
        stroke-dasharray="${dash} ${circ.toFixed(2)}" stroke-linecap="round"
        transform="rotate(-90 8 8)" />
    </svg>
  `;
}

function scoreClass(score) {
  if (score >= 65) return "score-good";
  if (score >= 42) return "score-ok";
  return "score-bad";
}

function scoreLabel(score) {
  if (score >= 65) return `${score} · Nice`;
  if (score >= 42) return `${score} · Decent`;
  return `${score} · Rough`;
}

function getShortDay(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("en-US", { weekday: "short" });
}

function extractNext3Days(weatherObj) {
  const d = weatherObj.daily;
  if (!d || !d.time) return [];
  const days = [];
  for (let i = 1; i <= 3 && i < d.time.length; i++) {
    days.push({
      dayName: getShortDay(d.time[i]),
      code: d.weather_code[i],
      high: d.temperature_2m_max[i],
      low: d.temperature_2m_min[i],
      precip: d.precipitation_probability_max[i] ?? 0,
    });
  }
  return days;
}


// === v11 Conditional Fetchers: Air Quality (AQI/UV/Pollen), NWS Alerts & Tides ===
async function fetchBatchAirQuality(points) {
  try {
    const lats = points.map((p) => p.lat.toFixed(4)).join(",");
    const lons = points.map((p) => p.lon.toFixed(4)).join(",");
    const url =
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lats}&longitude=${lons}` +
      `&current=us_aqi,uv_index,alder_pollen,birch_pollen,grass_pollen,ragweed_pollen` +
      `&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) return points.map(() => null);
    const data = await res.json();
    return Array.isArray(data) ? data : [data];
  } catch (err) {
    console.warn("Air quality lookup skipped:", err);
    return points.map(() => null);
  }
}

function summarizeAirQuality(aqObj) {
  if (!aqObj || !aqObj.current) return null;
  const c = aqObj.current;
  const aqi = typeof c.us_aqi === "number" ? Math.round(c.us_aqi) : null;
  const uv = typeof c.uv_index === "number" ? Math.round(c.uv_index) : null;
  const pollenTypes = [
    ["Alder", c.alder_pollen],
    ["Birch", c.birch_pollen],
    ["Grass", c.grass_pollen],
    ["Ragweed", c.ragweed_pollen],
  ].filter(([, val]) => typeof val === "number" && val >= 50);

  let topPollen = null;
  if (pollenTypes.length > 0) {
    pollenTypes.sort((a, b) => b[1] - a[1]);
    topPollen = `${pollenTypes[0][0]} pollen`;
  }

  return { aqi, uv, topPollen };
}

async function fetchNwsAlert(lat, lon) {
  try {
    const url = `https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`;
    const res = await fetch(url, { headers: { Accept: "application/geo+json" } });
    if (!res.ok) return null;
    const data = await res.json();
    const feat = data?.features?.[0];
    if (!feat || !feat.properties) return null;
    const p = feat.properties;
    return {
      event: p.event || "Weather Alert",
      severity: p.severity || "Moderate",
      headline: p.headline || p.description?.slice(0, 220) || "",
    };
  } catch (_) {
    return null;
  }
}

let cachedNoaaStations = null;
async function loadNoaaTideStations() {
  if (cachedNoaaStations) return cachedNoaaStations;
  try {
    const res = await fetch("https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions");
    if (!res.ok) throw new Error("NOAA stations unavailable");
    const data = await res.json();
    cachedNoaaStations = (data.stations || []).filter(
      (s) => typeof s.lat === "number" && typeof s.lng === "number"
    );
    return cachedNoaaStations;
  } catch (err) {
    console.warn("NOAA station metadata skipped:", err);
    cachedNoaaStations = [];
    return cachedNoaaStations;
  }
}

async function fetchNoaaTides(lat, lon) {
  const stations = await loadNoaaTideStations();
  if (!stations || stations.length === 0) return null;

  let nearest = null;
  let bestDist = Infinity;
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    const d = distanceMiles(lat, lon, s.lat, s.lng);
    if (d < bestDist) {
      bestDist = d;
      nearest = s;
    }
  }
  if (!nearest || bestDist > 22) return null;

  try {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, "0");
    const dd = String(today.getDate()).padStart(2, "0");
    const dateStr = `${yyyy}${mm}${dd}`;
    const url =
      `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&application=WhetherApp` +
      `&begin_date=${dateStr}&range=24&datum=MLLW&station=${nearest.id}&time_zone=lst_ldt&units=${units === "metric" ? "metric" : "english"}` +
      `&interval=hilo&format=json`;
    const curveUrl =
      `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&application=WhetherApp` +
      `&begin_date=${dateStr}&range=24&datum=MLLW&station=${nearest.id}&time_zone=lst_ldt&units=${units === "metric" ? "metric" : "english"}` +
      `&interval=h&format=json`;

    const [hiloRes, curveRes] = await Promise.all([fetch(url), fetch(curveUrl)]);
    if (!hiloRes.ok || !curveRes.ok) return null;
    const hiloData = await hiloRes.json();
    const curveData = await curveRes.json();
    if (!curveData.predictions || curveData.predictions.length < 4) return null;

    return {
      source: `NOAA · ${nearest.name}`,
      distMi: bestDist,
      unit: units === "metric" ? "m" : "ft",
      points: curveData.predictions.slice(0, 18).map((p) => ({
        time: p.t.slice(11, 16),
        val: parseFloat(p.v),
      })),
      extremes: (hiloData.predictions || []).slice(0, 4).map((p) => ({
        type: p.type === "H" ? "High" : "Low",
        time: formatClockTime(p.t.replace(" ", "T")),
        val: `${parseFloat(p.v).toFixed(1)} ${units === "metric" ? "m" : "ft"}`,
      })),
    };
  } catch (_) {
    return null;
  }
}

function buildTideSparklineSvg(points) {
  if (!points || points.length < 2) return "";
  const vals = points.map((p) => p.val);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = Math.max(0.2, maxV - minV);
  const W = 240;
  const H = 44;
  const padX = 6;
  const padY = 6;
  const pts = points.map((p, i) => ({
    x: padX + (i / (points.length - 1)) * (W - padX * 2),
    y: padY + (1 - (p.val - minV) / span) * (H - padY * 2),
  }));
  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${H} L${pts[0].x.toFixed(1)},${H} Z`;
  return `
    <svg class="tide-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <path d="${area}" fill="rgba(14, 165, 233, 0.16)" />
      <path d="${line}" fill="none" stroke="#0284c7" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${pts[0].x.toFixed(1)}" cy="${pts[0].y.toFixed(1)}" r="3" fill="#0369a1" />
    </svg>
  `;
}

function buildAlertsHtml(item, safeName) {
  const pills = [];
  let detailBox = "";

  if (item.nwsAlert) {
    const isAdv = /advisory|statement|watch/i.test(item.nwsAlert.event);
    pills.push(
      `<button type="button" class="alert-pill alert-pill-btn ${isAdv ? "alert-nws-advisory" : "alert-nws"}" data-alert-toggle="${safeName}">⚠️ ${item.nwsAlert.event}</button>`
    );
    detailBox = `<div class="alert-detail-box hidden ${isAdv ? "is-advisory" : ""}">${item.nwsAlert.headline}</div>`;
  }
  if (item.aq && typeof item.aq.aqi === "number" && item.aq.aqi > 50) {
    const bad = item.aq.aqi > 100;
    const label = item.aq.aqi > 150 ? "Unhealthy" : bad ? "Sensitive" : "Moderate";
    pills.push(`<span class="alert-pill alert-aqi ${bad ? "aqi-bad" : ""}">😷 AQI ${item.aq.aqi} · ${label}</span>`);
  }
  if (item.aq && typeof item.aq.uv === "number" && item.aq.uv >= 6) {
    pills.push(`<span class="alert-pill alert-uv">☀️ High UV ${item.aq.uv}</span>`);
  }
  if (item.aq && item.aq.topPollen) {
    pills.push(`<span class="alert-pill alert-pollen">🌿 ${item.aq.topPollen}</span>`);
  }

  if (pills.length === 0) return "";
  return `<div class="alerts-row">${pills.join("")}</div>${detailBox}`;
}

function buildDirectionsUrl(origin, dest) {
  const origStr = `${origin.lat.toFixed(4)},${origin.lon.toFixed(4)}`;
  const destStr = `${dest.lat.toFixed(4)},${dest.lon.toFixed(4)}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
    origStr
  )}&destination=${encodeURIComponent(destStr)}`;
}

// Smart "Best Pick" summary banner above the results
function renderBestPickBanner(origin, originSnap, filtered) {
  if (!elements.bestPickBanner) return;
  if (!filtered || filtered.length === 0) {
    elements.bestPickBanner.classList.add("hidden");
    return;
  }
  const top = [...filtered].sort((a, b) => b.snap.score - a.snap.score || a.distance - b.distance)[0];
  if (!top) {
    elements.bestPickBanner.classList.add("hidden");
    return;
  }
  const scoreDiff = top.snap.score - originSnap.score;
  const tempDiffF = top.snap.temp - originSnap.temp;
  const tempDiffDisplay = units === "metric" ? Math.round((tempDiffF * 5) / 9) : Math.round(tempDiffF);
  const unitSym = units === "metric" ? "°C" : "°F";
  const drivePart = top.driveMin !== null
    ? `${fmtDriveTime(top.driveMin)} drive (${fmtDist(top.driveMiles ?? top.distance)})`
    : `${fmtDist(top.distance)} away`;

  const wmo = getWmoInfo(top.snap.code);
  let headline = "";
  if (top.isRemoteFallback) {
    headline = `Whoa, you're way out there! No towns within ${elements.radiusInput.value} mi — nearest civilization is <strong>${top.name}</strong> (${drivePart}). Maybe pack a bag? ${wmo.icon}`;
  } else if (scoreDiff > 0) {
    const tempNote = tempDiffDisplay > 1 ? ` and ${tempDiffDisplay}${unitSym} warmer` : tempDiffDisplay < -1 ? ` and ${Math.abs(tempDiffDisplay)}${unitSym} cooler` : "";
    headline = `Head to <strong>${top.name}</strong> (${drivePart}) — <strong>+${scoreDiff} pts nicer</strong>${tempNote} with ${wmo.label.toLowerCase()} ${wmo.icon}`;
  } else {
    headline = `Staying put looks best! Closest runner-up is <strong>${top.name}</strong> (${drivePart}) — ${fmtTemp(top.snap.temp)}, ${wmo.label.toLowerCase()} ${wmo.icon}`;
  }

  elements.bestPickBanner.innerHTML = `
    <span>${headline}</span>
    <a class="best-pick-link" href="${buildDirectionsUrl(origin, top)}" target="_blank" rel="noopener">Directions ↗</a>
  `;
  elements.bestPickBanner.classList.remove("hidden");
}

// Re-score, filter, sort, and re-render current results without re-fetching
function refreshViews() {
  if (!lastOrigin || !lastOriginSnap) return;

  lastOriginSnap.score = calculateScore(lastOriginSnap, activePreset);
  const originScore = lastOriginSnap.score;

  lastResults.forEach((item) => {
    item.snap.score = calculateScore(item.snap, activePreset);
    if (item.rawWeather) {
      item.bestWindow = findBest2HrWindow(item.rawWeather, activePreset);
    }
  });

  updateHiddenButton();

  let filtered = lastResults.filter((item) => !hiddenPlaces.includes(item.name));

  if (elements.betterOnlyToggle.checked) {
    filtered = filtered.filter((item) => item.snap.score >= originScore + 10);
  }

  const sortMode = elements.sortSelect.value;
  if (sortMode === "distance") {
    filtered.sort((a, b) => (a.driveMin ?? a.distance) - (b.driveMin ?? b.distance));
  } else if (sortMode === "temp") {
    filtered.sort((a, b) => b.snap.temp - a.snap.temp || b.snap.score - a.snap.score);
  } else {
    filtered.sort((a, b) => b.snap.score - a.snap.score || (a.driveMin ?? a.distance) - (b.driveMin ?? b.distance));
  }

  renderBestPickBanner(lastOrigin, lastOriginSnap, filtered);
  renderOrigin(lastOrigin, lastOriginSnap);
  renderList(filtered);
  if (!elements.mapView.classList.contains("hidden")) {
    renderMap(lastOrigin, filtered);
    setTimeout(() => map.invalidateSize(), 100);
  }
}

function renderOrigin(origin, snap) {
  const wmo = getWmoInfo(snap.code);
  const savedHome = loadSavedHome();
  const isSaved = savedHome && savedHome.name === origin.name;

  elements.originCard.innerHTML = `
    <div>
      <strong>Your Start: ${origin.name}</strong>
      <div class="place-meta">${wmo.icon} ${fmtTemp(snap.temp)} · ${wmo.label} · ${snap.clouds}% clouds · ${snap.precip}% precip</div>
    </div>
    <div class="origin-actions">
      <button id="btnSaveHome" type="button" class="btn-save-home">
        ${isSaved ? "★ Saved Home" : "☆ Save as Home"}
      </button>
      <span class="score-badge ${scoreClass(snap.score)}">${scoreLabel(snap.score)}</span>
    </div>
  `;
  elements.originCard.classList.remove("hidden");

  const saveBtn = document.getElementById("btnSaveHome");
  if (saveBtn) {
    saveBtn.addEventListener("click", () => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(origin));
        saveBtn.textContent = "★ Saved Home";
      } catch (_) {}
    });
  }
}

function renderList(results) {
  if (results.length === 0) {
    elements.listView.innerHTML = elements.betterOnlyToggle.checked
      ? `<p class="place-meta">No nearby towns beat your starting score by +10 right now. Try turning off "Better than here" or expanding the radius.</p>`
      : `<p class="place-meta">No nearby towns found within this radius. Try increasing the distance slider.</p>`;
    return;
  }

  elements.listView.innerHTML = results
    .map((item) => {
      const wmo = getWmoInfo(item.snap.code);
      const dirUrl = lastOrigin ? buildDirectionsUrl(lastOrigin, item) : "#";
      const distLabel = item.driveMin !== null
        ? `🚗 ${fmtDriveTime(item.driveMin)} (${fmtDist(item.driveMiles ?? item.distance)})`
        : `${fmtDist(item.distance)} away`;

      const outlookHtml = (item.next3Days || [])
        .map((day) => {
          const dw = getWmoInfo(day.code);
          return `
            <div class="day-pill ${day === item.next3Days[0] ? "day-today-ish" : ""}">
              <span class="day-name">${day.dayName}</span>
              <span class="day-icon" title="${dw.label}">${dw.icon}</span>
              <span class="day-temps"><strong>${fmtTempShort(day.high)}</strong>/${fmtTempShort(day.low)}</span>
              <span class="day-precip">💧${day.precip}%</span>
            </div>
          `;
        })
        .join("");

      const hourlyHtml = (item.next12Hours || [])
        .map((h) => {
          const hw = getWmoInfo(h.code);
          return `
            <div class="hour-col" title="${hw.label} · ${h.clouds}% clouds">
              <span class="hour-time">${h.label}</span>
              <span>${hw.icon}</span>
              <span class="hour-temp">${fmtTempShort(h.temp)}</span>
              <div class="hour-bar-wrap">
                <div class="hour-bar-precip" style="height: ${Math.max(4, h.precip)}%"></div>
              </div>
              <span class="hour-precip">${h.precip}%</span>
            </div>
          `;
        })
        .join("");

      const safeName = item.name.replace(/"/g, "&quot;");
      return `
        <article class="weather-card">
          <div class="card-accent-bar ${scoreClass(item.snap.score)}" aria-hidden="true"></div>
          <div class="card-top">
            <div>
              <h3 class="place-name">
                <a class="place-link" href="${dirUrl}" target="_blank" rel="noopener" title="Open directions in Google Maps">
                  ${item.name} ↗
                </a>
              </h3>
              <div class="place-meta">${distLabel} · ${item.snap.label}</div>
            </div>
            <div class="card-actions">
              <span class="score-badge ${scoreClass(item.snap.score)}">${buildScoreRingSvg(item.snap.score)}${scoreLabel(item.snap.score)}</span>
              <button type="button" class="btn-card-share" data-place="${safeName}" title="Share just this location">↗</button>
              <button type="button" class="btn-dismiss" data-place="${safeName}" title="Hide this location">×</button>
            </div>
          </div>
          ${buildAlertsHtml(item, safeName)}
          <div class="temp-row">
            <span class="weather-icon-halo ${getIconHaloClass(item.snap.code)}"><span class="weather-icon">${wmo.icon}</span></span>
            <div>
              <div class="temp-val ${getTempMeta(item.snap.temp).cls}">${fmtTemp(item.snap.temp)}<span class="temp-pill ${getTempMeta(item.snap.temp).cls}">${getTempMeta(item.snap.temp).label}</span>${
                typeof item.snap.feelsLike === "number" && Math.abs(item.snap.feelsLike - item.snap.temp) >= 4
                  ? `<span class="feels-like-pill">Feels ${fmtTemp(item.snap.feelsLike)}</span>`
                  : ""
              }</div>
              <div class="condition-text">${wmo.label}</div>
            </div>
          </div>
          ${
            item.bestWindow || item.sunrise
              ? `<div class="extra-info">
                  ${item.bestWindow ? `<span>🕒 Best 2-hr window: <strong>${item.bestWindow}</strong></span>` : ""}
                  ${item.sunrise && item.sunset ? `<span>🌅 ${item.sunrise} &nbsp;·&nbsp; 🌇 ${item.sunset}</span>` : ""}
                </div>`
              : ""
          }
          <div class="stats-row">
            <div class="stat-meter">
              <div class="stat-meter-label"><span>☁️</span><span>${item.snap.clouds}%</span></div>
              <div class="stat-track"><div class="stat-fill fill-cloud" style="width:${Math.max(4, Math.min(100, item.snap.clouds))}%"></div></div>
            </div>
            <div class="stat-meter">
              <div class="stat-meter-label"><span>💧</span><span>${item.snap.precip}%</span></div>
              <div class="stat-track"><div class="stat-fill fill-rain" style="width:${Math.max(4, Math.min(100, item.snap.precip))}%"></div></div>
            </div>
            <div class="stat-meter">
              <div class="stat-meter-label"><span>💨</span><span>${fmtWind(item.snap.wind)}</span></div>
              <div class="stat-track"><div class="stat-fill fill-wind" style="width:${Math.max(6, Math.min(100, (item.snap.wind / 30) * 100))}%"></div></div>
            </div>
          </div>
          ${
            hourlyHtml || item.tides
              ? `<div class="card-toggles-row">
                   ${hourlyHtml ? `<button type="button" class="btn-hourly-toggle" data-place="${safeName}">▸ 12-hr forecast</button>` : ""}
                   ${item.tides ? `<button type="button" class="btn-tide-toggle" data-place="${safeName}">🌊 Tides</button>` : ""}
                 </div>
                 ${
                   hourlyHtml
                     ? `<div class="hourly-panel hidden">
                          ${buildTempSparkline(item.next12Hours)}
                          <div class="hourly-strip">${hourlyHtml}</div>
                        </div>`
                     : ""
                 }
                 ${
                   item.tides
                     ? `<div class="tide-panel hidden">
                          <div class="tide-header">
                            <span>🌊 ${item.tides.source}</span>
                            <span>${item.tides.distMi.toFixed(1)} mi away</span>
                          </div>
                          ${buildTideSparklineSvg(item.tides.points)}
                          <div class="tide-extremes">
                            ${item.tides.extremes
                              .map((ex) => `<span class="tide-chip">${ex.type}: ${ex.time} (${ex.val})</span>`)
                              .join("")}
                          </div>
                        </div>`
                     : ""
                 }`
              : ""
          }
          ${outlookHtml ? `<div class="outlook-row">${outlookHtml}</div>` : ""}
        </article>
      `;
    })
    .join("");

  elements.listView.querySelectorAll(".btn-hourly-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = btn.closest(".weather-card");
      const panel = card ? card.querySelector(".hourly-panel") : null;
      if (!panel) return;
      const opening = panel.classList.contains("hidden");
      panel.classList.toggle("hidden", !opening);
      btn.textContent = opening ? "▾ Hide 12-hr forecast" : "▸ 12-hr forecast";
    });
  });

  elements.listView.querySelectorAll(".btn-tide-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = btn.closest(".weather-card");
      const panel = card ? card.querySelector(".tide-panel") : null;
      if (!panel) return;
      const opening = panel.classList.contains("hidden");
      panel.classList.toggle("hidden", !opening);
      btn.textContent = opening ? "🌊 Hide tides" : "🌊 Tides";
    });
  });

  elements.listView.querySelectorAll("[data-alert-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = btn.closest(".weather-card");
      const box = card ? card.querySelector(".alert-detail-box") : null;
      if (!box) return;
      box.classList.toggle("hidden");
    });
  });

  elements.listView.querySelectorAll(".btn-card-share").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = lastResults.find((r) => r.name === btn.dataset.place);
      if (target) shareSinglePlace(target);
    });
  });

  elements.listView.querySelectorAll(".btn-dismiss").forEach((btn) => {
    btn.addEventListener("click", () => {
      dismissPlace(btn.dataset.place);
    });
  });
}

// Live Rain Radar via free RainViewer API
async function loadRainRadar() {
  if (!map) return;
  if (elements.radarToggle && !elements.radarToggle.checked) {
    if (radarLayer) {
      map.removeLayer(radarLayer);
      radarLayer = null;
    }
    if (elements.radarStatus) elements.radarStatus.textContent = "";
    return;
  }

  try {
    const res = await fetch("https://api.rainviewer.com/public/weather-maps.json");
    if (!res.ok) throw new Error("Radar unavailable");
    const data = await res.json();
    const past = data?.radar?.past || [];
    if (past.length === 0) return;
    const latest = past[past.length - 1];
    const host = data.host || "https://tilecache.rainviewer.com";
    const tileUrl = `${host}${latest.path}/256/{z}/{x}/{y}/2/1_1.png`;

    if (radarLayer) {
      map.removeLayer(radarLayer);
    }
    radarLayer = L.tileLayer(tileUrl, {
      opacity: 0.52,
      zIndex: 400,
      maxNativeZoom: 7,
      maxZoom: 19,
      attribution: "Radar &copy; RainViewer",
    }).addTo(map);

    if (elements.radarStatus && latest.time) {
      const dt = new Date(latest.time * 1000);
      elements.radarStatus.textContent = `Radar updated ${dt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
    }
  } catch (err) {
    if (elements.radarStatus) elements.radarStatus.textContent = "Radar temporarily unavailable";
  }
}

function renderMap(origin, results) {
  if (!map) {
    map = L.map("map").setView([origin.lat, origin.lon], 9);
    const esriLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
      {
        attribution: "Tiles &copy; Esri",
        maxZoom: 19,
      }
    );
    esriLayer.on("tileerror", () => {
      if (!esriLayer._switchedToFallback) {
        esriLayer._switchedToFallback = true;
        map.removeLayer(esriLayer);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: "&copy; OpenStreetMap contributors",
          maxZoom: 19,
        }).addTo(map);
      }
    });
    esriLayer.addTo(map);
    markersLayer = L.layerGroup().addTo(map);
    loadRainRadar();
  }

  markersLayer.clearLayers();
  const bounds = [[origin.lat, origin.lon]];

  L.circleMarker([origin.lat, origin.lon], {
    radius: 10,
    color: "#1b2430",
    fillColor: "#2563eb",
    fillOpacity: 0.95,
    weight: 2,
  })
    .bindPopup(`<strong>${origin.name}</strong><br/>Starting location`)
    .addTo(markersLayer);

  results.forEach((item) => {
    const wmo = getWmoInfo(item.snap.code);
    const fill =
      item.snap.score >= 65 ? "#0f766e" : item.snap.score >= 42 ? "#f59e0b" : "#9ca3af";
    const distText = item.driveMin !== null
      ? `${fmtDriveTime(item.driveMin)} · ${fmtDist(item.driveMiles ?? item.distance)}`
      : fmtDist(item.distance);

    L.circleMarker([item.lat, item.lon], {
      radius: 9,
      color: "#ffffff",
      fillColor: fill,
      fillOpacity: 0.9,
      weight: 2,
    })
      .bindPopup(
        `<strong><a href="${buildDirectionsUrl(origin, item)}" target="_blank" rel="noopener">${item.name} ↗</a></strong> (${distText})<br/>` +
          `${wmo.icon} ${fmtTemp(item.snap.temp)} — ${wmo.label}<br/>` +
          `Score: <strong>${item.snap.score}/100</strong>` +
          (item.bestWindow ? `<br/>Best window: ${item.bestWindow}` : "") +
          `<div style="margin-top:4px;font-size:12px;">` +
          (item.next3Days || [])
            .map((d) => `${d.dayName}: ${getWmoInfo(d.code).icon} ${fmtTempShort(d.high)}/${fmtTempShort(d.low)}`)
            .join(" &nbsp;·&nbsp; ") +
          `</div>`
      )
      .addTo(markersLayer);

    bounds.push([item.lat, item.lon]);
  });

  if (bounds.length > 1) {
    map.fitBounds(bounds, { padding: [40, 40] });
  } else {
    map.setView([origin.lat, origin.lon], 10);
  }
}

async function runSearch(originOverride = null) {
  const radius = Number(elements.radiusInput.value);
  const mode = elements.windowSelect.value;

  try {
    showSkeletonCards(6);
    setStatus("Finding location...");
    const origin = originOverride || (await geocodeAddress(elements.locationInput.value.trim()));
    elements.locationInput.value = origin.name;

    setStatus(`Searching for towns within ${radius} miles...`);
    const nearby = await fetchNearbyPlaces(origin.lat, origin.lon, radius);

    if (nearby.length > 0 && nearby[0].isRemoteFallback) {
      setStatus(`Nothing within ${radius} miles — grabbing the 4 closest towns on the map...`);
    } else {
      setStatus(`Checking weather for ${nearby.length + 1} places...`);
    }
    const allPoints = [origin, ...nearby];
    const [weatherBatch, aqBatch] = await Promise.all([
      fetchBatchWeather(allPoints),
      fetchBatchAirQuality(allPoints),
      enrichWithDriveTimes(origin, nearby),
    ]);

    const originSnap = pickSnapshot(weatherBatch[0], mode, activePreset);
    originSnap.score = calculateScore(originSnap, activePreset);

    const results = nearby.map((place, idx) => {
      const w = weatherBatch[idx + 1];
      const aq = summarizeAirQuality(aqBatch[idx + 1]);
      const snap = pickSnapshot(w, mode, activePreset);
      snap.score = calculateScore(snap, activePreset);
      const next3Days = extractNext3Days(w);
      const next12Hours = extractNext12Hours(w);
      const sunrise = w.daily?.sunrise?.[0] ? formatClockTime(w.daily.sunrise[0]) : "";
      const sunset = w.daily?.sunset?.[0] ? formatClockTime(w.daily.sunset[0]) : "";
      const bestWindow = findBest2HrWindow(w, activePreset);
      return { ...place, snap, aq, nwsAlert: null, tides: null, next3Days, next12Hours, sunrise, sunset, bestWindow, rawWeather: w };
    });

    lastOrigin = origin;
    lastOriginSnap = originSnap;
    lastResults = results;

    refreshViews();
    hideStatus();

    // Non-blocking background enrichment for coastal NOAA tides & active NWS alerts
    Promise.allSettled(
      results.map(async (item) => {
        const [alert, tides] = await Promise.all([
          fetchNwsAlert(item.lat, item.lon),
          fetchNoaaTides(item.lat, item.lon),
        ]);
        item.nwsAlert = alert;
        item.tides = tides;
        return Boolean(alert || tides);
      })
    ).then((outcomes) => {
      if (lastResults === results && outcomes.some((o) => o.status === "fulfilled" && o.value)) {
        refreshViews();
      }
    });
  } catch (err) {
    setStatus(err.message || "Something went wrong. Please try again.", true);
  }
}

function loadHiddenPlaces() {
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (_) {
    return [];
  }
}

function saveHiddenPlaces() {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(hiddenPlaces));
  } catch (_) {}
}

function loadSavedSearches() {
  try {
    const raw = localStorage.getItem(SAVED_SEARCHES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (_) {
    return [];
  }
}

function persistSavedSearches() {
  try {
    localStorage.setItem(SAVED_SEARCHES_KEY, JSON.stringify(savedSearches));
  } catch (_) {}
}

function dismissPlace(placeName) {
  if (!hiddenPlaces.includes(placeName)) {
    hiddenPlaces.push(placeName);
    saveHiddenPlaces();
  }
  refreshViews();
}

function updateHiddenButton() {
  const count = hiddenPlaces.length;
  if (elements.hiddenCount) elements.hiddenCount.textContent = String(count);
  if (elements.btnShowHidden) {
    elements.btnShowHidden.classList.toggle("hidden", count === 0);
  }
}

function renderSavedSearches() {
  if (!elements.savedSearchesBar) return;
  if (savedSearches.length === 0) {
    elements.savedSearchesBar.classList.add("hidden");
    return;
  }
  elements.savedSearchesBar.classList.remove("hidden");
  elements.savedSearchesBar.innerHTML =
    `<span class="options-label">Saved:</span>` +
    savedSearches
      .map(
        (s, idx) => `
      <span class="saved-chip">
        <button type="button" class="saved-chip-load" data-idx="${idx}">${s.label}</button>
        <button type="button" class="saved-chip-del" data-idx="${idx}" title="Remove saved search">×</button>
      </span>
    `
      )
      .join("");

  elements.savedSearchesBar.querySelectorAll(".saved-chip-load").forEach((btn) => {
    btn.addEventListener("click", () => {
      const s = savedSearches[Number(btn.dataset.idx)];
      if (!s) return;
      applySearchState(s);
    });
  });

  elements.savedSearchesBar.querySelectorAll(".saved-chip-del").forEach((btn) => {
    btn.addEventListener("click", () => {
      savedSearches.splice(Number(btn.dataset.idx), 1);
      persistSavedSearches();
      renderSavedSearches();
    });
  });
}

function getCurrentSearchState() {
  const locName = lastOrigin ? lastOrigin.name : elements.locationInput.value.trim();
  return {
    label: `${locName.split(",")[0]} · ${elements.radiusInput.value}mi · ${PRESETS[activePreset]?.label || "Balanced"}`,
    loc: locName,
    lat: lastOrigin ? lastOrigin.lat : null,
    lon: lastOrigin ? lastOrigin.lon : null,
    r: Number(elements.radiusInput.value),
    when: elements.windowSelect.value,
    vibe: activePreset,
    better: elements.betterOnlyToggle.checked,
    sort: elements.sortSelect.value,
  };
}

function applySearchState(s) {
  if (s.loc) elements.locationInput.value = s.loc;
  if (s.r) {
    elements.radiusInput.value = String(s.r);
    elements.radiusValue.textContent = String(s.r);
  }
  if (s.when) elements.windowSelect.value = s.when;
  if (s.vibe && PRESETS[s.vibe]) {
    activePreset = s.vibe;
    elements.presetBtns.forEach((b) =>
      b.classList.toggle("active", b.dataset.preset === activePreset)
    );
    if (elements.customVibePanel) {
      elements.customVibePanel.classList.toggle("hidden", activePreset !== "custom");
    }
  }
  if (typeof s.better === "boolean") elements.betterOnlyToggle.checked = s.better;
  if (s.sort) elements.sortSelect.value = s.sort;

  if (typeof s.lat === "number" && typeof s.lon === "number") {
    lastOrigin = { name: s.loc, lat: s.lat, lon: s.lon };
    runSearch(lastOrigin);
  } else if (s.loc) {
    runSearch();
  }
}

function buildPlaceShareUrl(item) {
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("only", item.name);
  url.searchParams.set("olat", item.lat.toFixed(4));
  url.searchParams.set("olon", item.lon.toFixed(4));
  url.searchParams.set("when", elements.windowSelect.value);
  url.searchParams.set("vibe", activePreset);
  if (lastOrigin && typeof lastOrigin.lat === "number" && typeof lastOrigin.lon === "number") {
    url.searchParams.set("loc", lastOrigin.name);
    url.searchParams.set("lat", lastOrigin.lat.toFixed(4));
    url.searchParams.set("lon", lastOrigin.lon.toFixed(4));
  }
  return url.toString();
}

async function shareSinglePlace(item) {
  const shareUrl = buildPlaceShareUrl(item);
  const wmo = getWmoInfo(item.snap.code);
  const shareText = `${item.name}: ${wmo.icon} ${fmtTemp(item.snap.temp)}, ${wmo.label} (${item.snap.score} · ${PRESETS[activePreset]?.label || "Balanced"})`;

  const isHttp = location.protocol === "https:" || location.protocol === "http:";
  if (isHttp && navigator.share) {
    try {
      await navigator.share({ title: `Whether — ${item.name}`, text: shareText, url: shareUrl });
      return;
    } catch (_) {}
  }

  try {
    await navigator.clipboard.writeText(shareUrl);
    setStatus(`Copied share link for ${item.name}!`);
  } catch (_) {
    setStatus(shareUrl);
  }
}

function buildShareUrl() {
  const url = new URL(window.location.href);
  url.search = "";
  const loc = lastOrigin ? lastOrigin.name : elements.locationInput.value.trim();
  if (loc) url.searchParams.set("loc", loc);
  if (lastOrigin && typeof lastOrigin.lat === "number" && typeof lastOrigin.lon === "number") {
    url.searchParams.set("lat", lastOrigin.lat.toFixed(4));
    url.searchParams.set("lon", lastOrigin.lon.toFixed(4));
  }
  url.searchParams.set("r", elements.radiusInput.value);
  url.searchParams.set("when", elements.windowSelect.value);
  url.searchParams.set("vibe", activePreset);
  if (elements.betterOnlyToggle.checked) url.searchParams.set("better", "1");
  url.searchParams.set("sort", elements.sortSelect.value);
  if (hiddenPlaces.length > 0) {
    url.searchParams.set("hide", hiddenPlaces.join("|"));
  }
  return url.toString();
}

function loadSavedHome() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

// === Events ===
if (elements.btnUnits) {
  elements.btnUnits.addEventListener("click", () => {
    units = units === "imperial" ? "metric" : "imperial";
    saveUnits();
    syncUnitLabels();
    refreshViews();
  });
}

elements.radiusInput.addEventListener("input", () => {
  elements.radiusValue.textContent = elements.radiusInput.value;
});

elements.locationInput.addEventListener("input", () => {
  if (lastOrigin && elements.locationInput.value.trim() !== lastOrigin.name) {
    lastOrigin = null;
  }
});

elements.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const typed = elements.locationInput.value.trim();
  if (typed.toLowerCase() === "my location" && lastOrigin) {
    runSearch(lastOrigin);
  } else {
    runSearch();
  }
});

elements.presetBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    elements.presetBtns.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activePreset = btn.dataset.preset;
    if (elements.customVibePanel) {
      elements.customVibePanel.classList.toggle("hidden", activePreset !== "custom");
    }
    refreshViews();
  });
});

function onCustomSliderChange() {
  const c = PRESETS.custom;
  c.idealTemp = Number(elements.sliderIdealTemp.value);
  c.windMax = Number(elements.sliderMaxWind.value);
  c.rainLevel = Number(elements.sliderRainTol.value);
  c.cloudLevel = Number(elements.sliderCloudPref.value);
  c.precipWeight = RAIN_WEIGHTS[c.rainLevel - 1] ?? 0.45;
  c.cloudWeight = CLOUD_WEIGHTS[c.cloudLevel - 1] ?? 0.25;
  saveCustomVibe();
  syncCustomVibeUI();
  activePreset = "custom";
  elements.presetBtns.forEach((b) => b.classList.toggle("active", b.dataset.preset === "custom"));
  refreshViews();
}

[elements.sliderIdealTemp, elements.sliderMaxWind, elements.sliderRainTol, elements.sliderCloudPref].forEach((el) => {
  if (el) el.addEventListener("input", onCustomSliderChange);
});

elements.betterOnlyToggle.addEventListener("change", refreshViews);
elements.sortSelect.addEventListener("change", refreshViews);

if (elements.radarToggle) {
  elements.radarToggle.addEventListener("change", loadRainRadar);
}

elements.btnGeo.addEventListener("click", () => {
  if (!navigator.geolocation) {
    setStatus("Geolocation is not supported by your browser.", true);
    return;
  }
  setStatus("Getting your GPS coordinates...");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const gpsOrigin = {
        name: "My Location",
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
      };
      lastOrigin = gpsOrigin;
      runSearch(gpsOrigin);
    },
    () => {
      setStatus("Location permission denied. Type a city or address instead.", true);
    }
  );
});

elements.btnList.addEventListener("click", () => {
  elements.btnList.classList.add("active");
  elements.btnMap.classList.remove("active");
  elements.listView.classList.remove("hidden");
  elements.mapView.classList.add("hidden");
});

elements.btnMap.addEventListener("click", () => {
  elements.btnMap.classList.add("active");
  elements.btnList.classList.remove("active");
  elements.mapView.classList.remove("hidden");
  elements.listView.classList.add("hidden");
  if (lastOrigin) {
    refreshViews();
    setTimeout(() => map.invalidateSize(), 100);
  }
});

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

if (elements.btnShowHidden) {
  elements.btnShowHidden.addEventListener("click", () => {
    hiddenPlaces = [];
    saveHiddenPlaces();
    refreshViews();
  });
}

if (elements.btnSaveSearch) {
  elements.btnSaveSearch.addEventListener("click", () => {
    const state = getCurrentSearchState();
    if (!state.loc) {
      setStatus("Search for a location first, then save it.", true);
      return;
    }
    savedSearches.unshift(state);
    savedSearches = savedSearches.slice(0, 6);
    persistSavedSearches();
    renderSavedSearches();
    setStatus(`Saved "${state.label}".`);
  });
}

if (elements.btnShare) {
  elements.btnShare.addEventListener("click", async () => {
    const shareUrl = buildShareUrl();
    const topPick = lastResults.find((item) => !hiddenPlaces.includes(item.name));
    const shareText = topPick
      ? `Nice weather near ${lastOrigin?.name || "here"}: ${topPick.name} (${topPick.snap.score} · ${fmtTemp(topPick.snap.temp)})`
      : "Check out this Whether weather search!";

    const isHttp = location.protocol === "https:" || location.protocol === "http:";
    if (isHttp && navigator.share) {
      try {
        await navigator.share({ title: "Whether", text: shareText, url: shareUrl });
        return;
      } catch (_) {}
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      setStatus("Shareable link copied to clipboard!");
    } catch (_) {
      setStatus(shareUrl);
    }
  });
}

// Initialize UI on load
syncUnitLabels();
renderSavedSearches();
updateHiddenButton();

async function runSinglePlaceSearch(placeName, lat, lon, mode, vibe, originOpt = null) {
  try {
    setStatus(`Loading weather for ${placeName}...`);
    const points = originOpt ? [originOpt, { name: placeName, lat, lon }] : [{ name: placeName, lat, lon }];
    const singleTarget = { name: placeName, lat, lon, distance: 0, driveMiles: null, driveMin: null };
    const [batch] = await Promise.all([
      fetchBatchWeather(points),
      originOpt ? enrichWithDriveTimes(originOpt, [singleTarget]) : Promise.resolve(),
    ]);
    const w = originOpt ? batch[1] : batch[0];

    const snap = pickSnapshot(w, mode, vibe);
    snap.score = calculateScore(snap, vibe);
    const next3Days = extractNext3Days(w);
    const next12Hours = extractNext12Hours(w);
    const sunrise = w.daily?.sunrise?.[0] ? formatClockTime(w.daily.sunrise[0]) : "";
    const sunset = w.daily?.sunset?.[0] ? formatClockTime(w.daily.sunset[0]) : "";
    const bestWindow = findBest2HrWindow(w, vibe);

    const dist = originOpt ? distanceMiles(originOpt.lat, originOpt.lon, lat, lon) : 0;
    const singleItem = {
      ...singleTarget,
      distance: dist,
      snap,
      next3Days,
      next12Hours,
      sunrise,
      sunset,
      bestWindow,
      rawWeather: w,
    };

    if (originOpt) {
      const oSnap = pickSnapshot(batch[0], mode, vibe);
      oSnap.score = calculateScore(oSnap, vibe);
      lastOrigin = originOpt;
      lastOriginSnap = oSnap;
    } else {
      lastOrigin = { name: placeName, lat, lon };
      lastOriginSnap = snap;
    }
    lastResults = [singleItem];
    elements.locationInput.value = lastOrigin.name;
    elements.windowSelect.value = mode;
    if (PRESETS[vibe]) {
      activePreset = vibe;
      elements.presetBtns.forEach((b) => b.classList.toggle("active", b.dataset.preset === activePreset));
    }

    renderBestPickBanner(lastOrigin, lastOriginSnap, [singleItem]);
    renderOrigin(lastOrigin, lastOriginSnap);
    renderList([singleItem]);
    if (!elements.mapView.classList.contains("hidden")) {
      renderMap(lastOrigin, [singleItem]);
      setTimeout(() => map.invalidateSize(), 100);
    }
    hideStatus();
  } catch (err) {
    setStatus(err.message || "Could not load shared location.", true);
  }
}

// Check URL query parameters first (shared link), otherwise auto-load saved home
const params = new URLSearchParams(window.location.search);
if (params.has("only") && params.has("olat") && params.has("olon")) {
  const onlyName = params.get("only");
  const olat = parseFloat(params.get("olat"));
  const olon = parseFloat(params.get("olon"));
  const mode = params.get("when") || "now";
  const vibe = params.get("vibe") || "all";
  let originOpt = null;
  if (params.has("loc") && params.has("lat") && params.has("lon")) {
    const lLat = parseFloat(params.get("lat"));
    const lLon = parseFloat(params.get("lon"));
    if (Number.isFinite(lLat) && Number.isFinite(lLon)) {
      originOpt = { name: params.get("loc"), lat: lLat, lon: lLon };
    }
  }
  runSinglePlaceSearch(onlyName, olat, olon, mode, vibe, originOpt);
} else if (params.has("loc")) {
  const hideParam = params.get("hide");
  if (hideParam) {
    hiddenPlaces = hideParam.split("|").filter(Boolean);
    saveHiddenPlaces();
    updateHiddenButton();
  }
  const latParam = params.get("lat");
  const lonParam = params.get("lon");
  const parsedLat = latParam !== null ? parseFloat(latParam) : null;
  const parsedLon = lonParam !== null ? parseFloat(lonParam) : null;
  applySearchState({
    loc: params.get("loc"),
    lat: Number.isFinite(parsedLat) ? parsedLat : null,
    lon: Number.isFinite(parsedLon) ? parsedLon : null,
    r: Number(params.get("r")) || 50,
    when: params.get("when") || "now",
    vibe: params.get("vibe") || "all",
    better: params.get("better") === "1",
    sort: params.get("sort") || "score",
  });
} else {
  const saved = loadSavedHome();
  if (saved && saved.name && typeof saved.lat === "number") {
    elements.locationInput.value = saved.name;
    lastOrigin = saved;
    runSearch(saved);
  }
}
