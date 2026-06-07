const axios = require('axios');
const cheerio = require('cheerio');

const SCRAPER_KEY = process.env.SCRAPER_API_KEY || '';

// ScraperAPI üzerinden fetch
async function fetchPage(url) {
  const scraperUrl = `https://api.scraperapi.com/?api_key=${SCRAPER_KEY}&url=${encodeURIComponent(url)}&country_code=de&render=false`;
  const res = await axios.get(scraperUrl, {
    timeout: 60000,
    headers: { 'Accept-Encoding': 'gzip' }
  });
  return res.data;
}

// AutoScout24 marka slug'ları
const BRAND_SLUGS = {
  'Volkswagen': 'volkswagen', 'BMW': 'bmw', 'Mercedes-Benz': 'mercedes-benz',
  'Audi': 'audi', 'Toyota': 'toyota', 'Ford': 'ford', 'Hyundai': 'hyundai',
  'Kia': 'kia', 'Škoda': 'skoda', 'Renault': 'renault', 'Peugeot': 'peugeot',
  'SEAT': 'seat', 'Opel': 'opel', 'Citroën': 'citroen', 'Dacia': 'dacia',
  'Mazda': 'mazda', 'Nissan': 'nissan', 'Fiat': 'fiat', 'Volvo': 'volvo',
  'Tesla': 'tesla', 'Porsche': 'porsche', 'Land Rover': 'land-rover',
  'Jeep': 'jeep', 'Honda': 'honda', 'Mitsubishi': 'mitsubishi',
  'Subaru': 'subaru', 'Suzuki': 'suzuki', 'MINI': 'mini',
  'Alfa Romeo': 'alfa-romeo', 'Lexus': 'lexus', 'Cupra': 'cupra',
  'DS': 'ds', 'MG': 'mg', 'Smart': 'smart',
};

// AutoScout24 model slug'ları (en yaygınlar)
const MODEL_SLUGS = {
  'Golf': 'golf', '3 Serisi': '3er', '5 Serisi': '5er', '1 Serisi': '1er',
  'C Serisi': 'c-klasse', 'E Serisi': 'e-klasse', 'A Serisi': 'a-klasse',
  'A3': 'a3', 'A4': 'a4', 'A6': 'a6', 'Q5': 'q5', 'Q3': 'q3',
  'Polo': 'polo', 'Passat': 'passat', 'Tiguan': 'tiguan',
  'Corolla': 'corolla', 'Yaris': 'yaris', 'RAV4': 'rav4',
  'Focus': 'focus', 'Fiesta': 'fiesta', 'Kuga': 'kuga',
  'i30': 'i30', 'Tucson': 'tucson', 'Ceed': 'ceed', 'Sportage': 'sportage',
  'Octavia': 'octavia', 'Fabia': 'fabia', 'Kodiaq': 'kodiaq',
  'Clio': 'clio', 'Megane': 'megane', 'Captur': 'captur',
  '208': '208', '308': '308', '2008': '2008', '3008': '3008',
  'Leon': 'leon', 'Ibiza': 'ibiza', 'Ateca': 'ateca',
  'Astra': 'astra', 'Corsa': 'corsa', 'Mokka': 'mokka',
  'C3': 'c3', 'C4': 'c4', 'C5 Aircross': 'c5-aircross',
  'Sandero': 'sandero', 'Duster': 'duster',
  'X3': 'x3', 'X5': 'x5', 'GLC': 'glc', 'GLE': 'gle',
  'Model 3': 'model-3', 'Model Y': 'model-y',
  '3': 'mazda3', 'CX-5': 'cx-5', 'MX-5': 'mx-5',
  'Qashqai': 'qashqai', 'Juke': 'juke',
  'XC60': 'xc60', 'XC40': 'xc40',
  'Cayenne': 'cayenne', '911': '911',
};

