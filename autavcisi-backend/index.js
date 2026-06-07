const express = require('express');
const cors = require('cors');
const NodeCache = require('node-cache');
const { scrapeAutoScout } = require('./scrapers/autoscout');
const { scrapeMobileDE } = require('./scrapers/mobilede');

const app = express();
const cache = new NodeCache({ stdTTL: 1800 }); // 30 dk cache

app.use(cors());
app.use(express.json());

// ── HEALTH CHECK ─────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'AutoAvcısı Backend', version: '1.0.0' });
});

// ── ANA ARAMA ENDPOINT ───────────────────────────────────
app.get('/search', async (req, res) => {
  const {
    brand,
    model,
    variant,
    engine,
    minPrice,
    maxPrice,
    minYear,
    maxYear,
    fuels,       // comma-separated: benzin,dizel
    bodies,      // comma-separated: hatchback,sedan
    blacklist,   // comma-separated kelimeler
    platforms,   // comma-separated: autoscout,mobilede
  } = req.query;

  if (!brand) {
    return res.status(400).json({ error: 'brand zorunlu' });
  }

  // Cache key
  const cacheKey = JSON.stringify(req.query);
  const cached = cache.get(cacheKey);
  if (cached) {
    return res.json({ ...cached, fromCache: true });
  }

  const searchConfig = {
    brand,
    model: model || '',
    variant: variant || '',
    engine: engine || '',
    minPrice: parseInt(minPrice) || 0,
    maxPrice: parseInt(maxPrice) || 999999,
    minYear: parseInt(minYear) || 1990,
    maxYear: parseInt(maxYear) || 2025,
    fuels: fuels ? fuels.split(',') : [],
    bodies: bodies ? bodies.split(',') : [],
    blacklist: blacklist ? blacklist.split(',').map(w => w.trim().toLowerCase()) : [],
    targetPlatforms: platforms ? platforms.split(',') : ['autoscout', 'mobilede'],
  };

  const results = [];
  const errors = [];

  // Paralel scraping
  const tasks = [];

  if (searchConfig.targetPlatforms.includes('autoscout')) {
    tasks.push(
      scrapeAutoScout(searchConfig)
        .then(r => results.push(...r))
        .catch(e => errors.push({ platform: 'autoscout', error: e.message }))
    );
  }

  if (searchConfig.targetPlatforms.includes('mobilede')) {
    tasks.push(
      scrapeMobileDE(searchConfig)
        .then(r => results.push(...r))
        .catch(e => errors.push({ platform: 'mobilede', error: e.message }))
    );
  }

  await Promise.all(tasks);

  // Flag & filtrele
  const processed = results.map(listing => {
    const textToCheck = `${listing.title} ${listing.description || ''}`.toLowerCase();
    const flagReasons = searchConfig.blacklist.filter(w => textToCheck.includes(w));
    return {
      ...listing,
      flagged: flagReasons.length > 0,
      flagReasons,
    };
  });

  // Fiyata göre sırala
  processed.sort((a, b) => (a.price || 999999) - (b.price || 999999));

  const response = {
    listings: processed,
    total: processed.length,
    flagged: processed.filter(l => l.flagged).length,
    platforms: searchConfig.targetPlatforms,
    errors,
    searchedAt: new Date().toISOString(),
  };

  cache.set(cacheKey, response);
  res.json(response);
});

// ── TEK İLAN DETAY ───────────────────────────────────────
app.get('/listing', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'url zorunlu' });
  res.json({ url, message: 'Detay sayfası yakında' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`AutoAvcısı Backend çalışıyor: http://localhost:${PORT}`);
});
