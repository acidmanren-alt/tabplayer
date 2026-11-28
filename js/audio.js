// 音を鳴らす仕組み(Web Audio API)
//
// ■ Karplus-Strong(カープラス・ストロング)法
//   弦をはじいた音を作る有名な方法。
//   1. 短い「ザーッ」という雑音を用意する(=弦をはじいた瞬間の振動)
//   2. それを「少しずつ丸めながら」何度も繰り返す
//   すると雑音がだんだん澄んだ音程のある音になり、自然に小さくなっていく。本物の弦とよく似た変化をする。
//   この計算は少し重いので、音の高さごとに一度だけ作って取っておく(キャッシュ)。
//
// ■ 先読みスケジューリング
//   「今から0.15秒先までに鳴らす音」を少しずつ予約していく方式。
//   予約した音はブラウザが正確な時刻に鳴らしてくれるので、リズムがよれない。

const AudioEngine = (() => {
  let ctx = null;          // AudioContext(音を扱うための大元)
  let master = null;       // 全体の音量
  const bufferCache = new Map();

  const LOOKAHEAD = 0.15;  // 何秒先まで予約するか
  const TICK_MS = 25;      // 何ミリ秒ごとに予約の確認をするか

  // 再生状態
  const state = {
    playing: false,
    bpm: 100,
    anchorTime: 0,   // 基準の時刻(AudioContext の時計)
    anchorBeat: 0,   // その時刻に何拍目だったか
    events: [],      // 鳴らす音の一覧(拍の順)
    index: 0,        // 次に予約する音の番号
    endBeat: 0,      // 曲の終わり(拍)
    octaveUp: false,
    timer: null,
    active: new Set(), // 鳴っている(予約済みの)音
    onEnd: null,
  };

  // ■ iPhone のマナーモード(消音スイッチ)対策
  //   iPhone では、Web Audio の音は「着信音と同じ扱い」で、マナーモード中は鳴らない。
  //   「音楽プレイヤーと同じ扱い」にしてもらうと、マナーモードでも鳴るようになる。
  //   方法1: navigator.audioSession.type = "playback"(新しい Safari が対応)
  //   方法2: 方法1が使えないときは、無音の <audio> を再生しておく
  //          (<audio> 要素は音楽プレイヤー扱いなので、一緒に Web Audio も鳴るようになる)
  let silentAudio = null;

  function makeSilentWavUrl() {
    // 0.5秒ぶんの無音の WAV ファイルを、その場で作る(8000Hz・8bit・モノラル)
    const samples = 4000;
    const buf = new ArrayBuffer(44 + samples);
    const v = new DataView(buf);
    const text = (pos, s) => [...s].forEach((c, i) => v.setUint8(pos + i, c.charCodeAt(0)));
    text(0, "RIFF"); v.setUint32(4, 36 + samples, true); text(8, "WAVE");
    text(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    text(36, "data"); v.setUint32(40, samples, true);
    for (let i = 0; i < samples; i++) v.setUint8(44 + i, 128); // 8bit の 128 = 無音
    return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  }

  function unlockSilentMode() {
    if (navigator.audioSession) {
      try { navigator.audioSession.type = "playback"; return; } catch (e) { /* 方法2へ */ }
    }
    if (!silentAudio) {
      silentAudio = new Audio(makeSilentWavUrl());
      silentAudio.loop = true;
      silentAudio.setAttribute("playsinline", "");
    }
    silentAudio.play().catch(() => { /* 再生できなくても、ふつうのモードでは鳴るので続ける */ });
  }

  // 再生ボタンのタップで呼ぶ(ブラウザは「ユーザー操作のあと」でないと音を出させてくれない)
  // ※iPhone では、タップの直後に「待ち」をはさまずに呼ぶ必要があるので、この関数の最初の部分は同期処理にしてある
  async function ensureContext() {
    unlockSilentMode();
    // iPhone では、ファイル選択などで一度アプリの外に出ると、音の仕組みが「眠ったまま」(interrupted / suspended)になり、
    // 起こそうとしても戻らないことがある。眠っていたら捨てて、このタップの中で新しく作り直す。
    if (ctx && ctx.state !== "running") {
      try { ctx.close(); } catch (e) { /* すでに閉じている */ }
      ctx = null;
      bufferCache.clear();
    }
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      // コンプレッサー:大きすぎる音を抑えて、スマホのスピーカーでも割れにくくする
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.ratio.value = 4;
      master = ctx.createGain();
      master.gain.value = 0.7;
      master.connect(comp).connect(ctx.destination);
    }
    if (ctx.state !== "running") {
      // 起動に2秒以上かかったら、あきらめて理由を伝える(ずっと待ち続けて「進まない」状態にしない)
      await Promise.race([
        ctx.resume(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000)),
      ]).catch(() => {});
      if (ctx.state !== "running") throw new Error("音を出す準備ができませんでした");
    }
  }

  // アプリが裏に回ったら(ファイル選択・ホームに戻るなど)、再生を止めておく
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.playing) {
      stop();
      if (state.onEnd) state.onEnd();
    }
  });

  const midiToFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

  // ■ 音色の設定
  //   pluck:   はじく瞬間の雑音から、この周波数(Hz)より高い成分を減らす。低いほど柔らかい(指の腹で弾いた感じ)
  //   cutoff:  鳴っている音全体にかけるローパスフィルター(高い音をカットする)の周波数 Hz。低いほどこもった優しい音
  //   attack:  音の立ち上がりにかける秒数。少し長くすると「パチッ」という耳障りな感じが減る
  const TONES = {
    soft:   { label: "やわらかめ", bass: { pluck: 500,  cutoff: 1200 }, guitar: { pluck: 1200, cutoff: 2000 }, attack: 0.012 },
    normal: { label: "ふつう",     bass: { pluck: 1200, cutoff: 2500 }, guitar: { pluck: 2500, cutoff: 4000 }, attack: 0.006 },
    bright: { label: "明るめ",     bass: { pluck: 3500, cutoff: 6000 }, guitar: { pluck: 6000, cutoff: 9000 }, attack: 0.002 },
  };
  let tone = "soft";

  // Karplus-Strong で1音ぶんの波形を作る(isBass: ベースパートの音か)
  function makePluck(midi, isBass) {
    const t = TONES[tone][isBass ? "bass" : "guitar"];
    const key = `${midi}-${isBass}-${t.pluck}`;
    if (bufferCache.has(key)) return bufferCache.get(key);

    const sr = ctx.sampleRate;
    const freq = midiToFreq(midi);
    // 繰り返しの長さ(サンプル数)。整数にしか出来ないので少し音程がずれる → 再生速度で補正する
    // ※下の「2つ平均」の処理で、実際の周期は period + 0.5 サンプルになる
    const period = Math.max(2, Math.floor(sr / freq - 0.5));
    const rate = freq * (period + 0.5) / sr;

    const seconds = isBass ? 3.5 : 2.5;
    const t60 = isBass ? 4 : 2.5;              // 音が十分小さくなるまでの秒数の目安
    const decay = Math.pow(10, -3 / (t60 * (sr / period)));

    const length = Math.floor(sr * seconds);
    const buffer = ctx.createBuffer(1, length, sr);
    const d = buffer.getChannelData(0);

    // 1. 雑音を作る
    for (let i = 0; i < period; i++) d[i] = Math.random() * 2 - 1;
    // 雑音の高い成分を減らす(ローパス)。ぐるっと一周つなげて2周処理するので、繰り返しの継ぎ目でもカクッとしない
    const a = Math.exp(-2 * Math.PI * t.pluck / sr);
    for (let pass = 0; pass < 2; pass++) {
      const src = d.slice(0, period);
      let y = 0;
      for (let lap = 0; lap < 2; lap++) {
        for (let i = 0; i < period; i++) {
          y = (1 - a) * src[i] + a * y;
          if (lap === 1) d[i] = y;
        }
      }
    }
    // 雑音の平均を0にし、大きさをそろえる
    let mean = 0;
    for (let i = 0; i < period; i++) mean += d[i];
    mean /= period;
    let peak = 0;
    for (let i = 0; i < period; i++) { d[i] -= mean; peak = Math.max(peak, Math.abs(d[i])); }
    for (let i = 0; i < period; i++) d[i] /= peak || 1;

    // 2. 「1周前の音を2つ平均して少し小さくする」を繰り返す(これが Karplus-Strong の本体)
    d[period] = d[0] * decay;
    for (let i = period + 1; i < length; i++) {
      d[i] = decay * 0.5 * (d[i - period] + d[i - period - 1]);
    }

    const result = { buffer, rate };
    bufferCache.set(key, result);
    return result;
  }

  // 1音を、指定時刻に鳴らす予約をする
  // opts.ghost: ゴーストノート(弦をミュートして「ッ」と鳴らす短い音) / opts.accent: アクセント(少し強く)
  function scheduleNote(midi, isBass, startTime, endTime, opts = {}) {
    const tn = TONES[tone];
    const t = tn[isBass ? "bass" : "guitar"];
    const { buffer, rate } = makePluck(midi, isBass);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;

    // ローパスフィルター:弾いた直後は少し明るく、すぐに丸くなる(本物の弦も高い成分から先に消える)
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.5;
    filter.frequency.setValueAtTime(t.cutoff, startTime);
    filter.frequency.exponentialRampToValueAtTime(t.cutoff * 0.45, startTime + 0.5);

    const gain = ctx.createGain();
    let volume = isBass ? 0.9 : 0.45;
    if (opts.ghost) volume *= 0.5;
    if (opts.accent) volume = Math.min(1, volume * 1.2);
    const release = 0.06; // 指で弦を止めたときの消え方
    const attackEnd = Math.min(startTime + tn.attack, endTime);
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(volume, attackEnd);
    gain.gain.setValueAtTime(volume, Math.max(attackEnd, endTime - release));
    gain.gain.linearRampToValueAtTime(0, endTime);

    src.connect(filter).connect(gain).connect(master);
    src.start(startTime);
    src.stop(endTime + 0.05);

    const entry = { src, gain };
    state.active.add(entry);
    src.onended = () => state.active.delete(entry);
  }

  // 曲データ → 鳴らす音の一覧に変換
  // 同じ弦で次の音が鳴ったら前の音は止まる(本物の弦と同じ)
  function buildEvents(song, part) {
    const starts = measureStarts(song); // 小節ごとの開始位置(途中で拍子が変わっても正しく数える)
    const events = [];
    part.measures.forEach((m, mi) => {
      for (const n of m.notes) {
        const midi = noteNameToMidi(part.tuning[n.string - 1]) + (n.fret || 0);
        const beat = starts[mi] + n.beat;
        events.push({ beat, end: beat + n.len, midi, string: n.string, isBass: part.instrument === "bass",
                      ghost: !!n.ghost, accent: !!n.accent });
      }
    });
    events.sort((a, b) => a.beat - b.beat);
    const lastOnString = {};
    for (const e of events) {
      const prev = lastOnString[e.string];
      if (prev && prev.end > e.beat) prev.end = e.beat;
      lastOnString[e.string] = e;
    }
    return events;
  }

  const beatAt = (time) => state.anchorBeat + (time - state.anchorTime) * state.bpm / 60;
  const timeAt = (beat) => state.anchorTime + (beat - state.anchorBeat) * 60 / state.bpm;

  // 定期的に呼ばれ、少し先までの音を予約する
  function tick() {
    const horizon = ctx.currentTime + LOOKAHEAD;
    const ev = state.events;
    while (state.index < ev.length && timeAt(ev[state.index].beat) < horizon) {
      const e = ev[state.index++];
      const midi = e.midi + (state.octaveUp ? 12 : 0);
      const start = timeAt(e.beat);
      // ゴーストノートは長さに関係なく、ごく短く鳴らす
      const end = e.ghost ? Math.min(start + 0.04, timeAt(e.end)) : timeAt(e.end);
      scheduleNote(midi, e.isBass, start, end, { ghost: e.ghost, accent: e.accent });
    }
    if (beatAt(ctx.currentTime) >= state.endBeat) {
      stop();
      if (state.onEnd) state.onEnd();
    }
  }

  // ===== 外から使う関数 =====

  // 再生開始。fromBeat は曲の頭からの拍数
  async function play({ song, part, fromBeat, bpm, onEnd }) {
    await ensureContext();
    stop();
    state.events = buildEvents(song, part);
    state.endBeat = measureStarts(song).at(-1);
    state.bpm = bpm;
    state.anchorBeat = fromBeat;
    state.anchorTime = ctx.currentTime + 0.1; // 少しだけ余裕をもって開始
    state.index = state.events.findIndex((e) => e.beat >= fromBeat);
    if (state.index < 0) state.index = state.events.length;
    state.onEnd = onEnd;
    state.playing = true;
    tick();
    state.timer = setInterval(tick, TICK_MS);
  }

  function stop() {
    if (silentAudio) silentAudio.pause(); // 止めたら無音の再生も止める(電池の節約)
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    state.playing = false;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const { src, gain } of state.active) {
      // ブツッと切れないよう、ごく短くフェードアウト
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + 0.03);
      try { src.stop(now + 0.04); } catch (e) { /* すでに止まっている */ }
    }
    state.active.clear();
  }

  // 再生中でもテンポを変えられるように、「今の位置」を基準にし直す
  function setBpm(bpm) {
    if (state.playing && ctx) {
      const now = ctx.currentTime;
      state.anchorBeat = beatAt(now);
      state.anchorTime = now;
    }
    state.bpm = bpm;
  }

  function setOctaveUp(on) { state.octaveUp = on; }

  function setTone(name) { if (TONES[name]) tone = name; }
  const toneList = () => Object.entries(TONES).map(([id, t]) => ({ id, label: t.label }));

  // 今、曲の頭から何拍目か(再生していなければ null)
  function currentBeat() {
    if (!state.playing || !ctx) return null;
    return Math.max(state.anchorBeat, beatAt(ctx.currentTime));
  }

  return { play, stop, setBpm, setOctaveUp, setTone, toneList, currentBeat, isPlaying: () => state.playing };
})();
