// Netlify funkcia – skutočné inzeráty áut cez auto.dev API.
// Kľúč (AUTODEV_API_KEY) je v nastaveniach Netlify, nie v kóde.

const API = "https://api.auto.dev";

// Cenové pásma v USD (auto.dev má inzeráty z USA)
const TIERS = { lacne: [1000, 10000], stredne: [10000, 45000], drahe: [45000, 700000] };

function fail(message, status) {
  return Object.assign(new Error(message), { status });
}

async function autodev(path) {
  const key = process.env.AUTODEV_API_KEY;
  if (!key) throw fail("Chýba kľúč auto.dev. Nastav AUTODEV_API_KEY v Netlify (Project configuration → Environment variables).", 503);
  const res = await fetch(API + path, { headers: { Authorization: "Bearer " + key } });
  if (res.status === 401) throw fail("auto.dev odmietol kľúč – skontroluj AUTODEV_API_KEY.", 502);
  if (res.status === 429) throw fail("Vyčerpaný limit auto.dev (1 000 dopytov mesačne). Skús neskôr.", 429);
  if (!res.ok) throw fail("auto.dev vrátil chybu " + res.status, 502);
  return res.json();
}

const num = (n) => Math.round(n).toLocaleString("sk-SK");

async function search(tier) {
  const range = TIERS[tier];
  if (!range) throw fail("Neznáma úroveň.", 400);
  const page = 1 + Math.floor(Math.random() * 25); // náhodná strana výsledkov
  const query = (p) => `/listings?retailListing.price=${range[0]}-${range[1]}&limit=20&page=${p}`;
  let data = await autodev(query(page));
  if (!data.data?.length && page !== 1) data = await autodev(query(1));

  const listings = (data.data || [])
    .filter((l) => l.retailListing?.price > 0 && l.retailListing?.primaryImage)
    .map((l) => {
      const v = l.vehicle || {};
      const r = l.retailListing;
      const specs = [
        ["Rok", v.year],
        ["Značka", v.make],
        ["Model", v.model],
        ["Výbava", v.trim],
        ["Nájazd", r.miles != null && `${num(r.miles)} míľ (${num(r.miles * 1.609)} km)`],
        ["Motor", v.engine],
        ["Palivo", v.fuel],
        ["Prevodovka", v.transmission],
        ["Pohon", v.drivetrain],
        ["Farba", v.exteriorColor],
        ["Interiér", v.interiorColor],
        ["Stav", r.used === false ? "Nové" : "Ojazdené"],
        ["Predajca", r.dealer],
      ].filter(([, value]) => value);
      return {
        id: l.vin,
        title: [v.year, v.make, v.model, v.trim].filter(Boolean).join(" "),
        price: r.price,
        currency: "USD",
        aspects: specs.map(([name, value]) => ({ name, value: String(value) })),
        location: [r.city, r.state, "USA"].filter(Boolean).join(", "),
        images: [r.primaryImage],
        url: r.vdp || null,
      };
    });
  return { listings, range, currency: "USD" };
}

async function photos(vin) {
  if (!/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin || "")) throw fail("Neplatné VIN.", 400);
  const data = await autodev(`/photos/${vin}`);
  const list = data?.data?.retail || data?.retail || data?.data || [];
  return { images: Array.isArray(list) ? list.filter((x) => typeof x === "string").slice(0, 15) : [] };
}

export default async (req) => {
  const url = new URL(req.url);
  try {
    const action = url.searchParams.get("action");
    let body;
    if (action === "debug") {
      // Diagnostika: ukáže len NÁZVY premenných, nikdy nie hodnoty
      const names = Object.keys(process.env).filter((k) => /auto|ebay|key/i.test(k));
      body = {
        AUTODEV_API_KEY_nastaveny: Boolean(process.env.AUTODEV_API_KEY),
        dlzka_kluca: (process.env.AUTODEV_API_KEY || "").length,
        podobne_premenne: names,
        context: process.env.CONTEXT || null,
      };
    } else if (action === "search") body = await search(url.searchParams.get("tier"));
    else if (action === "photos") body = await photos(url.searchParams.get("vin"));
    else throw fail("Neznáma akcia.", 400);
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e.message }, { status: e.status || 500 });
  }
};

export const config = { path: "/api/cars" };
