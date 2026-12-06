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


// ---- Preklad do slovenčiny ----
// Názvy a bežné hodnoty parametrov prekladá slovník, názov a popis inzerátu bezplatné API MyMemory (de → sk).
const NAMES = {
  Marke: "Značka", Modell: "Model", Referenznummer: "Referenčné číslo", Gehäusematerial: "Materiál puzdra",
  Gehäusegröße: "Veľkosť puzdra", Wasserdichtigkeit: "Vodotesnosť", Uhrwerk: "Strojček", Zifferblattfarbe: "Farba ciferníka",
  Armbandmaterial: "Materiál remienka", Armbandfarbe: "Farba remienka", Herstellungsjahr: "Rok výroby", Abteilung: "Určenie",
  Produktart: "Typ produktu", "Mit Original-Box/Originalverpackung": "S originálnou škatuľou", "Mit Original-Papieren": "S originálnymi papiermi",
  Anzeige: "Zobrazenie", Zustand: "Stav", Farbe: "Farba", Material: "Materiál", Größe: "Veľkosť", Stil: "Štýl", Motiv: "Motív",
  Thema: "Téma", Ausführung: "Prevedenie", Zimmer: "Miestnosť", Herstellungsland: "Krajina výroby", Herstellerland: "Krajina výroby",
  "Herstellungsland und -region": "Krajina výroby", Gewicht: "Hmotnosť", Länge: "Dĺžka", Breite: "Šírka", Höhe: "Výška",
  Typ: "Typ", Muster: "Vzor", Form: "Tvar", Besonderheiten: "Zvláštnosti", Funktionen: "Funkcie", Zubehör: "Príslušenstvo",
  Kollektion: "Kolekcia", Serie: "Séria", Hersteller: "Výrobca", Gehäuseform: "Tvar puzdra", Glas: "Sklo", Verschluss: "Zapínanie",
  Kompatibilität: "Kompatibilita", Speicherkapazität: "Kapacita pamäte", Betriebssystem: "Operačný systém", Konnektivität: "Pripojenie",
  Bildschirmgröße: "Veľkosť displeja", Netzbetreiber: "Operátor", Land: "Krajina", Jahr: "Rok", Sprache: "Jazyk", Format: "Formát",
  Autor: "Autor", Künstler: "Umelec", Epoche: "Obdobie", Zeitraum: "Obdobie", Verpackung: "Balenie", Anzahl: "Počet",
  Geschlecht: "Pohlavie", Saison: "Sezóna", Obermaterial: "Vrchný materiál", Schuhgröße: "Veľkosť obuvi", Kleidergröße: "Veľkosť oblečenia",
};
const VALUES = {
  Ja: "Áno", Nein: "Nie", Neu: "Nový", Gebraucht: "Použitý", "Neu mit Karton und Unterlagen": "Nový, s krabicou a dokladmi",
  "Neu mit Etikett": "Nový s visačkou", "Neu ohne Etikett": "Nový bez visačky", "Neu mit Fehlern": "Nový s chybami", "Neu ohne Karton": "Nový bez krabice",
  "Neuwertig": "Ako nový", "Sehr gut": "Veľmi dobrý", Gut: "Dobrý", Akzeptabel: "Prijateľný", "Defekt": "Pokazený", "Für Ersatzteile / nicht funktionsfähig": "Na náhradné diely / nefunkčný",
  Generalüberholt: "Repasovaný", "Vom Verkäufer generalüberholt": "Repasovaný predajcom", "Zertifiziert - Generalüberholt": "Certifikovaný repas",
  Edelstahl: "Nehrdzavejúca oceľ", Stahl: "Oceľ", Gold: "Zlato", Silber: "Striebro", Titan: "Titán", Keramik: "Keramika", Kunststoff: "Plast",
  Leder: "Koža", Gummi: "Guma", Kautschuk: "Kaučuk", Metall: "Kov", Holz: "Drevo", Glas: "Sklo", Baumwolle: "Bavlna", Leinwand: "Plátno",
  Acrylglas: "Akrylové sklo", Aluminium: "Hliník", Porzellan: "Porcelán", Papier: "Papier", Stoff: "Látka", Textil: "Textil",
  Mechanisch: "Mechanický", "Mechanisch (Automatischer Aufzug)": "Mechanický (automatický naťah)", "Mechanisch (Handaufzug)": "Mechanický (ručný naťah)",
  Automatik: "Automatický", Quarz: "Quartz", Handaufzug: "Ručný naťah", Analog: "Analógový", Digital: "Digitálny",
  Schwarz: "Čierna", Weiß: "Biela", Rot: "Červená", Blau: "Modrá", Grün: "Zelená", Gelb: "Žltá", Grau: "Sivá", Braun: "Hnedá", Orange: "Oranžová",
  Rosa: "Ružová", Lila: "Fialová", Silberfarben: "Strieborná", Goldfarben: "Zlatá", Beige: "Béžová", Mehrfarbig: "Viacfarebná", Türkis: "Tyrkysová",
  Armbanduhr: "Náramkové hodinky", Armbanduhren: "Náramkové hodinky", Wandbild: "Obraz na stenu", "Unisex Erwachsene": "Unisex dospelí",
  Herren: "Muži", Damen: "Ženy", Kinder: "Deti", Erwachsene: "Dospelí", Jungen: "Chlapci", Mädchen: "Dievčatá", Baby: "Bábätká", Jugendliche: "Mládež",
  Deutschland: "Nemecko", China: "Čína", Japan: "Japonsko", Schweiz: "Švajčiarsko", Italien: "Taliansko", Frankreich: "Francúzsko",
  "Art déco": "Art deco", Modern: "Moderný", Vintage: "Vintage", Klassisch: "Klasický", Antik: "Antický", Retro: "Retro",
  Wohnzimmer: "Obývačka", Schlafzimmer: "Spálňa", Küche: "Kuchyňa", Badezimmer: "Kúpeľňa", Büro: "Kancelária", Flur: "Chodba",
  Kunst: "Umenie", "Deko Bilder": "Dekoratívne obrazy", Keine: "Žiadne", Unbekannt: "Neznáme", "Nicht zutreffend": "Neuvedené",
};
Object.assign(VALUES, {
  Stahl: "Oceľ", Rund: "Okrúhly", Eckig: "Hranatý", Oval: "Oválny", Saphirglas: "Zafírové sklo", Mineralglas: "Minerálne sklo", Plexiglas: "Plexisklo",
  Kautschuk: "Kaučuk", Herrenuhr: "Pánske hodinky", Damenuhr: "Dámske hodinky", Herrenuhren: "Pánske hodinky", Damenuhren: "Dámske hodinky",
  Faltschließe: "Skladacia spona", Dornschließe: "Pracková spona", Datum: "Dátum", Schnellschaltung: "Rýchla zmena dátumu", Chronograph: "Chronograf",
  Taucheruhr: "Potápačské hodinky", Fliegeruhr: "Pilotné hodinky", Sportuhr: "Športové hodinky", Smartwatch: "Smart hodinky", Leuchtziffern: "Svietiace číslice",
  Stoppfunktion: "Stopky", Wochentag: "Deň v týždni", Mondphase: "Fáza mesiaca", Sekundenzeiger: "Sekundová ručička", Gangreserve: "Rezerva chodu",
  grünes: "Zelený", dunkelgrünes: "Tmavozelený", Zeitauktion: "Zeitauktion", Mehrfarbig: "Viacfarebná", Blau: "Modrá", Hellblau: "Svetlomodrá", Dunkelblau: "Tmavomodrá",
  Weiss: "Biela", Anthrazit: "Antracitová", Bronze: "Bronzová", Roségold: "Ružové zlato", Platin: "Platina", Stoff: "Látka", Nylon: "Nylón", Silikon: "Silikón",
  Edelstahl: "Nehrdzavejúca oceľ", Messing: "Mosadz", Kupfer: "Meď", Eisen: "Železo", Stein: "Kameň", Marmor: "Mramor", Beton: "Betón", Pappe: "Kartón",
  Polyester: "Polyester", Wolle: "Vlna", Seide: "Hodváb", Leinen: "Ľan", Samt: "Zamat", Rattan: "Ratan", Keramik: "Keramika",
  Herrenuhr: "Pánske hodinky", Quarzwerk: "Quartz", "Quarz (Batterie)": "Quartz (batéria)", Solar: "Solárny", Kinetik: "Kinetický",
});
const UNITS = [[/\bStück\b/g, "ks"], [/\bJahre\b/g, "rokov"], [/\bJahr\b/g, "rok"], [/\bMonate\b/g, "mesiacov"]];

