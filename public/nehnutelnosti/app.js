// Hádaj cenu nehnuteľnosti – všetko beží lokálne, dáta sú v nehnutelnosti.json
const ROUNDS = 5;
const MIN_PRICE = 20000;      // krajné hodnoty posúvača (€)
const MAX_PRICE = 1500000;

const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.round(n).toLocaleString("sk-SK") + " €";

const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* nevadí */ } },
};

const state = { all: [], queue: [], item: null, round: 0, total: 0, history: [], imgIndex: 0, guess: 0 };

function show(screen) {
  for (const s of ["screenHome", "screenGame", "screenEnd"]) $(s).hidden = s !== screen;
  $("scorebox").hidden = screen !== "screenGame";
  window.scrollTo(0, 0);
}

function renderDots() {
  const dots = $("roundDots");
  dots.replaceChildren();
  for (let i = 1; i <= ROUNDS; i++) {
    const d = document.createElement("i");
    d.className = i < state.round ? "done" : i === state.round ? "now" : "";
    dots.append(d);
  }
}

function shuffle(a) {
  const arr = [...a];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

async function loadData() {
  try {
    const res = await fetch("nehnutelnosti.json");
    if (!res.ok) throw new Error();
    state.all = await res.json();
  } catch {
    $("bestScore").textContent = "Nepodarilo sa načítať nehnutelnosti.json. Otvor stránku cez server (napr. Netlify alebo „python3 -m http.server“), nie priamo ako súbor.";
    $("startBtn").disabled = true;
  }
}

function showBest() {
  const best = store.get("best-nehnutelnosti", 0);
  if (best && !$("startBtn").disabled) $("bestScore").textContent = `Tvoj rekord: ${best} b`;
}

function startGame() {
  state.queue = shuffle(state.all);
  Object.assign(state, { round: 0, total: 0, history: [] });
  show("screenGame");
  nextRound();
}

function nextRound() {
  state.round++;
  state.item = state.queue.pop();
  $("totalScore").textContent = `${state.total} b`;
  renderDots();
  renderItem();
}

function renderItem() {
  const it = state.item;
  $("guessPanel").hidden = false;
  $("resultPanel").hidden = true;
  $("title").textContent = it.nazov;

  const tags = $("tags");
  tags.replaceChildren();
  for (const t of [it.typ, "📍 " + it.lokalita]) {
    const span = document.createElement("span");
    span.className = "tag";
    span.textContent = t;
    tags.append(span);
  }

  const dl = $("aspects");
  dl.replaceChildren();
  for (const [k, v] of [["Lokalita", it.lokalita], ["Typ", it.typ], ["Izby", it.izby], ["Rozloha", `${it.rozloha} m²`]]) {
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = k;
    dd.textContent = v;
    dl.append(dt, dd);
  }
  $("desc").textContent = it.popis;

  const thumbs = $("thumbs");
  thumbs.replaceChildren();
  it.obrazky.forEach((src, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", `Fotka ${i + 1}`);
    const img = document.createElement("img");
    img.src = src;
    img.alt = "";
    b.append(img);
    b.onclick = () => setImage(i);
    thumbs.append(b);
  });
  const multi = it.obrazky.length > 1;
  $("prevImg").hidden = $("nextImg").hidden = !multi;
  thumbs.hidden = !multi;
  setImage(0);

  $("sliderMin").textContent = fmt(MIN_PRICE);
  $("sliderMax").textContent = fmt(MAX_PRICE);
  $("slider").value = 500;
  setGuess(sliderToPrice(500));
}

function setImage(i) {
  const imgs = state.item.obrazky;
  state.imgIndex = (i + imgs.length) % imgs.length;
  $("mainImg").src = imgs[state.imgIndex];
  $("mainImg").alt = `${state.item.nazov}, fotka ${state.imgIndex + 1}`;
  $("imgCounter").textContent = `${state.imgIndex + 1} / ${imgs.length}`;
  [...$("thumbs").children].forEach((b, j) => b.classList.toggle("active", j === state.imgIndex));
}

// Logaritmický posúvač – jemné ladenie pri lacných aj drahých nehnuteľnostiach
const sliderToPrice = (v) => Math.exp(Math.log(MIN_PRICE) + (Math.log(MAX_PRICE) - Math.log(MIN_PRICE)) * (v / 1000));
const priceToSlider = (p) => {
  const c = Math.min(Math.max(p, MIN_PRICE), MAX_PRICE);
  return Math.round(((Math.log(c) - Math.log(MIN_PRICE)) / (Math.log(MAX_PRICE) - Math.log(MIN_PRICE))) * 1000);
};
const roundNice = (p) => Math.max(1000, Math.round(p / (p < 200000 ? 1000 : 5000)) * (p < 200000 ? 1000 : 5000));

function setGuess(p) {
  state.guess = roundNice(p);
  $("guessInput").value = state.guess.toLocaleString("sk-SK");
}

// Body: 1000 za presný tip, 0 pri trojnásobnej chybe a viac
function scoreFor(guess, actual) {
  const err = Math.abs(Math.log(guess / actual));
  if (err < 0.02) return 1000;
  return Math.max(0, Math.round(1000 * (1 - err / Math.log(3))));
}

function showTrack(guess, actual) {
  const g = priceToSlider(guess) / 10;
  const a = priceToSlider(actual) / 10;
  $("pinGuess").style.left = g + "%";
  $("pinActual").style.left = a + "%";
  $("trackGap").style.left = Math.min(g, a) + "%";
  $("trackGap").style.width = Math.abs(g - a) + "%";
  $("pinGuessLabel").textContent = "tvoj tip " + fmt(guess);
  const shift = (x) => (x < 12 ? "-10%" : x > 88 ? "-90%" : "-50%");
  $("pinGuess").style.transform = `translateX(${shift(g)})`;
  $("pinActual").style.transform = `translateX(${shift(a)})`;
}

function submitGuess() {
  if (!$("resultPanel").hidden) return;
  const it = state.item;
  const guess = state.guess;
  const points = scoreFor(guess, it.cena);
  const diff = ((guess - it.cena) / it.cena) * 100;
  state.total += points;
  state.history.push({ nazov: it.nazov, guess, cena: it.cena, points });

  $("guessPanel").hidden = true;
  $("resultPanel").hidden = false;
  $("resActual").textContent = fmt(it.cena);
  $("resVerdict").textContent = Math.abs(diff) < 2 ? "Presne! 🎯" : `${diff > 0 ? "Prestrelil si" : "Podstrelil si"} o ${Math.abs(diff).toFixed(0)} %`;
  showTrack(guess, it.cena);
  $("perM2").textContent = `${fmt(it.cena / it.rozloha)} za m²`;
  const pts = $("resPoints");
  pts.textContent = `+${points} b`;
  pts.className = "points " + (points >= 700 ? "good" : points >= 300 ? "mid" : "bad");
  $("totalScore").textContent = `${state.total} b`;
  $("nextBtn").textContent = state.round >= ROUNDS ? "Zobraziť výsledok" : "Ďalšia nehnuteľnosť";
  $("nextBtn").focus();
}

function endGame() {
  const best = store.get("best-nehnutelnosti", 0);
  const record = state.total > best;
  if (record) store.set("best-nehnutelnosti", state.total);
  const max = ROUNDS * 1000;
  $("endScore").textContent = `${state.total} b`;
  $("endMsg").textContent = (record ? "Nový rekord! " : "") +
    (state.total > max * 0.8 ? "Si skutočný odhadca. 🏆" : state.total > max * 0.5 ? "Slušný odhad!" : "Ceny vedia prekvapiť, skús znova.");
  const list = $("endList");
  list.replaceChildren();
  for (const h of state.history) {
    const li = document.createElement("li");
    const left = document.createElement("div");
    left.textContent = h.nazov;
    const small = document.createElement("div");
    small.className = "muted";
    small.textContent = `tip ${fmt(h.guess)} · skutočne ${fmt(h.cena)}`;
    left.append(small);
    const b = document.createElement("b");
    b.textContent = `${h.points} b`;
    li.append(left, b);
    list.append(li);
  }
  show("screenEnd");
}

$("startBtn").addEventListener("click", startGame);
$("againBtn").addEventListener("click", startGame);
$("prevImg").addEventListener("click", () => setImage(state.imgIndex - 1));
$("nextImg").addEventListener("click", () => setImage(state.imgIndex + 1));
$("slider").addEventListener("input", (e) => setGuess(sliderToPrice(+e.target.value)));
$("guessInput").addEventListener("input", (e) => {
  const n = parseInt(e.target.value.replace(/\D/g, ""), 10);
  if (n > 0) { state.guess = n; $("slider").value = priceToSlider(n); }
});
$("guessInput").addEventListener("blur", () => setGuess(state.guess));
$("guessInput").addEventListener("keydown", (e) => { if (e.key === "Enter") submitGuess(); });
$("guessBtn").addEventListener("click", submitGuess);
$("nextBtn").addEventListener("click", () => (state.round >= ROUNDS ? endGame() : nextRound()));

loadData().then(showBest);
