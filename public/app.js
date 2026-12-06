// Hádaj cenu – logika hry v prehliadači
const ROUNDS = 5;
const TIERS = {
  auta: { lacne: [800, 20000], drahe: [20000, 250000] }, // € (Sauto.cz, prepočet z Kč); bez strednej úrovne
  hodinky: { lacne: [20, 300], stredne: [300, 3000], drahe: [3000, 150000] },
  cokolvek: { lacne: [1, 50], stredne: [50, 500], drahe: [500, 30000] },
};
const CATEGORY_NAMES = { auta: "Autá", hodinky: "Hodinky", cokolvek: "Čokoľvek" };
const TIER_NAMES = { lacne: "Lacné", stredne: "Stredné", drahe: "Drahé" };

const $ = (id) => document.getElementById(id);
const CURRENCY = { auta: "EUR", hodinky: "EUR", cokolvek: "EUR" };
const SYMBOL = { CZK: "Kč", USD: "$", EUR: "€" };
const fmt = (n, cur = "EUR") => Math.round(n).toLocaleString("sk-SK") + " " + (SYMBOL[cur] || cur);

// --- Bezpečná práca s localStorage (v súkromnom okne môže zlyhať) ---
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* nevadí */ }
  },
};

// Pamätáme si videné inzeráty, aby sa neopakovali
const seen = new Set(store.get("seen", []));
function markSeen(id) {
  seen.add(id);
  store.set("seen", [...seen].slice(-1000));
}

// --- Stav hry ---
const state = {
  category: null,
  tier: null,
  round: 0,
  total: 0,
  history: [],
  pool: [],        // ID inzerátov čakajúcich na zobrazenie
  currency: "EUR",
  item: null,
  imgIndex: 0,
  range: [0, 0],
  guess: 0,
};

function renderDots() {
  const dots = $("roundDots");
  dots.replaceChildren();
  for (let i = 1; i <= ROUNDS; i++) {
    const d = document.createElement("i");
    d.className = i < state.round ? "done" : i === state.round ? "now" : "";
    dots.append(d);
  }
}

// --- Prepínanie obrazoviek ---
function show(screen) {
  for (const s of ["screenHome", "screenGame", "screenEnd"]) $(s).hidden = s !== screen;
  $("scorebox").hidden = screen !== "screenGame";
  window.scrollTo(0, 0);
}

// --- Úvodná obrazovka ---
function updateHome() {
  document.querySelectorAll("[data-category]").forEach((b) =>
    b.classList.toggle("selected", b.dataset.category === state.category));
  document.querySelectorAll("[data-tier]").forEach((b) =>
    b.classList.toggle("selected", b.dataset.tier === state.tier));
  const tiers = TIERS[state.category || "auta"];
  if (state.tier && !tiers[state.tier]) state.tier = null;          // úroveň, ktorú kategória nemá
  document.querySelectorAll("[data-tier]").forEach((b) => {
    b.hidden = !tiers[b.dataset.tier];
    b.classList.toggle("selected", b.dataset.tier === state.tier);
  });
  document.querySelectorAll("[data-range]").forEach((el) => {
    if (!tiers[el.dataset.range]) return;
    const [a, b] = tiers[el.dataset.range];
    el.textContent = `${fmt(a, CURRENCY[state.category || "auta"])} – ${fmt(b, CURRENCY[state.category || "auta"])}`;
  });
  $("startBtn").disabled = !(state.category && state.tier);
  const best = state.category && state.tier && store.get(`best-${state.category}-${state.tier}`, null);
  $("bestScore").textContent = best ? `Tvoj rekord v tejto kategórii: ${best} b` : "";
}

document.querySelectorAll("[data-category]").forEach((b) =>
  b.addEventListener("click", () => {
    if (b.dataset.href) { window.location.href = b.dataset.href; return; }   // Reality majú vlastnú stránku
    state.category = b.dataset.category; updateHome();
  }));
document.querySelectorAll("[data-tier]").forEach((b) =>
  b.addEventListener("click", () => { state.tier = b.dataset.tier; updateHome(); }));

$("startBtn").addEventListener("click", startGame);
$("againBtn").addEventListener("click", startGame);
$("menuBtn").addEventListener("click", () => { show("screenHome"); updateHome(); });
$("homeBtn").addEventListener("click", () => { show("screenHome"); updateHome(); });

