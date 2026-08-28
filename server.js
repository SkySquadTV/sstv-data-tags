const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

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
let dataCache = {};
let lastFetchTime = {};

// Fetch Live Flight Data
app.get('/api/flights', async (req, res) => {
  const { lat, lon, dist } = req.query;
  const cacheKey = `${lat}_${lon}_${dist}`;
  const now = Date.now();

  // Return cached data if last request was under 3.5 seconds ago
  if (dataCache[cacheKey] && (now - (lastFetchTime[cacheKey] || 0) < 3500)) {
    return res.json(dataCache[cacheKey]);
  }

  try {
    // Abort controller prevents hanging requests if the API drops connections
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000); // 4s timeout

    const response = await fetch(`https://api.adsb.lol/v2/lat/${lat}/lon/${lon}/dist/${dist}`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'SSTV-Data-Tags-Overlay/1.0 (Contact: skysquadtv)',
        'Accept': 'application/json',
        'Connection': 'keep-alive'
      }
    });

    clearTimeout(timeout);

    // Handle rate-limiting (429) gracefully
    if (response.status === 429) {
      console.warn("API Rate Limited (429). Serving cached data.");
      if (dataCache[cacheKey]) return res.json(dataCache[cacheKey]);
    }

    if (!response.ok) throw new Error(`Status ${response.status}`);
    
    const data = await response.json();
    
    // Update cache
    dataCache[cacheKey] = data;
    lastFetchTime[cacheKey] = now;

    return res.json(data);

  } catch (err) {
    // Handles network drops, timeouts ("fetch failed"), and HTTP errors
    console.warn(`Backend fetch warning (${err.message}). Attempting cache recovery...`);
    
    if (dataCache[cacheKey]) {
      // Return existing aircraft data smoothly without failing OBS overlay
      return res.json(dataCache[cacheKey]);
    }

    // Return empty payload structure if no cache exists yet to prevent frontend JS crashes
    res.status(200).json({ ac: [] });
  }
});

// Proxy endpoint for Route Lookup
app.post('/api/routeset', async (req, res) => {
  try {
    const response = await fetch('https://api.adsb.lol/api/0/routeset', {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'User-Agent': 'SSTV-Data-Tags-Overlay/1.0'
      },
      body: JSON.stringify(req.body)
    });

    if (!response.ok) return res.json([]);
    const data = await response.json();
    res.json(data);
  } catch (err) {
    console.error("Route error:", err.message);
    res.json([]);
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
