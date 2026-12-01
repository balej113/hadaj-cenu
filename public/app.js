// Hádaj cenu – logika hry v prehliadači
const ROUNDS = 5;
const TIERS = {
  auta: { lacne: [500, 8000], stredne: [8000, 40000], drahe: [40000, 600000] },
  hodinky: { lacne: [20, 300], stredne: [300, 3000], drahe: [3000, 150000] },
  cokolvek: { lacne: [1, 50], stredne: [50, 500], drahe: [500, 30000] },
};
const CATEGORY_NAMES = { auta: "Autá", hodinky: "Hodinky", cokolvek: "Čokoľvek" };
const TIER_NAMES = { lacne: "Lacné", stredne: "Stredné", drahe: "Drahé" };

const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.round(n).toLocaleString("sk-SK") + " €";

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
  source: null,    // "ebay" alebo "local" (zistí sa pri prvom kole)
  item: null,
  imgIndex: 0,
  range: [0, 0],
  guess: 0,
};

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
  document.querySelectorAll("[data-range]").forEach((el) => {
    const [a, b] = tiers[el.dataset.range];
    el.textContent = `${fmt(a)} – ${fmt(b)}`;
  });
  $("startBtn").disabled = !(state.category && state.tier);
  const best = state.category && state.tier && store.get(`best-${state.category}-${state.tier}`, null);
  $("bestScore").textContent = best ? `Tvoj rekord v tejto kategórii: ${best} b` : "";
}

document.querySelectorAll("[data-category]").forEach((b) =>
  b.addEventListener("click", () => { state.category = b.dataset.category; updateHome(); }));
document.querySelectorAll("[data-tier]").forEach((b) =>
  b.addEventListener("click", () => { state.tier = b.dataset.tier; updateHome(); }));

$("startBtn").addEventListener("click", startGame);
$("againBtn").addEventListener("click", startGame);
$("menuBtn").addEventListener("click", () => { show("screenHome"); updateHome(); });
$("homeBtn").addEventListener("click", () => { show("screenHome"); updateHome(); });

// --- Komunikácia s Netlify funkciou ---
async function api(params) {
  const res = await fetch("/api/ebay?" + new URLSearchParams(params));
  let data;
  try { data = await res.json(); } catch { throw new Error("Server neodpovedá správne (" + res.status + ")."); }
  if (!res.ok) throw new Error(data.error || "Chyba " + res.status);
  return data;
}

// --- Záložný režim: vlastná databáza + fotky z Wikipédie ---
// Používa sa, keď eBay ešte nie je nastavený (chýbajú kľúče) alebo neodpovedá.
let localData = null;
async function loadLocalData() {
  if (!localData) {
    const res = await fetch("data.json");
    if (!res.ok) throw new Error("Nepodarilo sa načítať databázu.");
    localData = await res.json();
  }
  return localData;
}

const WIKI = "https://en.wikipedia.org/api/rest_v1/page/";
const BAD_IMAGE = /logo|emblem|badge|map|diagram|signature|chart|icon|flag/i;

