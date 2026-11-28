// アプリ全体の制御(画面の切り替え・曲一覧・読み込み)

const screens = {
  list: document.getElementById("screen-list"),
  player: document.getElementById("screen-player"),
};
const fileInput = document.getElementById("file-input");
const songListEl = document.getElementById("song-list");
const emptyEl = document.getElementById("empty-message");
const messageEl = document.getElementById("message");

// 指定した名前の画面だけを表示し、他は隠す
function showScreen(name) {
  for (const [key, el] of Object.entries(screens)) {
    el.hidden = key !== name;
  }
  window.scrollTo(0, 0);
}

// 一覧画面の上にお知らせを出す(type: "ok" か "error")
function showMessage(lines, type) {
  messageEl.className = "message " + type;
  messageEl.replaceChildren(...lines.map((t) => Object.assign(document.createElement("div"), { textContent: t })));
  messageEl.hidden = false;
}

// ===== 曲一覧 =====

const INSTRUMENT_LABEL = { bass: "ベース", guitar: "ギター" };

async function renderSongList() {
  const records = await getAllSongs();
  songListEl.replaceChildren();
  emptyEl.hidden = records.length > 0;

  for (const record of records) {
    const { song } = record;
    const li = document.createElement("li");
    li.className = "song-item";

    // 曲名部分(タップで譜面画面へ)
    const open = document.createElement("button");
    open.className = "song-open";
    const parts = song.parts.map((p) => p.name || INSTRUMENT_LABEL[p.instrument] || "パート").join(" / ");
    open.innerHTML = `<span class="song-name"></span><span class="song-meta"></span>`;
    open.querySelector(".song-name").textContent = song.title;
    open.querySelector(".song-meta").textContent =
      [song.artist, parts, `${measureCount(song)}小節`, `BPM ${song.bpm}`].filter(Boolean).join(" ・ ");
    open.addEventListener("click", () => openSong(record.id));

    // 削除ボタン
    const del = document.createElement("button");
    del.className = "btn song-delete";
    del.textContent = "削除";
    del.setAttribute("aria-label", `${song.title} を削除`);
    del.addEventListener("click", async () => {
      if (!confirm(`「${song.title}」をこの端末から削除しますか?\n(元のファイルは消えません)`)) return;
      await deleteSong(record.id);
      showMessage([`「${song.title}」を削除しました`], "ok");
      renderSongList();
    });

    li.append(open, del);
    songListEl.append(li);
  }
}

// ===== 読み込み =====

// テキスト(JSONの中身)を1曲ぶん取り込む。結果の説明文を返す。
async function importSongText(text, fileName) {
  const { song, errors } = parseSong(text);
  if (errors.length > 0) {
    return { ok: false, lines: [`✕ ${fileName} は読み込めませんでした:`, ...errors.map((e) => "  ・" + e)] };
  }
  const result = await saveSong(song);
  return { ok: true, lines: [`✓ 「${song.title}」を${result === "updated" ? "上書き保存" : "追加"}しました`] };
}

document.getElementById("btn-import").addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", async () => {
  const files = Array.from(fileInput.files);
  const lines = [];
  let allOk = true;
  for (const file of files) {
    const r = await importSongText(await file.text(), file.name);
    lines.push(...r.lines);
    if (!r.ok) allOk = false;
  }
  fileInput.value = ""; // 同じファイルをもう一度選べるようにリセット
  if (lines.length) showMessage(lines, allOk ? "ok" : "error");
  renderSongList();
});

// ===== 譜面画面 =====

const partTabsEl = document.getElementById("part-tabs");
const tabAreaEl = document.getElementById("tab-area");

// 今開いている曲と、表示中のパート番号
const current = { song: null, partIndex: 0 };

async function openSong(id) {
  const record = await getSong(id);
  if (!record) return;
  const { song } = record;
  current.song = song;
  current.partIndex = 0;
  document.getElementById("song-title").textContent = song.title;
  document.getElementById("song-info").textContent =
    [song.artist, `BPM ${song.bpm}`, `${song.timeSignature[0]}/${song.timeSignature[1]}拍子`].filter(Boolean).join(" ・ ");
  setupControls(song);
  renderPartTabs();
  showPart(0);
  showScreen("player");
}

// パート切り替えボタンを作る
function renderPartTabs() {
  const parts = current.song.parts;
  partTabsEl.replaceChildren();
  partTabsEl.hidden = parts.length < 2;
  parts.forEach((part, i) => {
    const b = document.createElement("button");
    b.className = "part-tab";
    b.setAttribute("role", "tab");
    b.textContent = `${part.name || INSTRUMENT_LABEL[part.instrument] || "パート" + (i + 1)}(${part.tuning.length}弦)`;
    b.addEventListener("click", () => showPart(i));
    partTabsEl.append(b);
  });
}