// --- Komunikácia s Netlify funkciou ---
async function api(path, params) {
  const res = await fetch(path + "?" + new URLSearchParams(params));
  let data;
  try { data = await res.json(); } catch { throw new Error("Server neodpovedá správne (" + res.status + ")."); }
  if (!res.ok) throw Object.assign(new Error(data.error || "Chyba " + res.status), { status: res.status });
  return data;
}

// --- Autá: skutočné inzeráty zo Sauto.cz, načítané z lokálneho súboru cars.json ---
let carsData = null;
async function loadCars() {
  if (!carsData) {
    const res = await fetch("cars.json");
    if (!res.ok) throw new Error("Nepodarilo sa načítať cars.json (" + res.status + ").");
    carsData = await res.json();
  }
  return carsData;
}

// Každé auto príde práve raz, kým sa nevystriedajú všetky; potom sa poradie premieša nanovo
// (a prvé auto nového kola nie je to isté ako posledné z predchádzajúceho). Poradie si pamätáme aj medzi hrami.
function nextCarId(tier, ids) {
  const qKey = `queue-${tier}`, lastKey = `last-${tier}`;
  let queue = store.get(qKey, []).filter((id) => ids.includes(id));
  if (!queue.length) {
    queue = [...ids];
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
    }
    const last = store.get(lastKey, null);
    if (queue.length > 1 && queue[queue.length - 1] === last) [queue[0], queue[queue.length - 1]] = [queue[queue.length - 1], queue[0]];
  }
  const id = queue.pop();
  store.set(qKey, queue);
  store.set(lastKey, id);
  return id;
}

async function loadCarItem() {
  const [min, max] = TIERS.auta[state.tier];
  const tierCars = (await loadCars()).filter((c) => c.cena >= min && c.cena < max);
  if (!tierCars.length) throw new Error("V tejto úrovni nie sú žiadne autá.");
  const id = nextCarId(state.tier, tierCars.map((c) => c.id));
  const c = tierCars.find((x) => x.id === id);
  return {
    id: c.id,
    title: c.nazov,
    price: c.cena,
    currency: "EUR",
    condition: null,
    brand: null,
    shortDescription: c.predajca ? `Predajca: ${c.predajca}` : null,
    aspects: [
      ["Rok výroby", c.rok],
      ["Najazdené", `${c.km.toLocaleString("sk-SK")} km`],
      ["Palivo", c.palivo],
      ["Prevodovka", c.prevodovka],
    ].filter(([, v]) => v).map(([name, value]) => ({ name, value: String(value) })),
    location: c.lokalita,
    images: c.fotky,
    url: null,
  };
}

// --- Hodinky a Čokoľvek: skutočné inzeráty cez eBay ---
async function loadEbayItem() {
  try {
    for (let i = 0; i < 4; i++) {
      const id = await nextItemId();
      markSeen(id);
      const candidate = await api("/api/ebay", { action: "item", id });
      if (candidate.images.length && candidate.price > 0) return candidate;
    }
  } catch (e) {
    if (e.status === 503) throw new Error("Chýbajú eBay kľúče. Pridaj EBAY_CLIENT_ID a EBAY_CLIENT_SECRET v Netlify a spusti nový deploy.");
    throw e;
  }
  throw new Error("Nepodarilo sa načítať inzerát.");
}

async function nextItemId() {
  for (let attempt = 0; attempt < 4; attempt++) {
    const id = state.pool.shift();
    if (id) return id;
    const data = await api("/api/ebay", { action: "search", category: state.category, tier: state.tier });
    state.range = data.range;
    state.pool = data.ids.filter((x) => !seen.has(x)).sort(() => Math.random() - 0.5);
  }
  throw new Error("Nenašiel sa žiadny nový inzerát. Skús inú úroveň alebo kategóriu.");
}

// --- Priebeh hry ---
function startGame() {
  Object.assign(state, { round: 0, total: 0, history: [], pool: [], range: TIERS[state.category][state.tier], currency: CURRENCY[state.category] });
  show("screenGame");
  loadRound();
}

