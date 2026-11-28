// 曲データ(JSON)のチェック
// 読み込んだファイルが正しい形式かを調べ、問題があれば日本語のメッセージで返す。

// 文字列のJSONを読み取り、チェックする。
// 戻り値: { song: 曲データ, errors: [] }  ※errors が空ならOK
function parseSong(text) {
  let song;
  try {
    song = JSON.parse(text);
  } catch (e) {
    return { song: null, errors: ["JSONとして読めません(カンマや括弧の抜けがないか確認してください): " + e.message] };
  }
  return { song, errors: validateSong(song) };
}

function validateSong(song) {
  const errors = [];
  const isNum = (v) => typeof v === "number" && Number.isFinite(v);

  if (!song || typeof song !== "object") return ["中身が空、または形式が違います"];
  if (song.format !== "tabplayer-song") errors.push('"format": "tabplayer-song" がありません');
  if (typeof song.title !== "string" || song.title.trim() === "") errors.push('"title"(曲名)がありません');
  if (!isNum(song.bpm) || song.bpm <= 0) errors.push('"bpm" は正の数にしてください');

  const ts = song.timeSignature;
  if (!Array.isArray(ts) || ts.length !== 2 || !isNum(ts[0]) || !isNum(ts[1])) {
    errors.push('"timeSignature" は [4, 4] のように書いてください');
  }
  const beatsPerMeasure = Array.isArray(ts) && isNum(ts[0]) ? ts[0] : 4;

  if (!Array.isArray(song.parts) || song.parts.length === 0) {
    errors.push('"parts"(パート)が1つもありません');
    return errors;
  }

  song.parts.forEach((part, pi) => {
    const where = `パート${pi + 1}(${part && part.name ? part.name : "名前なし"})`;
    if (!part || typeof part !== "object") { errors.push(`${where}: 形式が違います`); return; }
    if (!Array.isArray(part.tuning) || part.tuning.length < 1) {
      errors.push(`${where}: "tuning"(各弦の音)がありません`);
      return;
    }
    part.tuning.forEach((n, si) => {
      if (noteNameToMidi(n) === null) errors.push(`${where}: tuning の ${si + 1}弦 "${n}" が読めません(例: "E1", "A2", "F#3")`);
    });
    if (!Array.isArray(part.measures)) { errors.push(`${where}: "measures"(小節)がありません`); return; }

    part.measures.forEach((m, mi) => {
      const mw = `${where} ${mi + 1}小節目`;
      if (!m || !Array.isArray(m.notes)) { errors.push(`${mw}: "notes" がありません(音がない小節は "notes": [] と書く)`); return; }
      m.notes.forEach((n, ni) => {
        const nw = `${mw} ${ni + 1}個目の音`;
        if (!isNum(n.beat) || n.beat < 0 || n.beat >= beatsPerMeasure) errors.push(`${nw}: "beat" は 0 以上 ${beatsPerMeasure} 未満にしてください`);
        if (!isNum(n.len) || n.len <= 0) errors.push(`${nw}: "len"(長さ)は正の数にしてください`);
        if (!Number.isInteger(n.string) || n.string < 1 || n.string > part.tuning.length) errors.push(`${nw}: "string" は 1〜${part.tuning.length} にしてください`);
        if (!Number.isInteger(n.fret) || n.fret < 0 || n.fret > 30) errors.push(`${nw}: "fret" は 0〜30 の整数にしてください`);
      });
    });
  });

  // エラーが多すぎると読めないので先頭だけにする
  if (errors.length > 10) return errors.slice(0, 10).concat([`…ほか ${errors.length - 10} 件`]);
  return errors;
}

// 音名("E1" "F#3" "Bb2" など)を MIDI ノート番号に変換。読めなければ null。
// MIDI番号は音の高さを表す数字で、A4(ラ)=69。1増えると半音上がる。
function noteNameToMidi(name) {
  if (typeof name !== "string") return null;
  const m = name.trim().match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!m) return null;
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
  const accidental = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  return (Number(m[3]) + 1) * 12 + base + accidental;
}

// 曲の小節数(パートの中で一番長いもの)
function measureCount(song) {
  return Math.max(...song.parts.map((p) => p.measures.length));
}