const cache = new Map();
async function mymemory(t, to) {
  const email = process.env.EBAY_TRANSLATE_EMAIL ? "&de=" + encodeURIComponent(process.env.EBAY_TRANSLATE_EMAIL) : "";
  const res = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(t.slice(0, 480))}&langpair=de|${to}${email}`, { signal: AbortSignal.timeout(4500) });
  const data = await res.json();
  const r = data?.responseData?.translatedText;
  if (!res.ok || !r || data.responseStatus !== 200 || /MYMEMORY WARNING|QUERY LENGTH|INVALID/i.test(r)) return null;
  return r;
}
async function mt(text) {
  const t = (text || "").trim();
  if (!t) return t;
  if (cache.has(t)) return cache.get(t);
  let out = t;
  for (const to of ["sk", "en"]) { // najprv slovenčina, ak sa nepodarí, tak angličtina
    try {
      const r = await mymemory(t, to);
      if (r && r.trim().toLowerCase() !== t.toLowerCase()) { out = r; break; }
    } catch { /* skúsi sa ďalší jazyk */ }
  }
  cache.set(t, out);
  return out;
}
const decode = (s) => s.replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
// Opis skrátime na celé vety (do ~450 znakov) a preložíme
async function translateDesc(text) {
  if (!text) return text;
  const clean = text.replace(/\s+/g, " ").trim();
  let cut = clean.slice(0, 450);
  if (clean.length > 450) cut = cut.slice(0, Math.max(cut.lastIndexOf(". ") + 1, 200)) || cut;
  return decode(await mt(cut));
}
const PRIORITY = ["Marke", "Modell", "Referenznummer", "Uhrwerk", "Gehäusematerial", "Gehäusegröße", "Zifferblattfarbe", "Armbandmaterial", "Herstellungsjahr",
  "Wasserdichtigkeit", "Größe", "Material", "Farbe", "Stil", "Typ", "Ausführung", "Hersteller", "Herstellungsland und -region"];
const NOISE = new Set(["Produktart", "Thema", "Motiv", "Zimmer", "Abteilung", "Kaufdatum", "Funktionen", "Besonderheiten", "Zubehör", "Glasboden", "Schließe", "Höhe", "Stegbreite", "Gewicht", "Kaliber", "Gehäuseform", "Armbandfarbe", "Typ"]);
const looksTechnical = (v) => !/[A-Za-zÄÖÜäöüß]{4,}/.test(v) || /^[\w.\-/ ]{1,24}$/.test(v) && /\d/.test(v);
async function translateAspects(aspects) {
  const ranked = [
    ...PRIORITY.map((n) => aspects.find((a) => a.name === n)).filter(Boolean),
    ...aspects.filter((a) => !PRIORITY.includes(a.name) && !NOISE.has(a.name)),
  ].filter((a, i, arr) => arr.indexOf(a) === i).slice(0, 8);
  return Promise.all(ranked.map(async (a) => {
    let value = translateValue(a.value);
    const known = VALUES[a.value] || /^(Ja|Nein)$/.test(a.value);
    if (!known && value === a.value && !looksTechnical(a.value) && a.value.length < 60 && a.name !== "Marke" && a.name !== "Modell") {
      value = decode(await mt(a.value));
    }
    const name = NAMES[a.name] ?? (a.name.length < 40 ? decode(await mt(a.name)) : a.name);
    return { name, value };
  }));
}
function translateValue(v) {
  const parts = String(v).split(/,\s+/);
  const shown = parts.slice(0, 4).map((p) => VALUES[p] ?? UNITS.reduce((x, [re, to]) => x.replace(re, to), p));
  return shown.join(", ") + (parts.length > 4 ? "…" : "");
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
    title: decode(await mt(d.title)),
    price: Number(d.price?.value),
    currency: d.price?.currency || CURRENCY,
    condition: d.condition ? (VALUES[d.condition] ?? d.condition) : null,
    brand: d.brand || null,
    shortDescription: (await translateDesc(d.shortDescription)) || null,
    aspects: await translateAspects((d.localizedAspects || []).map((a) => ({ name: a.name, value: a.value })).slice(0, 24)),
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
