# Hádaj cenu 🎯

Webová hra, v ktorej hádaš ceny **skutočných inzerátov z eBay**. Každé kolo ukáže jeden konkrétny inzerát – jeho fotky, parametre a lokalitu – a ty posúvačom tipneš cenu. Čím bližšie, tým viac bodov.

- **3 kategórie:** Autá 🚗, Hodinky ⌚, Čokoľvek 🎲
- **3 úrovne:** Lacné / Stredné / Drahé (napr. lacné auto = Octavia, drahé = Ferrari)
- 5 kôl, max. 1000 bodov za kolo, rekordy pre každú kategóriu
- Inzeráty sa neopakujú (hra si pamätá, čo si už videl)

## Zdroje dát (len skutočné inzeráty)

- **Autá** – [auto.dev](https://www.auto.dev/) Listings API: skutočné inzeráty z USA s fotkami, cenou (USD), nájazdom, motorom, lokalitou a odkazom na inzerát. Kľúč `AUTODEV_API_KEY`, zadarmo 1 000 dopytov mesačne.
- **Hodinky a Čokoľvek** – oficiálne eBay Browse API. Kľúče `EBAY_CLIENT_ID` a `EBAY_CLIENT_SECRET`.

## Ako to funguje

```
Prehliadač (public/)  →  Netlify funkcie (/api/cars, /api/ebay)  →  auto.dev / eBay
```

- `public/` – stránka (HTML, CSS, JavaScript)
- `netlify/functions/ebay.mjs` – serverová funkcia, ktorá sa prihlási do eBay a vyberie náhodný inzerát v danom cenovom pásme. eBay kľúče sú uložené v Netlify, **nie v kóde**, takže nie sú vidieť na GitHube.
- Posúvač je logaritmický, aby sa dalo jemne tipovať aj pri 600 € aj pri 600 000 €.
- Body: `1000 × (1 − |ln(tip / cena)| / ln 3)` – pri trojnásobnej chybe a viac 0 bodov.

## Spustenie

### 0. auto.dev kľúč (autá)
1. Zaregistruj sa na <https://www.auto.dev/> (zadarmo, bez karty).
2. V dashboarde vytvor API kľúč a v Netlify ho pridaj ako `AUTODEV_API_KEY`.

### 1. eBay kľúče
1. Zaregistruj sa na <https://developer.ebay.com/> (zadarmo).
2. **Application Keys** → vytvor **Production** keyset.
3. Skopíruj **App ID (Client ID)** a **Cert ID (Client Secret)**.

### 2. GitHub
Nahraj obsah tohto priečinka do nového repozitára.

### 3. Netlify
1. <https://app.netlify.com/> → **Add new site → Import an existing project → GitHub** → vyber repozitár.
2. Nastavenia nechaj tak (všetko je v `netlify.toml`) a klikni **Deploy**.
3. **Site configuration → Environment variables** → pridaj:
   - `EBAY_CLIENT_ID` = tvoje App ID
   - `EBAY_CLIENT_SECRET` = tvoje Cert ID
4. **Deploys → Trigger deploy → Deploy site**.

Odteraz sa každá zmena nahraná na GitHub automaticky nasadí.

### Voliteľné nastavenia
- `EBAY_MARKETPLACE` – predvolene `EBAY_DE` (nemecký eBay, ceny v EUR)
- `EBAY_CURRENCY` – predvolene `EUR`

Cenové pásma a kategórie sa menia v `netlify/functions/ebay.mjs` (objekt `CATEGORIES`) a v `public/app.js` (objekt `TIERS`).


## Pridanie ďalších áut

Nahraj ďalší súbor `sauto_raw_3.json` (alebo `sauto_raw_N.json`) do koreňa repozitára. Netlify pri builde spustí `node tools/build_cars.mjs`, ktorý všetky `sauto_raw*.json` spojí do `public/cars.json` (bez duplicít, ceny v €, kurz 24,34 Kč/€). Autá idú v zamiešanom poradí, každé raz za kolo cyklu, a nikdy nie to isté dvakrát po sebe.
