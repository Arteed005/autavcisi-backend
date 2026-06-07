const axios = require('axios');
const cheerio = require('cheerio');

// AutoScout24 arama URL'si oluştur
function buildAutoScoutUrl(config) {
  const params = new URLSearchParams();

  // Marka/Model mapping — AutoScout24 kendi ID sistemini kullanıyor
  // Bunun yerine keyword search kullanıyoruz
  const query = [config.brand, config.model, config.variant]
    .filter(Boolean)
    .join(' ');

  params.set('q', query);

  if (config.minPrice > 0) params.set('pricefrom', config.minPrice);
  if (config.maxPrice < 999999) params.set('priceto', config.maxPrice);
  if (config.minYear > 1990) params.set('fregfrom', config.minYear);
  if (config.maxYear < 2025) params.set('fregto', config.maxYear);

  // Yakıt tipi mapping
  const fuelMap = {
    'benzin': 'B',
    'dizel': 'D',
    'elektrik': 'E',
    'hybrid': 'LPG', // AutoScout kodu
    'phev': 'PHEV',
    'lpg': 'LPG',
  };
  const fuelCodes = config.fuels
    .map(f => fuelMap[f.toLowerCase()])
    .filter(Boolean);
  if (fuelCodes.length) params.set('fuel', fuelCodes.join(','));

  // Kasa tipi mapping
  const bodyMap = {
    'hatchback': '1',
    'sedan': '2',
    'kombi': '3',
    'suv': '4',
    'coupe': '5',
    'cabrio': '6',
    'van': '8',
    'pickup': '9',
  };
  const bodyCodes = config.bodies
    .map(b => bodyMap[b.toLowerCase()])
    .filter(Boolean);
  if (bodyCodes.length) params.set('body', bodyCodes.join(','));

  params.set('sort', 'price');
  params.set('desc', '0');
  params.set('size', '20');

  return `https://www.autoscout24.com/lst?${params.toString()}`;
}