function showPart(index) {
  stopPlayback(); // 再生中にパートを変えたら一度止める
  current.partIndex = index;
  partTabsEl.querySelectorAll(".part-tab").forEach((b, i) => b.setAttribute("aria-selected", String(i === index)));
  renderTab(tabAreaEl, current.song, current.song.parts[index]);
  markStartMeasure(Number(startSelect.value) || 0);
}

document.getElementById("btn-back").addEventListener("click", () => {
  stopPlayback();
  showScreen("list");
});

// ===== 再生の操作 =====

const playBtn = document.getElementById("btn-play");
const positionEl = document.getElementById("position");
const startSelect = document.getElementById("start-measure");
const bpmValueEl = document.getElementById("bpm-value");
const bpmSlider = document.getElementById("bpm-slider");
const octaveCheck = document.getElementById("octave-up");

const BPM_MIN = 30;
const BPM_MAX = 240;

// 曲を開いたときに操作部分を準備する(openSong から呼ぶ)
function setupControls(song) {
  stopPlayback();
  current.starts = measureStarts(song); // 各小節の開始位置(拍)
  startSelect.replaceChildren();
  for (let i = 0; i < measureCount(song); i++) {
    const label = measureLabel(song, i);
    startSelect.append(new Option(`${i + 1}小節目${label ? " " + label : ""}`, String(i)));
  }
  setBpm(song.bpm);
  positionEl.textContent = `- / ${measureCount(song)}`;
}

function setBpm(bpm) {
  bpm = Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(bpm)));
  current.bpm = bpm;
  bpmValueEl.textContent = bpm;
  bpmSlider.value = bpm;
  AudioEngine.setBpm(bpm);
}

document.getElementById("bpm-down").addEventListener("click", () => setBpm(current.bpm - 1));
document.getElementById("bpm-up").addEventListener("click", () => setBpm(current.bpm + 1));
bpmSlider.addEventListener("input", () => setBpm(Number(bpmSlider.value)));

// 「1オクターブ上」:スマホ・タブレット(指で操作する端末)では最初からオン。選んだ状態はブラウザに覚えておく
// (スマホのスピーカーは低い音がほとんど出ないため。ベースの4弦の低い音は 40〜60Hz しかない)
try {
  const saved = localStorage.getItem("octaveUp");
  octaveCheck.checked = saved !== null ? saved === "1" : matchMedia("(pointer: coarse)").matches;
} catch (e) { /* 読めなければ初期状態のまま */ }
AudioEngine.setOctaveUp(octaveCheck.checked);
octaveCheck.addEventListener("change", () => {
  AudioEngine.setOctaveUp(octaveCheck.checked);
  try { localStorage.setItem("octaveUp", octaveCheck.checked ? "1" : "0"); } catch (e) { /* 無視 */ }
});

// 音色の選択。選んだものはこのブラウザに覚えておく(次に開いたときもそのまま)
const toneSelect = document.getElementById("tone-select");
for (const t of AudioEngine.toneList()) toneSelect.append(new Option(t.label, t.id));
try { toneSelect.value = localStorage.getItem("tone") || "soft"; } catch (e) { toneSelect.value = "soft"; }
if (!toneSelect.value) toneSelect.value = "soft";
AudioEngine.setTone(toneSelect.value);
toneSelect.addEventListener("change", () => {
  AudioEngine.setTone(toneSelect.value);
  try { localStorage.setItem("tone", toneSelect.value); } catch (e) { /* 保存できなくても動作は続ける */ }
});

playBtn.addEventListener("click", () => {
  if (AudioEngine.isPlaying()) stopPlayback();
  else startPlayback(Number(startSelect.value));
});

// ⚙ボタン:設定部分を開く/閉じる(開いているかどうかはブラウザに覚えておく)
const controlsEl = document.getElementById("controls");
const moreBtn = document.getElementById("btn-more");
function setControlsOpen(open) {
  controlsEl.classList.toggle("open", open);
  moreBtn.setAttribute("aria-expanded", String(open));
  moreBtn.setAttribute("aria-label", open ? "設定を閉じる" : "設定を開く");
  try { localStorage.setItem("controlsOpen", open ? "1" : "0"); } catch (e) { /* 無視 */ }
}
moreBtn.addEventListener("click", () => setControlsOpen(!controlsEl.classList.contains("open")));
try { setControlsOpen(localStorage.getItem("controlsOpen") === "1"); } catch (e) { setControlsOpen(false); }

// 開始小節のメニューを変えたら、譜面の目印も動かす
startSelect.addEventListener("change", () => markStartMeasure(Number(startSelect.value)));

