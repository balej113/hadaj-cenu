// Netlify funkcia – české inzeráty áut zo Sauto.cz cez RapidAPI.
// Kľúč (RAPIDAPI_KEY) je v nastaveniach Netlify, nie v kóde.

const HOST = "sauto-cz-czech-cars-api.p.rapidapi.com";
const API = "https://" + HOST;

// Cenové pásma v CZK
const TIERS = {
  lacne: [30000, 250000],
  stredne: [250000, 800000],
  drahe: [800000, 10000000],
};

function fail(message, status) {
  return Object.assign(new Error(message), { status });
}

async function sauto(path) {
  const key = process.env.RAPIDAPI_KEY;
  if (!key) throw fail("Chýba kľúč RapidAPI. Nastav RAPIDAPI_KEY v Netlify (Site configuration → Environment variables).", 503);
  const res = await fetch(API + path, {
    headers: { "X-RapidAPI-Key": key, "X-RapidAPI-Host": HOST },
  });
  if (res.status === 401 || res.status === 403) throw fail("RapidAPI odmietlo kľúč alebo nemáš predplatné API – skontroluj RAPIDAPI_KEY.", 502);
  if (res.status === 429) throw fail("Vyčerpaný mesačný limit dopytov na RapidAPI. Skús neskôr.", 429);
  if (!res.ok) throw fail("Sauto API vrátilo chybu " + res.status, 502);
  return res.json();
}

// --- Cache v pamäti funkcie (šetrí limit dopytov) ---
const searchCache = new Map(); // tier -> { time, ids }
const detailCache = new Map(); // id -> item
const SEARCH_TTL = 3 * 60 * 60 * 1000;

const pick = (o, ...keys) => {
  for (const k of keys) if (o?.[k] != null && o[k] !== "") return o[k];
  return undefined;
};
const num = (n) => Math.round(n).toLocaleString("sk-SK");

async function search(tier) {
  const range = TIERS[tier];
  if (!range) throw fail("Neznáma úroveň.", 400);

  const cached = searchCache.get(tier);
  if (cached && Date.now() - cached.time < SEARCH_TTL) return { ids: cached.ids, range, currency: "CZK" };

  const query = (p) =>
    `/search?category=personal&price_min=${range[0]}&price_max=${range[1]}&per_page=100&page=${p}`;
  const page = 1 + Math.floor(Math.random() * 10);
  let data = await sauto(query(page));
  if (!data.results?.length && page !== 1) data = await sauto(query(1));

  const ids = (data.results || [])
    .filter((r) => !(r.price > 0) || (r.price >= range[0] && r.price <= range[1]))
    .map((r) => pick(r, "id", "vehicle_id", "sauto_id"))
    .filter((id) => id != null)
    .map(String);

  searchCache.set(tier, { time: Date.now(), ids });
  return { ids, range, currency: "CZK" };
}

function normImage(x) {
  const u = typeof x === "string" ? x : pick(x, "url", "src", "original", "large");
  if (!u) return null;
  return u.startsWith("//") ? "https:" + u : u;
}

function yesNo(v) {
  if (v === true) return "Áno";
  if (v === false) return "Nie";
  return v;
}

async function detail(id) {
  if (!/^[\w-]+$/.test(id || "")) throw fail("Neplatné ID inzerátu.", 400);
  if (detailCache.has(id)) return detailCache.get(id);

  const raw = await sauto(`/vehicle/${encodeURIComponent(id)}`);
  const d = raw.vehicle ?? raw.data ?? raw;
  return buildItem(id, d);
}

function buildItem(id, d) {
  const make = pick(d, "make", "manufacturer");
  const model = pick(d, "model");
  const year = pick(d, "year_manufactured", "year");
  const mileage = pick(d, "mileage_km", "mileage");
  const kw = pick(d, "power_kw", "power");
  const cc = pick(d, "engine_displacement", "displacement_cc", "displacement");

  const specs = [
    ["Rok výroby", year],
    ["Značka", make],
    ["Model", model],
    ["Nájazd", mileage != null && num(mileage) + " km"],
    ["Palivo", pick(d, "fuel")],
    ["Prevodovka", pick(d, "gearbox")],
    ["Pohon", pick(d, "drive")],
    ["Výkon", kw != null && kw + " kW"],
    ["Objem motora", cc != null && num(cc) + " cm³"],
    ["Karoséria", pick(d, "body_type")],
    ["Farba", pick(d, "color")],
    ["Dvere", pick(d, "doors")],
    ["Sedadlá", pick(d, "seats")],
    ["Stav", pick(d, "condition")],
    ["Prvý majiteľ", yesNo(pick(d, "first_owner"))],
    ["Havarované", yesNo(pick(d, "crashed"))],
    ["Servisná knižka", yesNo(pick(d, "service_book"))],
    ["Emisná norma", pick(d, "euro", "euro_level")],
    ["STK do", pick(d, "stk", "stk_date")],
    ["Krajina pôvodu", pick(d, "country_of_origin")],
    ["Predajca", pick(d, "dealership_name", "seller_name")],
  ].filter(([, v]) => v !== undefined && v !== false && v !== null && v !== "");

  const photos = pick(d, "photos", "images") ?? d.media?.photos ?? d.media?.images ?? [];
  const images = (Array.isArray(photos) ? photos : []).map(normImage).filter(Boolean).slice(0, 15);

  const loc = [pick(d, "city"), pick(d, "district"), pick(d, "region"), "Česko"].filter(Boolean);

  const item = {
    id,
    title: [make, model, year].filter(Boolean).join(" ") || "Auto",
    price: Number(pick(d, "price")),
    currency: "CZK",
    aspects: specs.map(([name, value]) => ({ name, value: String(value) })),
    location: loc.join(", "),
    images,
    url: pick(d, "url", "link", "detail_url") || null,
  };
  detailCache.set(id, item);
  return item;
}

export default async (req) => {
  const url = new URL(req.url);
  try {
    const action = url.searchParams.get("action");
    let body;
    if (action === "debug") {
      // Diagnostika: bez ?id len stav kľúča, s ?id surová odpoveď API
      const id = url.searchParams.get("id");
      body = id
        ? await sauto(`/vehicle/${encodeURIComponent(id)}`)
        : { RAPIDAPI_KEY_nastaveny: Boolean(process.env.RAPIDAPI_KEY) };
    } else if (action === "search") body = await search(url.searchParams.get("tier"));
    else if (action === "item") body = await detail(url.searchParams.get("id"));
    else throw fail("Neznáma akcia.", 400);
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e.message }, { status: e.status || 500 });
  }
};

export const config = { path: "/api/cars" };
