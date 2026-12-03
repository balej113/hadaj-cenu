"""Vyrobí public/cars.json zo surového výstupu sauto_raw.json.
Spustenie:  python3 -I tools/build_cars.py
"""
import json, sys
from pathlib import Path

KURZ = 24.34   # Kč za 1 € (kurz ČNB z 3. 11. 2026)
root = Path(__file__).resolve().parent.parent
raw = json.loads((root / "sauto_raw.json").read_text(encoding="utf-8"))

def photo(url):
    """Vráti plnohodnotné https:// URL, alebo None, ak je odkaz nepoužiteľný."""
    if not isinstance(url, str) or not url.strip():
        return None
    url = url.strip()
    if url.startswith("//"):
        url = "https:" + url
    elif url.startswith("http://"):
        url = "https://" + url[len("http://"):]
    if not url.startswith("https://"):
        return None
    host = url[len("https://"):].split("/", 1)[0]
    return url if "." in host and len(url) > len("https://") + len(host) + 1 else None

def eur(czk):
    """Cena v Kč → eurá, zaokrúhlená na 10 € (pod 5 000 €) alebo 50 €."""
    step = 10 if czk / KURZ < 5000 else 50
    return int(round(czk / KURZ / step) * step)

cars, skipped = [], {}
seen = set()
for x in raw["results"]:
    why = None
    year = (x.get("manufacturing_date") or "")[:4]
    km = x.get("tachometer")
    price = x.get("price")
    photos = [p for p in (photo(i.get("url")) for i in x.get("images") or []) if p]
    if x["id"] in seen: why = "duplicita"
    elif not price or x.get("price_by_agreement"): why = "bez ceny"
    elif not year.isdigit(): why = "bez roku výroby"
    elif km is None or km == 0: why = "bez nájazdu"
    elif not photos: why = "bez fotky"
    if why:
        skipped[why] = skipped.get(why, 0) + 1
        continue
    seen.add(x["id"])
    loc = x.get("locality") or {}
    cars.append({
        "id": str(x["id"]),
        "nazov": x["name"].strip(),
        "cena": eur(price),
        "mena": "EUR",
        "cena_czk": int(price),
        "rok": int(year),
        "km": int(km),
        "palivo": (x.get("fuel_cb") or {}).get("name"),
        "prevodovka": (x.get("gearbox_cb") or {}).get("name"),
        "lokalita": ", ".join(dict.fromkeys(p for p in (loc.get("district"), loc.get("region")) if p)) or None,
        "predajca": (x.get("premise") or {}).get("name"),
        "fotky": photos,
    })

(root / "public" / "cars.json").write_text(json.dumps(cars, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"{len(cars)} áut z {len(raw['results'])}; vynechané: {skipped or 'nič'}")