// ===== 自動スクロールのオン/オフ(このブラウザに覚えておく) =====
const autoScrollCheck = document.getElementById("auto-scroll");
try { autoScrollCheck.checked = localStorage.getItem("autoScroll") !== "off"; } catch (e) { autoScrollCheck.checked = true; }
autoScrollCheck.addEventListener("change", () => {
  try { localStorage.setItem("autoScroll", autoScrollCheck.checked ? "on" : "off"); } catch (e) { /* 無視 */ }
  if (autoScrollCheck.checked && current.playingMeasure != null) scrollToMeasure(current.playingMeasure);
});

let rafId = null; // 画面更新の予約番号(二重に動かないようにするため)

async function startPlayback(fromMeasure) {
  const song = current.song;
  try {
    await AudioEngine.play({
      song,
      part: song.parts[current.partIndex],
      fromBeat: measureStarts(song)[fromMeasure],
      bpm: current.bpm,
      onEnd: stopPlayback, // 曲の最後まで行ったら止める
    });
  } catch (e) {
    // 何も起きないままにせず、どうすればいいかを伝える
    stopPlayback();
    alert("音を出す準備ができませんでした。\nもう一度 ▶ を押してください。\nそれでも鳴らないときは、アプリを一度閉じて開き直してください。\n\n(詳しい理由: " + e.message + ")");
    return;
  }
  playBtn.textContent = "■";
  playBtn.setAttribute("aria-label", "停止");
  current.playingMeasure = null;
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(updatePosition);
}

function stopPlayback() {
  AudioEngine.stop();
  cancelAnimationFrame(rafId);
  playBtn.textContent = "▶";
  playBtn.setAttribute("aria-label", "再生");
  highlightMeasure(null);
}

// 再生中、画面の更新(1秒に約60回)に合わせて「今何小節目か」を調べて表示する
function updatePosition() {
  const beat = AudioEngine.currentBeat();
  if (beat === null) return; // 止まったら更新終了
  const song = current.song;
  const measure = measureAtBeat(current.starts, beat);
  if (measure !== current.playingMeasure) {
    positionEl.textContent = `${measure + 1} / ${measureCount(song)}`;
    highlightMeasure(measure);
    if (autoScrollCheck.checked) scrollToMeasure(measure);
  }
  rafId = requestAnimationFrame(updatePosition);
}

// ===== 小節のハイライト・目印・スクロール =====

const measureEl = (index) => tabAreaEl.querySelector(`.measure[data-measure="${index}"]`);

// 再生中の小節を黄色くする(null なら全部消す)
function highlightMeasure(index) {
  current.playingMeasure = index;
  tabAreaEl.querySelectorAll(".measure.playing").forEach((el) => el.classList.remove("playing"));
  if (index != null) measureEl(index)?.classList.add("playing");
}

// 「ここから再生する」小節に目印(左の青い線)を付ける
function markStartMeasure(index) {
  tabAreaEl.querySelectorAll(".measure.start-mark").forEach((el) => el.classList.remove("start-mark"));
  measureEl(index)?.classList.add("start-mark");
}

// 小節が画面の見える範囲(上の見出しと下の操作部分の間)から外れそうなら、見やすい位置までスクロール
function scrollToMeasure(index) {
  const el = measureEl(index);
  if (!el) return;
  const top = screens.player.querySelector(".topbar").getBoundingClientRect().bottom;
  const bottom = screens.player.querySelector(".controls").getBoundingClientRect().top;
  const r = el.getBoundingClientRect();
  const margin = 16;
  if (r.top < top + margin || r.bottom > bottom - margin) {
    // 見える範囲の上から1/4あたりに来るようにする(先の小節も見えるように)
    const target = window.scrollY + r.top - top - (bottom - top) / 4;
    window.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  }
}

// ===== 小節をタップ → その小節の頭へ =====
// 再生中ならそこから再生し直す。止まっているときは「開始小節」をそこにする。
tabAreaEl.addEventListener("click", (event) => {
  const el = event.target.closest(".measure");
  if (!el) return;
  const index = Number(el.dataset.measure);
  startSelect.value = String(index);
  markStartMeasure(index);
  if (AudioEngine.isPlaying()) startPlayback(index);
});

// ===== 起動 =====
showScreen("list");

// Service Worker を登録(オフラインでも開けるようにする)。対応していないブラウザでは何もしない
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("Service Worker を登録できませんでした", e));
}
// 保存した曲を、ブラウザが勝手に消さないようにお願いする(容量が足りないときなどの自動削除を防ぐ)
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}
renderSongList().catch((e) => showMessage(["保存場所を開けませんでした: " + e.message], "error"));
