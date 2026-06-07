const axios = require('axios');
const cheerio = require('cheerio');

function buildMobileDeUrl(config) {
  const params = new URLSearchParams();

  params.set('isSearchRequest', 'true');
  params.set('scopeId', 'C');

  // Marka
  if (config.brand) params.set('makeModelVariant1.makeId', getMakeId(config.brand));
  if (config.model) params.set('makeModelVariant1.modelDescription', config.model);

  if (config.minPrice > 0) params.set('minPrice', config.minPrice);
  if (config.maxPrice < 999999) params.set('maxPrice', config.maxPrice);
  if (config.minYear > 1990) params.set('minFirstRegistrationDate', `${config.minYear}-01-01`);
  if (config.maxYear < 2025) params.set('maxFirstRegistrationDate', `${config.maxYear}-12-31`);

  // Yakıt
  const fuelMap = {
    'benzin': 'PETROL',
    'dizel': 'DIESEL',
    'elektrik': 'ELECTRICITY',
    'hybrid': 'HYBRID',
    'lpg': 'LPG',
    'phev': 'HYBRID',
  };
  config.fuels.forEach(f => {
    const code = fuelMap[f.toLowerCase()];
    if (code) params.append('fuel', code);
  });

  // Kasa
  const bodyMap = {
    'hatchback': 'SMALL_CAR',
    'sedan': 'SEDAN',
    'kombi': 'ESTATE_CAR',
    'suv': 'SUV',
    'coupe': 'COUPE',
    'cabrio': 'CONVERTIBLE',
    'van': 'MINIBUS',
    'pickup': 'PICKUP',
    'mpv': 'MINIBUS',
  };
  config.bodies.forEach(b => {
    const code = bodyMap[b.toLowerCase()];
    if (code) params.append('category', code);
  });

  params.set('sortField', 'PRICE');
  params.set('sortOrder', 'ASCENDING');
  params.set('pageNumber', '1');
  params.set('pageSize', '20');

  return `https://www.mobile.de/auto/search?${params.toString()}`;
}

async function scrapeMobileDE(config) {
  const url = buildMobileDeUrl(config);
  console.log(`[Mobile.de] Taranan URL: ${url}`);

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept-Language': 'de-DE,de;q=0.9',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Referer': 'https://www.mobile.de/',
  };

  const response = await axios.get(url, {
    headers,
    timeout: 15000,
  });

  const $ = cheerio.load(response.data);
  const listings = [];

  // Mobile.de listing kartları
  const selectors = [
    '[data-testid="result-item"]',
    '.result-item',
    'article.result-item',
    '.cBox-body--resultitem',
    'li.result-item',
  ];

  let cards = $();
  for (const sel of selectors) {
    cards = $(sel);
    if (cards.length > 0) break;
  }

  if (cards.length === 0) cards = $('article');

  console.log(`[Mobile.de] ${cards.length} kart bulundu`);

  cards.each((i, el) => {
    try {
      const card = $(el);

      // URL
      let itemUrl = card.find('a[href*="/auto/"]').first().attr('href')
        || card.find('a').first().attr('href') || '';
      if (itemUrl && !itemUrl.startsWith('http')) {
        itemUrl = 'https://www.mobile.de' + itemUrl;
      }
      if (!itemUrl) return;

      // Başlık
      const title = card.find('h2, h3, [class*="title"], [data-testid*="title"]').first().text().trim();

      // Fiyat
      const priceText = card.find('[class*="price"], [data-testid*="price"]').first().text().trim();
      const price = parsePrice(priceText);

      // Detaylar
      const allText = card.text();
      let year = null;
      let km = null;

      const yearMatch = allText.match(/\b(19|20)\d{2}\b/);
      if (yearMatch) year = parseInt(yearMatch[0]);

      const kmMatch = allText.match(/([\d.,]+)\s*km/i);
      if (kmMatch) km = kmMatch[0].trim();

      // Konum
      const location = card.find('[class*="location"], [class*="city"]').first().text().trim() || null;

      // Filtreler
      if (price !== null && (price < config.minPrice || price > config.maxPrice)) return;
      if (year && (year < config.minYear || year > config.maxYear)) return;
      if (title && title.toLowerCase().indexOf(config.brand.toLowerCase()) === -1) return;

      listings.push({
        id: `md_${i}_${Date.now()}`,
        platform: 'mobilede',
        platformLabel: 'Mobile.de',
        url: itemUrl,
        title: title || 'Başlık yok',
        price,
        year,
        km,
        location,
        description: allText.substring(0, 200),
        image: card.find('img').first().attr('src') || null,
      });
    } catch (e) {
      // geç
    }
  });

  // Next.js data fallback
  if (listings.length === 0) {
    const jsonListings = extractFromJson($, config);
    listings.push(...jsonListings);
  }

  console.log(`[Mobile.de] ${listings.length} ilan parse edildi`);
  return listings;
}

function extractFromJson($, config) {
  const listings = [];
  try {
    const scripts = $('script[type="application/json"], script#__NEXT_DATA__');
    scripts.each((_, el) => {
      try {
        const data = JSON.parse($(el).html());
        const items = findListingsInObject(data);
        items.forEach((item, i) => {
          if (!item.price && !item.title) return;
          listings.push({
            id: `md_json_${i}`,
            platform: 'mobilede',
            platformLabel: 'Mobile.de',
            url: item.url || item.link || `https://www.mobile.de/auto/${item.id || ''}`,
            title: item.title || item.name || `${item.make || ''} ${item.model || ''}`.trim(),
            price: item.price ? parsePrice(String(item.price)) : null,
            year: item.year || item.firstRegistration?.year || null,
            km: item.mileage ? `${item.mileage} km` : null,
            location: item.city || item.location || null,
            description: item.description || '',
            image: item.image || null,
          });
        });
      } catch (e) {}
    });
  } catch (e) {}
  return listings;
}

function findListingsInObject(obj, depth = 0) {
  if (depth > 6 || !obj) return [];
  if (Array.isArray(obj)) {
    if (obj.length > 0 && (obj[0]?.price || obj[0]?.title || obj[0]?.make)) return obj;
    return obj.flatMap(item => findListingsInObject(item, depth + 1));
  }
  if (typeof obj === 'object') {
    for (const key of ['listings', 'results', 'items', 'ads', 'vehicles', 'data']) {
      if (Array.isArray(obj[key]) && obj[key].length > 0) return obj[key];
    }
    return Object.values(obj).flatMap(v => findListingsInObject(v, depth + 1));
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

// Mobile.de marka ID'leri (en yaygın markalar)
function getMakeId(brand) {
  const makes = {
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
    'Cupra': '94', 'DS': '97',
  };
  return makes[brand] || brand;
}

module.exports = { scrapeMobileDE };
