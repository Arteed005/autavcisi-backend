const axios = require('axios');
const cheerio = require('cheerio');

const SCRAPER_KEY = process.env.SCRAPER_API_KEY || '';

async function fetchPage(url) {
  const scraperUrl = `https://api.scraperapi.com/?api_key=${SCRAPER_KEY}&url=${encodeURIComponent(url)}&country_code=de&render=false`;
  const res = await axios.get(scraperUrl, { timeout: 60000 });
  return res.data;
}

// Mobile.de marka ID'leri
const MAKE_IDS = {
  'Volkswagen': '25200', 'BMW': '3500', 'Mercedes-Benz': '17200',
  'Audi': '1900', 'Toyota': '24100', 'Ford': '9000',
  'Hyundai': '11600', 'Kia': '12600', 'Škoda': '22900',
  'Renault': '21000', 'Peugeot': '19400', 'SEAT': '22200',
  'Opel': '18700', 'Citroën': '5600', 'Dacia': '6100',
  'Mazda': '16600', 'Nissan': '18300', 'Fiat': '8600',
  'Volvo': '25400', 'Tesla': '23600', 'Porsche': '20100',
  'Land Rover': '13900', 'Jeep': '12100', 'Honda': '11000',
  'Mitsubishi': '17600', 'Subaru': '23000', 'Suzuki': '23100',
  'MINI': '17400', 'Alfa Romeo': '600', 'Lexus': '14300',
  'Cupra': '94', 'DS': '97', 'Smart': '23200', 'MG': '114',
};

function buildMobileDeUrl(config) {
  const makeId = MAKE_IDS[config.brand] || '';
  const params = new URLSearchParams({
    isSearchRequest: 'true',
    scopeId: 'C',
    sortField: 'PRICE',
    sortOrder: 'ASCENDING',
    pageNumber: '1',
    pageSize: '20',
  });

  if (makeId) params.set('makeModelVariant1.makeId', makeId);
  if (config.model) params.set('makeModelVariant1.modelDescription', config.model);
  if (config.minPrice > 0) params.set('minPrice', config.minPrice);
  if (config.maxPrice < 999999) params.set('maxPrice', config.maxPrice);
  if (config.minYear > 1990) params.set('minFirstRegistrationDate', `${config.minYear}-01-01`);
  if (config.maxYear < 2025) params.set('maxFirstRegistrationDate', `${config.maxYear}-12-31`);

  const fuelMap = { 'benzin': 'PETROL', 'dizel': 'DIESEL', 'elektrik': 'ELECTRICITY', 'hybrid': 'HYBRID', 'lpg': 'LPG' };
  config.fuels.forEach(f => { const c = fuelMap[f]; if (c) params.append('fuel', c); });

  const bodyMap = { 'hatchback': 'SMALL_CAR', 'sedan': 'SEDAN', 'kombi': 'ESTATE_CAR', 'suv': 'SUV', 'coupe': 'COUPE', 'cabrio': 'CONVERTIBLE', 'van': 'MINIBUS', 'pickup': 'PICKUP' };
  config.bodies.forEach(b => { const c = bodyMap[b]; if (c) params.append('category', c); });

  return `https://suchen.mobile.de/fahrzeuge/search.html?${params.toString()}`;
}

