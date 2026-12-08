const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Bristol Airport (EGGD) defaults
const DEFAULT_BRISTOL = {
  lat: 51.382669,
  lon: -2.719090,
  dist: 10
};

app.use(cors());
app.use(express.json());

// Serves static HTML files and image folders from root
app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/bristolradar', (req, res) => {
  res.sendFile(path.join(__dirname, 'bristolradar.html'));
});

// Server-side cache & throttle tracking
const dataCache = {};
const lastFetchTime = {};
const CACHE_TTL_MS = 3500;
const RATE_LIMIT_BACKOFF_MS = 15000;

function parseBoundedNumber(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(num, min), max);
}

// Fetch Live Flight Data
app.get('/api/flights', async (req, res) => {
  const lat = parseBoundedNumber(req.query.lat, DEFAULT_BRISTOL.lat, -90, 90);
  const lon = parseBoundedNumber(req.query.lon, DEFAULT_BRISTOL.lon, -180, 180);
  const dist = parseBoundedNumber(req.query.dist, DEFAULT_BRISTOL.dist, 1, 250);

  const cacheKey = `${lat.toFixed(6)}_${lon.toFixed(6)}_${dist}`;
  const now = Date.now();

  if (dataCache[cacheKey] && (now - (lastFetchTime[cacheKey] || 0) < CACHE_TTL_MS)) {
    return res.json(dataCache[cacheKey]);
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    const url = `https://api.adsb.lol/v2/lat/${lat}/lon/${lon}/dist/${dist}`;
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'SSTV-Data-Tags-Overlay/1.0 (Contact: skysquadtv)',
        'Accept': 'application/json',
        'Connection': 'keep-alive'
      }
    });

    clearTimeout(timeout);

    if (response.status === 429) {
      console.warn('API Rate Limited (429). Backing off for 15s and serving cache.');
      // Push timestamp forward so we wait before hitting adsb.lol again
      lastFetchTime[cacheKey] = now + (RATE_LIMIT_BACKOFF_MS - CACHE_TTL_MS);
      if (dataCache[cacheKey]) return res.json(dataCache[cacheKey]);
      return res.status(200).json({ ac: [] });
    }

    if (!response.ok) {
      throw new Error(`Status ${response.status}`);
    }

    const data = await response.json();
    dataCache[cacheKey] = data;
    lastFetchTime[cacheKey] = now;

    return res.json(data);
  } catch (err) {
    console.warn(`Backend fetch warning (${err.message}). Attempting cache recovery...`);

    if (dataCache[cacheKey]) {
      return res.json(dataCache[cacheKey]);
    }

    return res.status(200).json({ ac: [] });
  }
});

// Proxy endpoint for Route Lookup
app.post('/api/routeset', async (req, res) => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    const response = await fetch('https://api.adsb.lol/api/0/routeset', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'SSTV-Data-Tags-Overlay/1.0 (Contact: skysquadtv)'
      },
      body: JSON.stringify(req.body || {})
    });

    clearTimeout(timeout);

    if (!response.ok) return res.json([]);
    const data = await response.json();
    return res.json(data);
  } catch (err) {
    console.error('Route error:', err.message);
    return res.json([]);
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