async function loadRound() {
  state.round++;
  $("roundLabel").textContent = `Kolo ${state.round}/${ROUNDS}`;
  renderDots();
  $("totalScore").textContent = `${state.total} b`;
  $("listing").hidden = true;
  $("error").hidden = true;
  $("loading").hidden = false;

  try {
    const item = state.category === "auta" ? await loadCarItem() : await loadEbayItem();
    state.item = item;
    renderItem();
  } catch (e) {
    state.round--;
    $("loading").hidden = true;
    const box = $("error");
    box.hidden = false;
    box.textContent = e.message;
    const retry = document.createElement("button");
    retry.className = "btn";
    retry.textContent = "Skúsiť znova";
    retry.onclick = loadRound;
    box.append(document.createElement("br"), retry);
  }
}

function renderItem() {
  const it = state.item;
  $("loading").hidden = true;
  $("listing").hidden = false;
  $("guessPanel").hidden = false;
  $("resultPanel").hidden = true;

  $("title").textContent = it.title;

  const tags = $("tags");
  tags.replaceChildren();
  for (const t of [CATEGORY_NAMES[state.category], TIER_NAMES[state.tier], it.condition, it.brand, it.location && "📍 " + it.location]) {
    if (!t) continue;
    const span = document.createElement("span");
    span.className = "tag";
    span.textContent = t;
    tags.append(span);
  }

  const dl = $("aspects");
  dl.replaceChildren();
  dl.classList.add("cards");
  for (const a of it.aspects) {
    const box = document.createElement("div");
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = a.name;
    dd.textContent = a.value;
    box.append(dt, dd);
    dl.append(box);
  }
  dl.hidden = !it.aspects.length;
  $("desc").textContent = it.shortDescription || "";

  // Galéria
  state.imgIndex = 0;
  const thumbs = $("thumbs");
  thumbs.replaceChildren();
  it.images.forEach((src, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", `Fotka ${i + 1}`);
    const img = document.createElement("img");
    loadWithFallback(img, src.replace("s-l1600.", "s-l140."), THUMB_SIZES);
    img.alt = "";
    img.loading = "lazy";
    b.append(img);
    b.onclick = () => setImage(i);
    thumbs.append(b);
  });
  const multi = it.images.length > 1;
  $("prevImg").hidden = $("nextImg").hidden = !multi;
  thumbs.hidden = !multi;
  setImage(0);

  // Posúvač – logaritmický, aby sa dalo jemne nastaviť aj lacné aj drahé
  const [min, max] = state.range;
  $("guessCurrency").textContent = SYMBOL[state.currency];
  $("resLink").hidden = !it.url;
  $("sliderMin").textContent = fmt(min, state.currency);
  $("sliderMax").textContent = fmt(max, state.currency);
  $("slider").value = 500;
  setGuess(sliderToPrice(500));
}

