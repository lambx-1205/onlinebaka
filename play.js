(() => {
  "use strict";

  window.ONLINEBAKA_GAME_ACTIVE = false;
  window.addEventListener("beforeunload", (event) => {
    if (!window.ONLINEBAKA_GAME_ACTIVE) return;
    event.preventDefault();
    event.returnValue = "対局中です。ページを再読み込みすると試合が中断されます。";
  });

  const MODES = {
    "fast-gomoku": {
      folder: "games/fast-gomoku",
      title: "早打ち五目並べ"
    },
    "gravity-gomoku": {
      folder: "games/gravity-gomoku",
      title: "重力あり五目並べ"
    },
    "three-way-gomoku": {
      folder: "games/three-way-gomoku",
      title: "三つ巴五目並べ"
    }
  };

  const root = document.getElementById("play-root");
  const modeKey = new URLSearchParams(window.location.search).get("mode");
  const mode = MODES[modeKey];

  function showError(message) {
    root.innerHTML = "";
    const panel = document.createElement("section");
    panel.className = "play-loader";
    const heading = document.createElement("h1");
    heading.textContent = "ゲームを読み込めません";
    const detail = document.createElement("p");
    detail.textContent = message;
    const back = document.createElement("p");
    back.style.marginTop = "16px";
    const link = document.createElement("a");
    link.href = "./index.html";
    link.textContent = "ゲーム一覧へ戻る";
    back.appendChild(link);
    panel.append(heading, detail, back);
    root.appendChild(panel);
  }

  function loadStylesheet(href) {
    return new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.onload = resolve;
      link.onerror = () => reject(new Error("CSSを読み込めません: " + href));
      document.head.appendChild(link);
    });
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = false;
      script.onload = resolve;
      script.onerror = () => reject(new Error("スクリプトを読み込めません: " + src));
      document.head.appendChild(script);
    });
  }

  async function start() {
    if (!mode) {
      showError("URLの mode パラメータが不正です。トップページからゲームを選択してください。");
      return;
    }

    document.title = mode.title + " | onlinebaka";
    document.documentElement.dataset.gameMode = modeKey;

    try {
      const fragmentUrl = mode.folder + "/view.html";
      const response = await fetch(fragmentUrl, { cache: "no-cache" });
      if (!response.ok) throw new Error("ゲーム画面を取得できませんでした (" + response.status + ")");
      const markup = await response.text();

      await loadStylesheet(mode.folder + "/style.css");
      root.innerHTML = markup;

      const scripts = [
        "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js",
        "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js",
        "https://www.gstatic.com/firebasejs/10.14.1/firebase-database-compat.js",
        mode.folder + "/firebase-config.js",
        "https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js",
        mode.folder + "/game.js"
      ];

      for (const src of scripts) {
        await loadScript(src);
      }
    } catch (error) {
      console.error("Play page boot failed:", error);
      showError(error && error.message ? error.message : "不明な読み込みエラーが発生しました。");
    }
  }

  start();
})();