function buildAutoScoutUrl(config) {
  const brandSlug = BRAND_SLUGS[config.brand] || config.brand.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
  const modelSlug = MODEL_SLUGS[config.model] || config.model.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');

  let path = `/lst/${brandSlug}`;
  if (modelSlug && config.model) path += `/${modelSlug}`;

  const params = new URLSearchParams({
    sort: 'price',
    desc: '0',
    size: '20',
    page: '1',
  });

  if (config.minPrice > 0) params.set('pricefrom', config.minPrice);
  if (config.maxPrice < 999999) params.set('priceto', config.maxPrice);
  if (config.minYear > 1990) params.set('fregfrom', config.minYear);
  if (config.maxYear < 2025) params.set('fregto', config.maxYear);

  const fuelMap = { 'benzin': 'B', 'dizel': 'D', 'elektrik': 'E', 'hybrid': 'H', 'phev': 'M', 'lpg': 'L' };
  const fuelCodes = config.fuels.map(f => fuelMap[f]).filter(Boolean);
  if (fuelCodes.length) params.set('fuel', fuelCodes.join(','));

  const bodyMap = { 'hatchback': '1', 'sedan': '2', 'kombi': '3', 'suv': '4', 'coupe': '5', 'cabrio': '6', 'van': '8', 'pickup': '9' };
  const bodyCodes = config.bodies.map(b => bodyMap[b]).filter(Boolean);
  if (bodyCodes.length) params.set('body', bodyCodes.join(','));

  return `https://www.autoscout24.com${path}?${params.toString()}`;
}

async function scrapeAutoScout(config) {
  const url = buildAutoScoutUrl(config);
  console.log(`[AutoScout] URL: ${url}`);

  const html = await fetchPage(url);
  const $ = cheerio.load(html);
  const listings = [];

  // __NEXT_DATA__ JSON'dan çek
  const nextDataEl = $('#__NEXT_DATA__');
  if (nextDataEl.length) {
    try {
      const json = JSON.parse(nextDataEl.html());
      const rawListings = json?.props?.pageProps?.listings || [];

      console.log(`[AutoScout] ${rawListings.length} ilan bulundu (JSON)`);

      rawListings.forEach((item, i) => {
        const price = item.prices?.public?.priceRaw || item.price || null;
        const year = item.firstRegistration?.year || null;
        const km = item.mileage ? `${item.mileage.toLocaleString('de-DE')} km` : null;
        const make = item.make || '';
        const model = item.model || '';
        const version = item.version || '';

        // Marka filtresi
        if (make && config.brand && make.toLowerCase() !== config.brand.toLowerCase()) return;

        listings.push({
          id: `as_${i}_${Date.now()}`,
          platform: 'autoscout24',
          platformLabel: 'AutoScout24',
          url: item.url ? `https://www.autoscout24.com${item.url}` : `https://www.autoscout24.com/offers/${item.id || ''}`,
          title: `${make} ${model} ${version}`.trim(),
          price: typeof price === 'number' ? price : parsePrice(String(price || '')),
          year,
          km,
          location: item.location?.countryCode ? `${item.location.city || ''}, ${item.location.countryCode}`.trim().replace(/^,\s*/, '') : null,
          description: `${make} ${model} ${version}`,
          image: item.images?.[0]?.url || null,
        });
      });
    } catch (e) {
      console.error('[AutoScout] JSON parse hatası:', e.message);
    }
  }

  // JSON olmadıysa HTML parse dene
  if (listings.length === 0) {
    console.log('[AutoScout] JSON yok, HTML parse deneniyor...');
    $('article[data-testid="regular-ad"], article').each((i, el) => {
      if (i >= 20) return;
      try {
        const card = $(el);
        const linkEl = card.find('a[href*="/offers/"]').first();
        const itemUrl = linkEl.attr('href') ? `https://www.autoscout24.com${linkEl.attr('href')}` : null;
        if (!itemUrl) return;

        const title = card.find('h2').first().text().trim();
        const allText = card.text();
        const priceText = card.find('[data-testid="price-label"]').first().text().trim();
        const price = parsePrice(priceText || allText);
        const yearMatch = allText.match(/\b(19|20)\d{2}\b/);
        const kmMatch = allText.match(/([\d.,]+)\s*km/i);

        if (title && config.brand && !title.toLowerCase().includes(config.brand.toLowerCase())) return;

        listings.push({
          id: `as_html_${i}`,
          platform: 'autoscout24',
          platformLabel: 'AutoScout24',
          url: itemUrl,
          title: title || 'Başlık yok',
          price,
          year: yearMatch ? parseInt(yearMatch[0]) : null,
          km: kmMatch ? kmMatch[0] : null,
          location: null,
          description: allText.substring(0, 200),
          image: card.find('img').first().attr('src') || null,
        });
      } catch (e) {}
    });
  }

  console.log(`[AutoScout] Toplam ${listings.length} ilan döndürülüyor`);
  return listings;
}

function parsePrice(text) {
  if (!text) return null;
  const cleaned = text.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return null;
  let num = parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
  if (isNaN(num)) num = parseFloat(cleaned.replace(/,/g, ''));
  if (isNaN(num) || num < 100 || num > 999999) return null;
  return Math.round(num);
}

module.exports = { scrapeAutoScout };
