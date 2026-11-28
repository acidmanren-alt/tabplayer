// TAB譜の描画
// 1小節ごとに小さな絵(SVG)を作って並べる。SVG は線や文字で絵を描く仕組みで、拡大してもぼやけない。
// 各小節には data-measure="小節番号(0始まり)" を付けておき、後でハイライトやタップに使う。

const SVG_NS = "http://www.w3.org/2000/svg";

// 描画の寸法(SVG内の単位。実際の表示サイズは画面幅に合わせて自動で拡大縮小される)
const TAB = {
  width: 240,       // 1小節の幅
  padX: 14,         // 左右の余白
  chordRow: 20,     // コード名を書く段の高さ
  numberRow: 12,    // 小節番号の段
  stringGap: 16,    // 弦と弦の間隔
  padBottom: 12,    // 下の余白
};

// SVG の部品を作る小道具。attrs は { x: 10, y: 20 } のような属性
function svgEl(tag, attrs = {}, text) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

// container の中に、パート1つ分のTAB譜を描く
function renderTab(container, song, part) {
  container.replaceChildren();
  const total = measureCount(song);
  let prevBeats = song.timeSignature[0];
  for (let i = 0; i < total; i++) {
    // パートによって小節数が違う場合は、足りない分を空の小節として描く
    const measure = part.measures[i] || { notes: [] };
    const beats = measureBeats(song, i);
    // 拍子が変わる小節には「2/4」のような表示を出す
    const meter = beats !== prevBeats ? `${beats}/${song.timeSignature[1]}` : "";
    prevBeats = beats;
    container.append(renderMeasure(measure, i, beats, part.tuning.length, measureLabel(song, i), meter));
  }
}

function renderMeasure(measure, index, beats, stringCount, label = "", meter = "") {
  const top = TAB.chordRow + TAB.numberRow;
  const height = top + TAB.stringGap * (stringCount - 1) + TAB.padBottom;
  const innerW = TAB.width - TAB.padX * 2;
  // 拍の位置 → 横の座標
  const xOf = (beat) => TAB.padX + (beat / beats) * innerW + 6;
  // 弦番号(1=一番上の線) → 縦の座標
  const yOf = (string) => top + (string - 1) * TAB.stringGap;

  const svg = svgEl("svg", {
    viewBox: `0 0 ${TAB.width} ${height}`,
    class: "measure",
    "data-measure": index,
    role: "button",
    "aria-label": `${index + 1}小節目`,
  });

  // 背景(ハイライト用。CSSで色を付ける)
  svg.append(svgEl("rect", { class: "measure-bg", x: 0, y: 0, width: TAB.width, height }));

  // 小節番号と、セクション名(Intro・Chorus など)
  const numY = TAB.chordRow + TAB.numberRow - 3;
  svg.append(svgEl("text", { class: "measure-number", x: 2, y: numY }, String(index + 1)));
  if (label) svg.append(svgEl("text", { class: "section-label", x: 4, y: TAB.chordRow - 4 }, label));
  if (meter) svg.append(svgEl("text", { class: "meter", x: TAB.width - 4, y: numY }, meter));

  // コード名(セクション名と重ならないよう、セクション名がある小節では少し右へ)
  for (const c of measure.chords || []) {
    const x = label && c.beat === 0 ? xOf(c.beat) + label.length * 8 + 6 : xOf(c.beat);
    svg.append(svgEl("text", { class: "chord", x, y: TAB.chordRow - 4 }, c.name));
  }

  // 拍の目印(薄い縦線)
  for (let b = 1; b < beats; b++) {
    const x = TAB.padX + (b / beats) * innerW;
    svg.append(svgEl("line", { class: "beat-line", x1: x, x2: x, y1: yOf(1), y2: yOf(stringCount) }));
  }

  // 弦(横線)
  for (let s = 1; s <= stringCount; s++) {
    svg.append(svgEl("line", { class: "string-line", x1: 0, x2: TAB.width, y1: yOf(s), y2: yOf(s) }));
  }

  // 小節線(左右の縦線)
  for (const [x, cls] of [[1, "bar-line bar-start"], [TAB.width - 0.5, "bar-line"]]) {
    svg.append(svgEl("line", { class: cls, x1: x, x2: x, y1: yOf(1), y2: yOf(stringCount) }));
  }

  // フレット番号。線の上に背景色の四角を敷いて、数字を読みやすくする
  // ゴーストノートは「X」、アクセントは数字の上に「>」、スライドは斜めの線で表す
  for (const n of measure.notes) {
    const x = xOf(n.beat);
    const y = yOf(n.string);
    const text = n.ghost ? "X" : String(n.fret);
    const w = text.length * 7 + 4;
    svg.append(svgEl("rect", { class: "note-bg", x: x - w / 2, y: y - 7, width: w, height: 14, rx: 3 }));
    svg.append(svgEl("text", { class: n.ghost ? "note ghost" : "note", x, y: y + 4.5 }, text));
    if (n.accent) svg.append(svgEl("text", { class: "accent", x, y: y - 8 }, ">"));
    if (n.slide === "in") svg.append(svgEl("line", { class: "slide", x1: x - w / 2 - 7, y1: y + 4, x2: x - w / 2 - 1, y2: y - 4 }));
    if (n.slide === "next" || n.slide === "up") svg.append(svgEl("line", { class: "slide", x1: x + w / 2 + 1, y1: y + 4, x2: x + w / 2 + 7, y2: y - 4 }));
    if (n.slide === "down") svg.append(svgEl("line", { class: "slide", x1: x + w / 2 + 1, y1: y - 4, x2: x + w / 2 + 7, y2: y + 4 }));
  }

  return svg;
}