// Fotky zo Sauto.cz (CDN sdn.cz) sa zobrazia s parametrami veľkosti. Veľké rozmery CDN odmieta,
// preto skúšame postupne menšie a nakoniec pôvodnú adresu.
function photoVariants(src, sizes) {
  if (!/sdn\.cz\//.test(src) || src.includes("?")) return [src];
  return [
    ...sizes.map(([w, h]) => `${src}?fl=res,${w},${h},3|jpg,80,,1`),   // tvar, ktorý CDN pustil pre miniatúry
    src,
    ...sizes.map(([w, h]) => `${src}?fl=exf|res,${w},${h},1|jpg,80,,1`),
  ];
}

// Pripojí k <img> postupné skúšanie adries; ak zlyhajú všetky, zavolá onFail.
// "memo" si pamätá, ktorá adresa naposledy fungovala, aby ďalšie fotky nezačínali od začiatku.
function loadWithFallback(img, src, sizes, onFail, memo = { i: 0 }) {
  const variants = photoVariants(src, sizes);
  let i = Math.min(memo.i, variants.length - 1);
  img.referrerPolicy = "no-referrer";
  img.onload = () => { memo.i = i; };
  img.onerror = () => {
    i++;
    if (i < variants.length) img.src = variants[i];
    else { img.onerror = null; memo.i = 0; onFail && onFail(); }
  };
  img.src = variants[i];
}

const THUMB_SIZES = [[200, 150]];
// --- Hlavná fotka: nájdeme najväčšie rozlíšenie, ktoré Sauto CDN pustí ---
// CDN povoľuje len niektoré kombinácie rozmeru a režimu, preto ich vyskúšame naraz a vezmeme najväčšiu fotku.
const PROBE_WIDTHS = [1600, 1280, 1024, 800, 640, 500, 400, 320, 300, 250, 200];
const PROBE_MODES = [3, 1, 2];
const mainMemo = { w: null, m: null };   // čo naposledy fungovalo

const sizedUrl = (src, w, m) => `${src}?fl=res,${w},${Math.round(w * 0.75)},${m}|jpg,80,,1`;

function probe(url) {
  return new Promise((resolve) => {
    const im = new Image();
    im.referrerPolicy = "no-referrer";
    im.onload = () => resolve({ url, w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = () => resolve(null);
    im.src = url;
  });
}

async function bestPhoto(src) {
  if (!/sdn\.cz\//.test(src) || src.includes("?")) return probe(src);
  if (mainMemo.w) {                                    // najprv to, čo fungovalo minule
    const quick = await probe(sizedUrl(src, mainMemo.w, mainMemo.m));
    if (quick) return quick;
  }
  const tries = [];
  for (const w of PROBE_WIDTHS) for (const m of PROBE_MODES) tries.push({ w, m, p: probe(sizedUrl(src, w, m)) });
  const bare = probe(src);
  const found = [];
  for (const t of tries) { const r = await t.p; if (r) found.push({ ...r, req: t }); }
  const plain = await bare;
  if (plain) found.push({ ...plain, req: null });
  found.sort((a, b) => b.w - a.w);
  const best = found[0];
  if (best?.req) { mainMemo.w = best.req.w; mainMemo.m = best.req.m; }
  return best || null;
}

let photoToken = 0;
function setImage(i) {
  const imgs = state.item.images;
  state.imgIndex = (i + imgs.length) % imgs.length;
  const main = $("mainImg");
  const token = ++photoToken;
  const label = `${state.imgIndex + 1} / ${imgs.length}`;
  $("imgCounter").textContent = label;
  main.alt = state.item.title;
  main.referrerPolicy = "no-referrer";
  main.removeAttribute("src");
  // hneď ukážeme malý náhľad (ten funguje vždy), potom ho vymeníme za najväčšiu dostupnú fotku
  const thumb = $("thumbs").children[state.imgIndex]?.querySelector("img");
  if (thumb?.complete && thumb.naturalWidth) main.src = thumb.src;
  bestPhoto(imgs[state.imgIndex]).then((best) => {
    if (token !== photoToken) return;                  // medzitým sa zobrazila iná fotka
    if (best) {
      main.src = best.url;
      $("imgCounter").textContent = `${label} · ${best.w}×${best.h} px`;
    } else if (!main.getAttribute("src")) {
      $("imgCounter").textContent = "Fotka sa nenačítala";
    }
  });
  [...$("thumbs").children].forEach((b, j) => b.classList.toggle("active", j === state.imgIndex));
}
$("prevImg").addEventListener("click", () => setImage(state.imgIndex - 1));
$("nextImg").addEventListener("click", () => setImage(state.imgIndex + 1));
document.addEventListener("keydown", (e) => {
  if ($("listing").hidden || document.activeElement === $("guessInput")) return;
  if (e.key === "ArrowLeft" && document.activeElement !== $("slider")) setImage(state.imgIndex - 1);
  if (e.key === "ArrowRight" && document.activeElement !== $("slider")) setImage(state.imgIndex + 1);
});

// --- Posúvač a tip ---
function sliderToPrice(v) {
  const [min, max] = state.range;
  return Math.exp(Math.log(min) + (Math.log(max) - Math.log(min)) * (v / 1000));
}
function priceToSlider(p) {
  const [min, max] = state.range;
  const clamped = Math.min(Math.max(p, min), max);
  return Math.round(((Math.log(clamped) - Math.log(min)) / (Math.log(max) - Math.log(min))) * 1000);
}
function roundNice(p) {
  const step = p < 100 ? 1 : p < 1000 ? 5 : p < 10000 ? 50 : p < 100000 ? 500 : 1000;
  return Math.max(1, Math.round(p / step) * step);
}
function setGuess(p) {
  state.guess = roundNice(p);
  $("guessInput").value = state.guess.toLocaleString("sk-SK");
}
$("slider").addEventListener("input", (e) => setGuess(sliderToPrice(+e.target.value)));
$("guessInput").addEventListener("input", (e) => {
  const n = parseInt(e.target.value.replace(/\D/g, ""), 10);
  if (n > 0) { state.guess = n; $("slider").value = priceToSlider(n); }
});
$("guessInput").addEventListener("blur", () => setGuess(state.guess));
$("guessInput").addEventListener("keydown", (e) => { if (e.key === "Enter") submitGuess(); });
$("guessBtn").addEventListener("click", submitGuess);

// Body: 1000 za presný tip, 0 ak si mimo 3-násobne a viac
function scoreFor(guess, actual) {
  const err = Math.abs(Math.log(guess / actual));
  if (err < 0.02) return 1000;
  return Math.max(0, Math.round(1000 * (1 - err / Math.log(3))));
}

// Číselná os: kde bol tvoj tip a kde skutočná cena (rovnaká logaritmická škála ako posúvač)
function showTrack(guess, actual) {
  const g = priceToSlider(guess) / 10;
  const a = priceToSlider(actual) / 10;
  $("pinGuess").style.left = g + "%";
  $("pinActual").style.left = a + "%";
  $("trackGap").style.left = Math.min(g, a) + "%";
  $("trackGap").style.width = Math.abs(g - a) + "%";
  $("pinGuessLabel").textContent = "tvoj tip " + fmt(guess, state.currency);
  // aby sa popisky neprekrývali, tip dáme nad os a cenu pod ňu, ak sú blízko
  const shift = (x) => (x < 12 ? "-10%" : x > 88 ? "-90%" : "-50%");
  $("pinGuess").style.transform = `translateX(${shift(g)})`;
  $("pinActual").style.transform = `translateX(${shift(a)})`;
}

function submitGuess() {
  if (!$("resultPanel").hidden || !state.item) return;
  const { price, url, title } = state.item;
  const guess = state.guess;
  const points = scoreFor(guess, price);
  const diff = ((guess - price) / price) * 100;
  state.total += points;
  state.history.push({ title, guess, price, points, currency: state.currency });

  $("guessPanel").hidden = true;
  $("resultPanel").hidden = false;
  showTrack(guess, price);
  $("resActual").textContent = fmt(price, state.currency);
  $("resVerdict").textContent = Math.abs(diff) < 2
    ? "Presne! 🎯"
    : `${diff > 0 ? "Prestrelil si" : "Podstrelil si"} o ${Math.abs(diff).toFixed(0)} %`;
  const pts = $("resPoints");
  pts.textContent = `+${points} b`;
  pts.className = "points " + (points >= 700 ? "good" : points >= 300 ? "mid" : "bad");
  $("resLink").href = url;
  $("totalScore").textContent = `${state.total} b`;
  $("nextBtn").textContent = state.round >= ROUNDS ? "Zobraziť výsledok" : "Ďalší inzerát";
  $("nextBtn").focus();
}

$("nextBtn").addEventListener("click", () => {
  if (state.round >= ROUNDS) endGame();
  else loadRound();
});

function endGame() {
  const key = `best-${state.category}-${state.tier}`;
  const best = store.get(key, 0);
  const isRecord = state.total > best;
  if (isRecord) store.set(key, state.total);

  $("endScore").textContent = `${state.total} b`;
  const max = ROUNDS * 1000;
  $("endMsg").textContent = (isRecord ? "Nový rekord! " : "") +
    (state.total > max * 0.8 ? "Si skutočný odhadca. 🏆" : state.total > max * 0.5 ? "Slušný odhad!" : "Ceny vedia prekvapiť, skús znova.");
  const list = $("endList");
  list.replaceChildren();
  for (const h of state.history) {
    const li = document.createElement("li");
    const left = document.createElement("div");
    left.textContent = h.title;
    const small = document.createElement("div");
    small.className = "muted";
    small.textContent = `tip ${fmt(h.guess, h.currency)} · skutočne ${fmt(h.price, h.currency)}`;
    left.append(small);
    const pts = document.createElement("b");
    pts.textContent = `${h.points} b`;
    li.append(left, pts);
    list.append(li);
  }
  show("screenEnd");
}

updateHome();