async function scrapeMobileDE(config) {
  const url = buildMobileDeUrl(config);
  console.log(`[Mobile.de] URL: ${url}`);

  const html = await fetchPage(url);
  const $ = cheerio.load(html);
  const listings = [];

  // JSON-LD veya window.__INITIAL_STATE__ dene
  let parsed = false;

  // window.__SEARCH_RESULT__ veya benzeri
  const scriptTags = $('script:not([src])').map((_, el) => $(el).html()).get();
  for (const script of scriptTags) {
    if (script.includes('"items"') || script.includes('"listings"') || script.includes('"price"')) {
      try {
        const match = script.match(/\{.*\}/s);
        if (match) {
          const data = JSON.parse(match[0]);
          const items = findItems(data);
          if (items.length > 0) {
            console.log(`[Mobile.de] JSON'dan ${items.length} ilan`);
            items.forEach((item, i) => {
              const make = item.make?.displayName || item.make || '';
              if (make && config.brand && make.toLowerCase() !== config.brand.toLowerCase()) return;
              listings.push(parseItem(item, i));
            });
            parsed = true;
            break;
          }
        }
      } catch (e) {}
    }
  }

  // HTML fallback
  if (!parsed) {
    console.log('[Mobile.de] HTML parse...');
    const selectors = ['[data-testid="result-item"]', '.result-item', 'article', '.cBox-body--resultitem'];
    let cards = $();
    for (const sel of selectors) { cards = $(sel); if (cards.length > 0) break; }

    console.log(`[Mobile.de] ${cards.length} HTML kart`);

    cards.each((i, el) => {
      if (i >= 20) return;
      try {
        const card = $(el);
        let itemUrl = card.find('a[href*="/fahrzeuge/"], a[href*="/auto/"]').first().attr('href') || card.find('a').first().attr('href') || '';
        if (itemUrl && !itemUrl.startsWith('http')) itemUrl = 'https://suchen.mobile.de' + itemUrl;
        if (!itemUrl) return;

        const title = card.find('h2, h3, [class*="title"]').first().text().trim();
        if (title && config.brand && !title.toLowerCase().includes(config.brand.toLowerCase())) return;

        const allText = card.text();
        const priceText = card.find('[class*="price"]').first().text().trim();
        const price = parsePrice(priceText || allText);
        const yearMatch = allText.match(/\b(19|20)\d{2}\b/);
        const kmMatch = allText.match(/([\d.,]+)\s*km/i);

        listings.push({
          id: `md_${i}_${Date.now()}`,
          platform: 'mobilede',
          platformLabel: 'Mobile.de',
          url: itemUrl,
          title: title || 'Başlık yok',
          price,
          year: yearMatch ? parseInt(yearMatch[0]) : null,
          km: kmMatch ? kmMatch[0] : null,
          location: card.find('[class*="location"], [class*="city"]').first().text().trim() || null,
          description: allText.substring(0, 200),
          image: card.find('img').first().attr('src') || null,
        });
      } catch (e) {}
    });
  }

  console.log(`[Mobile.de] ${listings.length} ilan döndürülüyor`);
  return listings;
}

function parseItem(item, i) {
  return {
    id: `md_json_${i}_${Date.now()}`,
    platform: 'mobilede',
    platformLabel: 'Mobile.de',
    url: item.relativeUrl ? `https://suchen.mobile.de${item.relativeUrl}` : (item.url || ''),
    title: item.description || `${item.make?.displayName || ''} ${item.model?.displayName || ''}`.trim(),
    price: item.price?.grossAmount || item.price?.amount || parsePrice(String(item.price || '')),
    year: item.firstRegistration?.year || item.constructionYear || null,
    km: item.mileage?.value ? `${item.mileage.value.toLocaleString('de-DE')} km` : null,
    location: item.seller?.address?.city || null,
    description: item.description || '',
    image: item.images?.[0]?.uri || item.previewImageUrl || null,
  };
}

function findItems(obj, depth = 0) {
  if (depth > 5 || !obj) return [];
  if (Array.isArray(obj) && obj.length > 0 && (obj[0]?.price || obj[0]?.make || obj[0]?.description)) return obj;
  if (typeof obj === 'object') {
    for (const key of ['items', 'listings', 'results', 'ads', 'vehicles', 'searchResults']) {
      if (Array.isArray(obj[key]) && obj[key].length > 0) return obj[key];
    }
    for (const v of Object.values(obj)) {
      const found = findItems(v, depth + 1);
      if (found.length > 0) return found;
    }
  }
  return [];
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

module.exports = { scrapeMobileDE };
