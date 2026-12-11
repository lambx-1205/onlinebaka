(() => {
  "use strict";

  const COURSES = {
    basic: [
      { jp: "あいうえお", romaji: "aiueo" },
      { jp: "かきくけこ", romaji: "kakikukeko" },
      { jp: "さしすせそ", romaji: "sashisuseso" },
      { jp: "たちつてと", romaji: "tachitsuteto" },
      { jp: "なにぬねの", romaji: "naninuneno" },
      { jp: "はひふへほ", romaji: "hahifuheho" },
      { jp: "まみむめも", romaji: "mamimumemo" },
      { jp: "やゆよ", romaji: "yayuyo" },
      { jp: "らりるれろ", romaji: "rarirurero" },
      { jp: "わをん", romaji: "wawon" },
      { jp: "がぎぐげご", romaji: "gagigugego" },
      { jp: "ざじずぜぞ", romaji: "zajizuzezo" },
      { jp: "だぢづでど", romaji: "dadidudedo" },
      { jp: "ばびぶべぼ", romaji: "babibubebo" },
      { jp: "ぱぴぷぺぽ", romaji: "papipupepo" },
      { jp: "きゃきゅきょ", romaji: "kyakyukyo" },
      { jp: "しゃしゅしょ", romaji: "shashusho" },
      { jp: "ちゃちゅちょ", romaji: "chachucho" },
      { jp: "りゃりゅりょ", romaji: "ryaryuryo" }
    ],
    words: [
      { jp: "数学", romaji: "suugaku" },
      { jp: "解析学", romaji: "kaisekigaku" },
      { jp: "線形代数", romaji: "senkeidaisuu" },
      { jp: "位相空間", romaji: "isoukuukan" },
      { jp: "微分積分", romaji: "bibunsekibun" },
      { jp: "集合と位相", romaji: "shuugou to isou" },
      { jp: "確率論", romaji: "kakuritsuron" },
      { jp: "微分方程式", romaji: "bibunhouteishiki" },
      { jp: "固有値", romaji: "koyuuchi" },
      { jp: "定理", romaji: "teiri" },
      { jp: "証明", romaji: "shoumei" },
      { jp: "収束", romaji: "shuusoku" },
      { jp: "連続", romaji: "renzoku" },
      { jp: "複素数", romaji: "fukusosuu" },
      { jp: "微分", romaji: "bibun" },
      { jp: "積分", romaji: "sekibun" },
      { jp: "行列", romaji: "gyouretsu" },
      { jp: "ベクトル", romaji: "bekutoru" }
    ],
    sentences: [
      { jp: "定義を正確に理解することが数学の第一歩である", romaji: "teigi wo seikaku ni rikai suru koto ga suugaku no daiippo de aru" },
      { jp: "わからない問題こそ丁寧に考える", romaji: "wakaranai mondai koso teinei ni kangaeru" },
      { jp: "焦らず正確に入力することが高速化への近道だ", romaji: "aserazu seikaku ni nyuuryoku suru koto ga kousokuka he no chikamichi da" },
      { jp: "数学の証明では論理の飛躍を避けなければならない", romaji: "suugaku no shoumei dewa ronri no hiyaku wo sakenakereba naranai" },
      { jp: "小さな改善を積み重ねて安定した速度を目指す", romaji: "chiisana kaizen wo tsumikasanete antei shita sokudo wo mezasu" },
      { jp: "一つ一つのキーを正確に打つことが大切だ", romaji: "hitotsu hitotsu no kii wo seikaku ni utsu koto ga taisetsu da" },
      { jp: "速さは正確さの積み重ねから生まれる", romaji: "hayasa wa seikakusa no tsumikasane kara umareru" },
      { jp: "定理を使うときは仮定を確かめよう", romaji: "teiri wo tsukau toki wa katei wo tashikameyou" }
    ]
  };

  const $ = (id) => document.getElementById(id);
  const modeSelect = $("practice-mode");
  const durationSelect = $("session-duration");
  const startButton = $("start-button");
  const retryButton = $("retry-button");
  const input = $("typing-input");
  const resultPanel = $("result-panel");

  let active = false;
  let duration = 60;
  let startedAt = 0;
  let ticker = null;
  let currentPrompt = null;
  let lastPromptIndex = -1;
  let correctKeyCount = 0;
  let totalKeyCount = 0;
  let completedCount = 0;

  function courseKey() {
    return modeSelect.value;
  }

  function bestStorageKey() {
    return "onlinebaka_typing_best_" + courseKey();
  }

  function readBest() {
    try {
      const value = Number(localStorage.getItem(bestStorageKey()));
      return Number.isFinite(value) && value > 0 ? value : 0;
    } catch (_) {
      return 0;
    }
  }

  function saveBest(value) {
    try {
      const previous = readBest();
      const best = Math.max(previous, value);
      localStorage.setItem(bestStorageKey(), String(best));
      return best;
    } catch (_) {
      return value;
    }
  }

  function choosePrompt() {
    const course = COURSES[courseKey()];
    let index = Math.floor(Math.random() * course.length);
    if (course.length > 1 && index === lastPromptIndex) {
      index = (index + 1 + Math.floor(Math.random() * (course.length - 1))) % course.length;
    }
    lastPromptIndex = index;
    return course[index];
  }

  function renderPrompt() {
    $("prompt-japanese").textContent = currentPrompt.jp;
    $("prompt-romaji").textContent = currentPrompt.romaji;
    $("prompt-count").textContent = "CLEAR " + completedCount;
    $("input-progress").textContent = "0 / " + currentPrompt.romaji.length;
    $("prompt-progress").style.width = "0%";
    input.value = "";
  }

  function updatePromptProgress() {
    if (!currentPrompt) return;
    const length = currentPrompt.romaji.length;
    const typed = Math.min(input.value.length, length);
    $("input-progress").textContent = typed + " / " + length;
    $("prompt-progress").style.width = (length ? typed / length * 100 : 0) + "%";
  }

  function elapsedSeconds() {
    if (!startedAt) return 0;
    return Math.min(duration, Math.max(0, (Date.now() - startedAt) / 1000));
  }

  function accuracyPercent() {
    return totalKeyCount ? correctKeyCount / totalKeyCount * 100 : 100;
  }

  function correctKps() {
    const elapsed = elapsedSeconds();
    return elapsed > 0 ? correctKeyCount / elapsed : 0;
  }

  function updateLiveStats() {
    const elapsed = elapsedSeconds();
    const remaining = Math.max(0, duration - elapsed);
    $("time-left").textContent = remaining.toFixed(1);
    $("live-kps").textContent = correctKps().toFixed(1);
    $("live-accuracy").textContent = accuracyPercent().toFixed(0);
    $("live-correct").textContent = String(correctKeyCount);
    $("live-total").textContent = String(totalKeyCount);
  }

  function setControlsEnabled(enabled) {
    modeSelect.disabled = !enabled;
    durationSelect.disabled = !enabled;
  }

  function startSession() {
    if (ticker) window.clearInterval(ticker);

    duration = Number(durationSelect.value) || 60;
    correctKeyCount = 0;
    totalKeyCount = 0;
    completedCount = 0;
    lastPromptIndex = -1;
    currentPrompt = null;
    startedAt = Date.now();
    active = true;

    resultPanel.hidden = true;
    input.disabled = false;
    startButton.disabled = true;
    startButton.textContent = "計測中";
    $("session-status").textContent = "入力を続けてください。課題は自動で切り替わります。";
    setControlsEnabled(false);

    $("time-left").textContent = duration.toFixed(1);
    $("live-kps").textContent = "0.0";
    $("live-accuracy").textContent = "100";
    $("live-correct").textContent = "0";
    $("live-total").textContent = "0";
    $("prompt-count").textContent = "CLEAR 0";

    currentPrompt = choosePrompt();
    renderPrompt();
    updateLiveStats();
    input.focus();

    ticker = window.setInterval(() => {
      updateLiveStats();
      if (elapsedSeconds() >= duration) finishSession();
    }, 50);
  }

  function finishSession() {
    if (!active) return;
    active = false;
    if (ticker) window.clearInterval(ticker);
    ticker = null;

    input.disabled = true;
    startButton.disabled = false;
    startButton.textContent = "もう一度スタート";
    setControlsEnabled(true);
    $("session-status").textContent = "計測終了。結果を確認してください。";

    const kps = correctKeyCount / duration;
    const accuracy = accuracyPercent();
    const best = saveBest(kps);

    $("time-left").textContent = "0.0";
    $("live-kps").textContent = kps.toFixed(1);
    $("live-accuracy").textContent = accuracy.toFixed(0);
    $("live-correct").textContent = String(correctKeyCount);
    $("live-total").textContent = String(totalKeyCount);

    $("result-kps").textContent = kps.toFixed(1);
    $("result-accuracy").textContent = accuracy.toFixed(1) + "%";
    $("result-correct").textContent = String(correctKeyCount);
    $("result-total").textContent = String(totalKeyCount);
    $("result-clears").textContent = String(completedCount);
    $("result-best").textContent = best.toFixed(1) + " KPS";
    resultPanel.hidden = false;
  }

  input.addEventListener("keydown", (event) => {
    if (!active || event.ctrlKey || event.altKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (!/^[a-z ]$/.test(key)) return;

    totalKeyCount += 1;
    if (currentPrompt && key === currentPrompt.romaji[input.value.length]) {
      correctKeyCount += 1;
    }
    updateLiveStats();
  });

  input.addEventListener("input", () => {
    if (!active || !currentPrompt) return;
    const cleaned = input.value.toLowerCase().replace(/[^a-z ]/g, "");
    if (cleaned !== input.value) input.value = cleaned;
    updatePromptProgress();

    if (input.value === currentPrompt.romaji) {
      completedCount += 1;
      currentPrompt = choosePrompt();
      renderPrompt();
    }
  });

  input.addEventListener("paste", (event) => event.preventDefault());
  input.addEventListener("drop", (event) => event.preventDefault());

  startButton.addEventListener("click", startSession);
  retryButton.addEventListener("click", startSession);

  modeSelect.addEventListener("change", () => {
    $("session-status").textContent = "自己ベスト " + readBest().toFixed(1) + " KPS";
  });

  $("session-status").textContent = "自己ベスト " + readBest().toFixed(1) + " KPS";
  updateLiveStats();
})();
