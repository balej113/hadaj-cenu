// Netlify funkcia – sprostredkuje komunikáciu s eBay Browse API.
// Kľúče (EBAY_CLIENT_ID, EBAY_CLIENT_SECRET) sú v nastaveniach Netlify,
// takže nie sú vidieť v kóde na GitHube ani v prehliadači.

const API = "https://api.ebay.com";
const MARKETPLACE = process.env.EBAY_MARKETPLACE || "EBAY_DE";
const CURRENCY = process.env.EBAY_CURRENCY || "EUR";

// Kategórie a cenové pásma (v EUR)
const CATEGORIES = {
  auta: {
    categoryId: "9801", // eBay: Autos
    tiers: { lacne: [500, 8000], stredne: [8000, 40000], drahe: [40000, 600000] },
  },
  hodinky: {
    categoryId: "31387", // eBay: Armbanduhren
    tiers: { lacne: [20, 300], stredne: [300, 3000], drahe: [3000, 150000] },
  },
  cokolvek: {
    categoryId: null, // náhodné kľúčové slovo naprieč celým eBayom
    tiers: { lacne: [1, 50], stredne: [50, 500], drahe: [500, 30000] },
  },
};

const RANDOM_WORDS = [
  "vintage", "lego", "gitarre", "fahrrad", "kamera", "sammlung", "antik", "iphone",
  "playstation", "sneaker", "lampe", "sofa", "werkzeug", "münze", "porzellan", "drohne",
  "kaffeemaschine", "schmuck", "modellbahn", "tasche", "vinyl", "pokemon", "teppich",
  "spielzeug", "laptop", "bild", "uhr", "messer", "rasenmäher", "kinderwagen", "trikot",
  "figur", "lautsprecher", "zelt", "spiegel", "koffer", "nintendo", "gemälde", "brief",
  "ring", "stuhl", "skateboard", "mikroskop", "teleskop", "keyboard", "jacke",
];

let cachedToken = null;
let tokenExpires = 0;

async function getToken() {
  if (cachedToken && Date.now() < tokenExpires) return cachedToken;
  const id = (process.env.EBAY_CLIENT_ID || "").trim();
  const secret = (process.env.EBAY_CLIENT_SECRET || "").trim();
  if (!id || !secret) {
    const err = new Error("Chýbajú eBay kľúče. Nastav EBAY_CLIENT_ID a EBAY_CLIENT_SECRET v Netlify (Site configuration → Environment variables).");
    err.status = 503;
    throw err;
  }
  const res = await fetch(`${API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"),
    },
    body: "grant_type=client_credentials&scope=" + encodeURIComponent("https://api.ebay.com/oauth/api_scope"),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    const hint = id.includes("-SBX-") ? " Kľúč je zo SANDBOXU, treba Production kľúče." : id.includes("-PRD-") ? "" : " ID nevyzerá ako Production App ID (má obsahovať „-PRD-“).";
    const err = new Error(`eBay odmietol prihlásenie (${res.status}: ${detail.error_description || detail.error || "bez detailu"}).${hint}`);
    err.status = 502;
    throw err;
  }
  const data = await res.json();
  cachedToken = data.access_token;
  tokenExpires = Date.now() + (data.expires_in - 120) * 1000;
  return cachedToken;
}

async function ebayGet(path) {
  const token = await getToken();
  const res = await fetch(API + path, {
    headers: {
      Authorization: "Bearer " + token,
      "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE,
      "Accept-Language": "de-DE",
    },
  });
  if (!res.ok) {
    const err = new Error("eBay vrátil chybu " + res.status);
    err.status = 502;
    throw err;
  }
  return res.json();
}

// Väčšia verzia obrázka (eBay URL obsahuje veľkosť, napr. s-l225 → s-l1600)
const bigImage = (url) => (url || "").replace(/s-l\d+\./, "s-l1600.");

async function searchRaw(category, tier) {
  const cat = CATEGORIES[category];
  if (!cat || !cat.tiers[tier]) {
    const err = new Error("Neznáma kategória alebo úroveň.");
    err.status = 400;
    throw err;
  }
  const [min, max] = cat.tiers[tier];
  const params = new URLSearchParams({
    filter: `price:[${min}..${max}],priceCurrency:${CURRENCY},buyingOptions:{FIXED_PRICE}`,
    limit: "50",
    offset: String(Math.floor(Math.random() * 20) * 50), // náhodná strana výsledkov
  });
  if (cat.categoryId) params.set("category_ids", cat.categoryId);
  else params.set("q", RANDOM_WORDS[Math.floor(Math.random() * RANDOM_WORDS.length)]);

  let data = await ebayGet(`/buy/browse/v1/item_summary/search?${params}`);
  if (!data.itemSummaries?.length && params.get("offset") !== "0") {
    params.set("offset", "0");
    data = await ebayGet(`/buy/browse/v1/item_summary/search?${params}`);
  }
  const items = (data.itemSummaries || []).filter((i) => i.image?.imageUrl && Number(i.price?.value) > 0); // len inzeráty s fotkou a cenou
  return { items, range: [min, max] };
}

// action=search: iba ID inzerátov (detail si frontend dotiahne cez action=item)
async function search(category, tier) {
  const { items, range } = await searchRaw(category, tier);
  return { ids: items.map((i) => i.itemId), range, currency: CURRENCY };
}

// action=list: hneď zoznam položiek s názvom, cenou a fotkou
async function list(category, tier) {
  const { items, range } = await searchRaw(category, tier);
  return {
    range,
    currency: CURRENCY,
    items: items.map((i) => ({
      id: i.itemId,
      title: i.title,
      price: Number(i.price.value),
      currency: i.price.currency || CURRENCY,
      image: bigImage(i.image.imageUrl),
      url: i.itemWebUrl,
    })),
  };
}

async function item(id) {
  if (!/^[\w|.-]+$/.test(id || "")) {
    const err = new Error("Neplatné ID inzerátu.");
    err.status = 400;
    throw err;
  }
  const d = await ebayGet(`/buy/browse/v1/item/${encodeURIComponent(id)}`);
  const images = [d.image?.imageUrl, ...(d.additionalImages || []).map((i) => i.imageUrl)]
    .filter(Boolean)
    .map(bigImage)
    .slice(0, 12);
  const loc = d.itemLocation || {};
  return {
    id: d.itemId,
    title: d.title,
    price: Number(d.price?.value),
    currency: d.price?.currency || CURRENCY,
    condition: d.condition || null,
    brand: d.brand || null,
    shortDescription: d.shortDescription || null,
    aspects: (d.localizedAspects || []).map((a) => ({ name: a.name, value: a.value })).slice(0, 24),
    location: [loc.city, loc.postalCode, loc.country].filter(Boolean).join(", ") || null,
    images,
    url: d.itemWebUrl,
  };
}

export default async (req) => {
  const url = new URL(req.url);
  try {
    const action = url.searchParams.get("action");
    let body;
    if (action === "search") body = await search(url.searchParams.get("category"), url.searchParams.get("tier"));
    else if (action === "list") body = await list(url.searchParams.get("category"), url.searchParams.get("tier"));
    else if (action === "item") body = await item(url.searchParams.get("id"));
    else throw Object.assign(new Error("Neznáma akcia."), { status: 400 });
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e.message }, { status: e.status || 500 });
  }
};

export const config = { path: "/api/ebay" };
