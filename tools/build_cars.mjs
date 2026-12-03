// Vyrobí public/cars.json zo všetkých súborov sauto_raw*.json v koreni repozitára.
// Beží automaticky pri každom nasadení na Netlify (pozri netlify.toml), takže stačí nahrať ďalší súbor,
// napr. sauto_raw_3.json. Spustenie ručne:  node tools/build_cars.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KURZ = 24.34; // Kč za 1 € (kurz ČNB z 3. 11. 2026)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const files = fs.readdirSync(root).filter((f) => /^sauto_raw.*\.json$/.test(f)).sort();
if (!files.length) {
  console.log("Žiadny súbor sauto_raw*.json, cars.json sa nemení.");
  process.exit(0);
}

// Vráti plnohodnotné https:// URL, alebo null, ak je odkaz nepoužiteľný.
function photo(url) {
  if (typeof url !== "string" || !url.trim()) return null;
  url = url.trim();
  if (url.startsWith("//")) url = "https:" + url;
  else if (url.startsWith("http://")) url = "https://" + url.slice(7);
  if (!url.startsWith("https://")) return null;
  const host = url.slice(8).split("/")[0];
  return host.includes(".") && url.length > 8 + host.length + 1 ? url : null;
}

// Cena v Kč → eurá, zaokrúhlená na 10 € (pod 5 000 €) alebo 50 €.
function eur(czk) {
  const step = czk / KURZ < 5000 ? 10 : 50;
  return Math.round(czk / KURZ / step) * step;
}

const cars = [];
const seen = new Set();
const skipped = {};
const skip = (why) => (skipped[why] = (skipped[why] || 0) + 1);
let total = 0;

for (const file of files) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  } catch (e) {
    console.warn(`Súbor ${file} sa nedá prečítať (${e.message}), preskakujem ho.`);
    continue;
  }
  for (const x of data.results || []) {
    total++;
    const id = String(x.id);
    const year = (x.manufacturing_date || "").slice(0, 4);
    const km = x.tachometer;
    const photos = (x.images || []).map((i) => photo(i.url)).filter(Boolean);
    if (seen.has(id)) { skip("duplicita"); continue; }
    if (!x.price || x.price_by_agreement) { skip("bez ceny"); continue; }
    if (!/^\d{4}$/.test(year)) { skip("bez roku výroby"); continue; }
    if (!km) { skip("bez nájazdu"); continue; }
    if (!photos.length) { skip("bez fotky"); continue; }
    seen.add(id);
    const loc = x.locality || {};
    cars.push({
      id,
      nazov: String(x.name).trim(),
      cena: eur(x.price),
      mena: "EUR",
      cena_czk: Math.round(x.price),
      rok: Number(year),
      km: Math.round(km),
      palivo: x.fuel_cb?.name ?? null,
      prevodovka: x.gearbox_cb?.name ?? null,
      lokalita: [...new Set([loc.district, loc.region].filter(Boolean))].join(", ") || null,
      predajca: x.premise?.name ?? null,
      fotky: photos,
    });
  }
}

fs.writeFileSync(path.join(root, "public", "cars.json"), JSON.stringify(cars, null, 1), "utf8");
console.log(`${cars.length} áut z ${total} (súbory: ${files.join(", ")}); vynechané: ${JSON.stringify(skipped)}`);
