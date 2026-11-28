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
  const beats = song.timeSignature[0];
  const total = measureCount(song);
  for (let i = 0; i < total; i++) {
    // パートによって小節数が違う場合は、足りない分を空の小節として描く
    const measure = part.measures[i] || { notes: [] };
    container.append(renderMeasure(measure, i, beats, part.tuning.length));
  }
}

function renderMeasure(measure, index, beats, stringCount) {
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

  // 小節番号
  svg.append(svgEl("text", { class: "measure-number", x: 2, y: TAB.chordRow + TAB.numberRow - 3 }, String(index + 1)));

  // コード名
  for (const c of measure.chords || []) {
    svg.append(svgEl("text", { class: "chord", x: xOf(c.beat), y: TAB.chordRow - 4 }, c.name));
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
  for (const n of measure.notes) {
    const x = xOf(n.beat);
    const y = yOf(n.string);
    const label = String(n.fret);
    const w = label.length * 7 + 4;
    svg.append(svgEl("rect", { class: "note-bg", x: x - w / 2, y: y - 7, width: w, height: 14, rx: 3 }));
    svg.append(svgEl("text", { class: "note", x, y: y + 4.5 }, label));
  }

  return svg;
}