async function scrapeAutoScout(config) {
  const url = buildAutoScoutUrl(config);
  console.log(`[AutoScout] Taranan URL: ${url}`);

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
    'Referer': 'https://www.autoscout24.com/',
  };

  const response = await axios.get(url, {
    headers,
    timeout: 15000,
  });

  const $ = cheerio.load(response.data);
  const listings = [];

  // AutoScout24 listing kartları
  // Ana selector — sayfada article veya listing card'ları bul
  const selectors = [
    'article[data-testid="regular-ad"]',
    'article[data-testid="listing-item"]',
    '[data-testid="regular-ad-header"]',
    'article.cldt-summary-full-item',
    'li[data-item-name="regular-ad"]',
  ];

  let cards = $();
  for (const sel of selectors) {
    cards = $(sel);
    if (cards.length > 0) break;
  }

  // Fallback: tüm article'ları dene
  if (cards.length === 0) {
    cards = $('article');
  }

  console.log(`[AutoScout] ${cards.length} kart bulundu`);

  cards.each((i, el) => {
    try {
      const card = $(el);

      // URL
      const linkEl = card.find('a[href*="/annonces/"], a[href*="/offers/"], a[href*="/it/annunci/"]').first();
      let itemUrl = linkEl.attr('href') || card.find('a').first().attr('href') || '';
      if (itemUrl && !itemUrl.startsWith('http')) {
        itemUrl = 'https://www.autoscout24.com' + itemUrl;
      }
      if (!itemUrl) return;

      // Başlık
      const title = card.find('h2, [data-testid="listing-item-title"], .cldt-summary-title').first().text().trim()
        || card.find('a').first().text().trim();

      // Fiyat
      let price = null;
      const priceText = card.find('[data-testid="price-label"], .cldt-price, [class*="price"]').first().text().trim()
        || card.find('*:contains("€")').first().text().trim();
      price = parsePrice(priceText);

      // Yıl & KM
      let year = null;
      let km = null;
      const detailTexts = card.find('[data-testid="listing-item-attribute"], .cldt-summary-full-item-attribute').map((_, el) => $(el).text().trim()).get();

      detailTexts.forEach(text => {
        const yearMatch = text.match(/\b(19|20)\d{2}\b/);
        if (yearMatch && !year) year = parseInt(yearMatch[0]);

        const kmMatch = text.match(/([\d.,]+)\s*km/i);
        if (kmMatch && !km) km = text.trim();
      });

      // Yakıt & kasa
      const allText = card.text();
      if (!year) {
        const ym = allText.match(/\b(19|20)\d{2}\b/);
        if (ym) year = parseInt(ym[0]);
      }
      if (!km) {
        const kmm = allText.match(/([\d.,]+)\s*km/i);
        if (kmm) km = kmm[0].trim();
      }

      // Konum
      const location = card.find('[data-testid="listing-item-location"], .cldt-summary-full-item-location').first().text().trim();

      // Fiyat filtresi
      if (price !== null) {
        if (price < config.minPrice || price > config.maxPrice) return;
      }

      // Yıl filtresi
      if (year && (year < config.minYear || year > config.maxYear)) return;

      // Model eşleşme kontrolü
      const searchLower = [config.brand, config.model].filter(Boolean).join(' ').toLowerCase();
      if (searchLower && title.toLowerCase().indexOf(config.brand.toLowerCase()) === -1) return;

      listings.push({
        id: `as_${i}_${Date.now()}`,
        platform: 'autoscout24',
        platformLabel: 'AutoScout24',
        url: itemUrl,
        title: title || 'Başlık yok',
        price,
        year,
        km,
        location: location || null,
        description: allText.substring(0, 200),
        image: card.find('img').first().attr('src') || null,
      });
    } catch (e) {
      // Kart parse hatası, geç
    }
  });

  // Eğer hiç ilan bulunamazsa JSON'dan dene (Next.js data)
  if (listings.length === 0) {
    const jsonListings = extractFromNextData($, config);
    listings.push(...jsonListings);
  }

  console.log(`[AutoScout] ${listings.length} ilan parse edildi`);
  return listings;
}

// AutoScout Next.js __NEXT_DATA__ JSON'undan veri çek
function extractFromNextData($, config) {
  const listings = [];
  try {
    const nextData = $('#__NEXT_DATA__').html();
    if (!nextData) return listings;

    const data = JSON.parse(nextData);
    const props = data?.props?.pageProps;

    // listings array'ini bul
    const rawListings = props?.listings || props?.initialState?.listings?.data || [];

    rawListings.forEach((item, i) => {
      const price = item.prices?.public?.priceRaw || item.price || null;
      const year = item.firstRegistration?.year || item.year || null;
      const km = item.mileage ? `${item.mileage.toLocaleString()} km` : null;

      listings.push({
        id: `as_json_${i}`,
        platform: 'autoscout24',
        platformLabel: 'AutoScout24',
        url: `https://www.autoscout24.com/offers/${item.id || item.guid || ''}`,
        title: `${item.make || ''} ${item.model || ''} ${item.version || ''}`.trim(),
        price: typeof price === 'number' ? price : parsePrice(String(price || '')),
        year,
        km,
        location: item.location?.city || null,
        description: item.description || '',
        image: item.images?.[0]?.url || null,
      });
    });
  } catch (e) {
    console.error('[AutoScout] JSON parse hatası:', e.message);
  }
  return listings;
}

function parsePrice(text) {
  if (!text) return null;
  const cleaned = text.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return null;

  // Alman formatı: 12.500 → 12500
  let num = parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
  if (isNaN(num)) {
    // İngiliz formatı: 12,500 → 12500
    num = parseFloat(cleaned.replace(/,/g, ''));
  }

  if (isNaN(num) || num < 100 || num > 999999) return null;
  return Math.round(num);
}

module.exports = { scrapeAutoScout };