async function wikiImages(titles) {
  for (const title of titles) {
    const slug = encodeURIComponent(title.replace(/ /g, "_"));
    const get = (path) => fetch(WIKI + path + slug).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [summary, media] = await Promise.all([get("summary/"), get("media-list/")]);
    const images = [];
    const names = new Set();
    const add = (src) => {
      if (!src) return;
      if (src.startsWith("//")) src = "https:" + src;
      const name = decodeURIComponent(src.split("/").pop()).replace(/^\d+px-/, "");
      if (names.has(name) || !/\.jpe?g$/i.test(name) || BAD_IMAGE.test(name)) return;
      names.add(name);
      images.push(src);
    };
    const orig = summary?.originalimage;
    add(orig && orig.width <= 2500 ? orig.source : summary?.thumbnail?.source);
    for (const m of media?.items || []) {
      if (m.type !== "image" || !m.srcset?.length) continue;
      add(m.srcset[m.srcset.length - 1].src);
      if (images.length >= 8) break;
    }
    if (images.length) return { images, url: summary?.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${slug}` };
  }
  return null;
}

async function loadLocalItem() {
  const all = (await loadLocalData()).filter((x) => x.cat === state.category && x.tier === state.tier);
  for (let attempt = 0; attempt < 5; attempt++) {
    let fresh = all.filter((x) => !seen.has(x.id));
    if (!fresh.length) {           // všetko videné → začneme odznova
      all.forEach((x) => seen.delete(x.id));
      fresh = all;
    }
    const entry = fresh[Math.floor(Math.random() * fresh.length)];
    markSeen(entry.id);
    const wiki = await wikiImages(entry.wiki);
    if (!wiki) continue;           // bez fotky preskočíme
    return {
      id: entry.id,
      title: entry.title,
      price: entry.price,
      currency: "EUR",
      condition: null,
      brand: null,
      shortDescription: "Cena je približná trhová cena. Fotky sú ilustračné fotky tohto modelu z Wikipédie.",
      aspects: Object.entries(entry.specs).map(([name, value]) => ({ name, value })),
      location: null,
      images: wiki.images,
      url: wiki.url,
    };
  }
  throw new Error("Nepodarilo sa načítať fotky z Wikipédie. Skontroluj pripojenie a skús znova.");
}

async function loadEbayItem() {
  for (let i = 0; i < 4; i++) {
    const id = await nextItemId();
    markSeen(id);
    const candidate = await api({ action: "item", id });
    if (candidate.images.length && candidate.price > 0) return candidate;
  }
  throw new Error("Nepodarilo sa načítať inzerát.");
}

function setSourceUI() {
  const local = state.source === "local";
  $("footerSource").innerHTML = local
    ? 'Školský projekt · ceny: vlastná databáza · fotky: <a href="https://www.wikipedia.org/" target="_blank" rel="noopener">Wikipédia</a>'
    : 'Školský projekt · dáta cez oficiálne <a href="https://developer.ebay.com/" target="_blank" rel="noopener">eBay Browse API</a>';
  $("resLink").textContent = local ? "Viac o tomto modeli na Wikipédii ↗" : "Pozrieť inzerát na eBay ↗";
  $("loadingText").textContent = local ? "Načítavam…" : "Hľadám inzerát na eBay…";
}

async function nextItemId() {
  for (let attempt = 0; attempt < 4; attempt++) {
    const id = state.pool.shift();
    if (id) return id;
    const data = await api({ action: "search", category: state.category, tier: state.tier });
    state.range = data.range;
    state.pool = data.ids.filter((x) => !seen.has(x)).sort(() => Math.random() - 0.5);
  }
  throw new Error("Nenašiel sa žiadny nový inzerát. Skús inú úroveň alebo kategóriu.");
}

// --- Priebeh hry ---
function startGame() {
  Object.assign(state, { round: 0, total: 0, history: [], pool: [], range: TIERS[state.category][state.tier] });
  show("screenGame");
  loadRound();
}

async function loadRound() {
  state.round++;
  $("roundLabel").textContent = `Kolo ${state.round}/${ROUNDS}`;
  $("totalScore").textContent = `${state.total} b`;
  $("listing").hidden = true;
  $("error").hidden = true;
  $("loading").hidden = false;

  try {
    let item = null;
    if (state.source !== "local") {
      try {
        item = await loadEbayItem();
        state.source = "ebay";
      } catch (e) {
        if (state.source === "ebay") throw e; // eBay už fungoval, je to len dočasná chyba
        state.source = "local";              // eBay nie je nastavený → záložný režim
      }
      setSourceUI();
    }
    if (state.source === "local") item = await loadLocalItem();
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
  for (const a of it.aspects) {
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = a.name;
    dd.textContent = a.value;
    dl.append(dt, dd);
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
    img.src = src.replace("s-l1600.", "s-l140.");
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
  $("sliderMin").textContent = fmt(min);
  $("sliderMax").textContent = fmt(max);
  $("slider").value = 500;
  setGuess(sliderToPrice(500));
}

function setImage(i) {
  const imgs = state.item.images;
  state.imgIndex = (i + imgs.length) % imgs.length;
  $("mainImg").src = imgs[state.imgIndex];
  $("mainImg").alt = state.item.title;
  $("imgCounter").textContent = `${state.imgIndex + 1} / ${imgs.length}`;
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

function submitGuess() {
  if (!$("resultPanel").hidden || !state.item) return;
  const { price, url, title } = state.item;
  const guess = state.guess;
  const points = scoreFor(guess, price);
  const diff = ((guess - price) / price) * 100;
  state.total += points;
  state.history.push({ title, guess, price, points });

  $("guessPanel").hidden = true;
  $("resultPanel").hidden = false;
  $("resGuess").textContent = fmt(guess);
  $("resActual").textContent = fmt(price);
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
    li.textContent = `${h.title} – ${h.points} b`;
    const small = document.createElement("div");
    small.className = "muted";
    small.textContent = `tip ${fmt(h.guess)} · skutočne ${fmt(h.price)}`;
    li.append(small);
    list.append(li);
  }
  show("screenEnd");
}

updateHome();
