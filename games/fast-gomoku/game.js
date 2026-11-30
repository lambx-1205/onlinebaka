(() => {
  "use strict";

  const SIZE = 15;
  const CELL_COUNT = SIZE * SIZE;
  const MOVE_LIMIT_MS = 8000;
  const PEER_PREFIX = "ob-gomoku-";
  const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  const $ = (id) => document.getElementById(id);
  const views = {
    home: $("home-view"),
    waiting: $("waiting-view"),
    game: $("game-view")
  };

  const boardEl = $("board");
  const cells = [];
  let peer = null;
  let connection = null;
  let role = null;
  let roomCode = "";
  let connected = false;
  let gameState = null;
  let timerId = null;

  function showView(name) {
    Object.keys(views).forEach((key) => {
      views[key].hidden = key !== name;
    });
  }

  function setMenuError(message) {
    $("menu-error").textContent = message || "";
  }

  function makeRoomCode() {
    let code = "";
    for (let i = 0; i < 6; i += 1) {
      code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    }
    return code;
  }

  function peerRoomId(code) {
    return PEER_PREFIX + code.toLowerCase();
  }

  function createBoard() {
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < CELL_COUNT; i += 1) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "cell";
      cell.setAttribute("role", "gridcell");
      cell.setAttribute("aria-label", "空きマス " + (Math.floor(i / SIZE) + 1) + "行 " + (i % SIZE + 1) + "列");
      cell.addEventListener("click", () => requestMove(i));
      cells.push(cell);
      fragment.appendChild(cell);
    }
    boardEl.appendChild(fragment);
  }

  function makeNewState() {
    return {
      board: Array(CELL_COUNT).fill(0),
      turn: 1,
      status: "playing",
      winner: 0,
      moveCount: 0,
      lastMove: -1,
      winningCells: [],
      deadline: Date.now() + MOVE_LIMIT_MS,
      endReason: ""
    };
  }

  function cleanUp() {
    connected = false;
    gameState = null;
    role = null;
    roomCode = "";
    if (connection) {
      try { connection.close(); } catch (_) {}
    }
    connection = null;
    if (peer) {
      try { peer.destroy(); } catch (_) {}
    }
    peer = null;
    if (timerId) {
      window.clearInterval(timerId);
      timerId = null;
    }
  }

  function goHome() {
    cleanUp();
    setMenuError("");
    $("room-code-input").value = "";
    $("game-notice").textContent = "";
    showView("home");
  }

  function showWaiting(code, isHost, message) {
    $("waiting-eyebrow").textContent = isHost ? "ROOM CREATED" : "JOINING ROOM";
    $("waiting-title").textContent = isHost ? "対戦相手を待っています" : "部屋に接続しています";
    $("room-code-wrap").hidden = !isHost;
    $("room-code").textContent = code || "------";
    $("waiting-status").textContent = message || "";
    showView("waiting");
  }

  function startHost() {
    if (typeof window.Peer !== "function") {
      setMenuError("通信ライブラリを読み込めませんでした。ページを再読み込みしてください。");
      return;
    }

    cleanUp();
    role = "host";
    roomCode = makeRoomCode();
    showWaiting(roomCode, true, "通信を準備しています…");

    try {
      peer = new window.Peer(peerRoomId(roomCode));
    } catch (error) {
      setMenuError("部屋を作成できませんでした。もう一度お試しください。");
      goHome();
      return;
    }

    peer.on("open", () => {
      $("waiting-status").textContent = "コードを友達に送ってください。";
    });

    peer.on("connection", (incoming) => {
      if (connection || connected) {
        incoming.close();
        return;
      }
      connection = incoming;
      connection.on("data", handleHostMessage);
      connection.on("close", handleDisconnect);
      connection.on("error", handleDisconnect);
    });

    peer.on("error", (error) => {
      console.error("PeerJS:", error);
      if (error && error.type === "unavailable-id") {
        $("waiting-status").textContent = "部屋コードが重複しました。戻って作り直してください。";
      } else {
        $("waiting-status").textContent = "通信エラーが発生しました。接続環境を確認してください。";
      }
    });

    startClock();
  }

  function joinRoom(rawCode) {
    if (typeof window.Peer !== "function") {
      setMenuError("通信ライブラリを読み込めませんでした。ページを再読み込みしてください。");
      return;
    }

    const code = String(rawCode || "").trim().toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
      setMenuError("6文字の部屋コードを入力してください。");
      return;
    }

    cleanUp();
    role = "guest";
    roomCode = code;
    showWaiting("", false, "通信サーバーに接続しています…");

    try {
      peer = new window.Peer();
    } catch (error) {
      setMenuError("通信を開始できませんでした。");
      goHome();
      return;
    }

    peer.on("open", () => {
      $("waiting-status").textContent = "相手の部屋を探しています…";
      connection = peer.connect(peerRoomId(code), { reliable: true });
      connection.on("open", () => {
        $("waiting-status").textContent = "対戦相手に接続しました。";
        connection.send({ type: "join" });
      });
      connection.on("data", handleGuestMessage);
      connection.on("close", handleDisconnect);
      connection.on("error", handleDisconnect);
    });

    peer.on("error", (error) => {
      console.error("PeerJS:", error);
      if (error && (error.type === "peer-unavailable" || error.type === "unavailable-id")) {
        $("waiting-status").textContent = "部屋が見つかりません。コードを確認してください。";
      } else {
        $("waiting-status").textContent = "接続できませんでした。通信環境を確認してください。";
      }
    });

    startClock();
  }

  function handleHostMessage(message) {
    if (!message || typeof message !== "object") return;

    if (message.type === "join") {
      if (connected) return;
      connected = true;
      gameState = makeNewState();
      $("room-mini-code").textContent = roomCode;
      $("connection-label").textContent = "CONNECTED";
      $("game-notice").textContent = "";
      showView("game");
      publishState();
      return;
    }

    if (!connected || !gameState) return;

    if (message.type === "move") {
      const index = Number(message.index);
      if (Number.isInteger(index)) applyMove(index);
    } else if (message.type === "rematch" && gameState.status !== "playing") {
      gameState = makeNewState();
      $("game-notice").textContent = "再戦開始";
      publishState();
    }
  }

  function handleGuestMessage(message) {
    if (!message || typeof message !== "object") return;

    if (message.type === "state" && message.state) {
      gameState = message.state;
      connected = true;
      $("room-mini-code").textContent = roomCode;
      $("connection-label").textContent = "CONNECTED";
      $("game-notice").textContent = "";
      showView("game");
      render();
    }
  }

  function handleDisconnect() {
    if (!connected && !connection) return;
    connected = false;
    $("connection-label").textContent = "DISCONNECTED";
    $("connection-dot").style.background = "#e37d70";
    $("game-notice").textContent = "通信が切断されました。ゲームを退出して、部屋を作り直してください。";
    render();
  }

  function publishState() {
    render();
    if (connection && connection.open) {
      connection.send({
        type: "state",
        state: JSON.parse(JSON.stringify(gameState))
      });
    }
  }

  function getWinningCells(index, color) {
    const row = Math.floor(index / SIZE);
    const col = index % SIZE;
    const directions = [[1, 0], [0, 1], [1, 1], [1, -1]];

    for (const direction of directions) {
      const dr = direction[0];
      const dc = direction[1];
      const line = [index];

      for (const sign of [-1, 1]) {
        let r = row + dr * sign;
        let c = col + dc * sign;
        while (r >= 0 && r < SIZE && c >= 0 && c < SIZE && gameState.board[r * SIZE + c] === color) {
          line.push(r * SIZE + c);
          r += dr * sign;
          c += dc * sign;
        }
      }

      if (line.length >= 5) return line;
    }
    return [];
  }

  function applyMove(index) {
    if (!gameState || !connected || gameState.status !== "playing") return;
    if (index < 0 || index >= CELL_COUNT || gameState.board[index] !== 0) return;

    if (Date.now() >= gameState.deadline) {
      finishByTimeout();
      return;
    }

    const color = gameState.turn;
    gameState.board[index] = color;
    gameState.moveCount += 1;
    gameState.lastMove = index;

    const winningCells = getWinningCells(index, color);
    if (winningCells.length >= 5) {
      gameState.status = "won";
      gameState.winner = color;
      gameState.winningCells = winningCells;
      gameState.endReason = "five";
    } else if (gameState.moveCount >= CELL_COUNT) {
      gameState.status = "draw";
      gameState.winner = 0;
      gameState.endReason = "draw";
    } else {
      gameState.turn = color === 1 ? 2 : 1;
      gameState.deadline = Date.now() + MOVE_LIMIT_MS;
    }

    publishState();
  }

  function requestMove(index) {
    if (!connected || !gameState || gameState.status !== "playing") return;
    const myColor = role === "host" ? 1 : 2;
    if (gameState.turn !== myColor || gameState.board[index] !== 0) return;

    if (role === "host") {
      applyMove(index);
    } else if (connection && connection.open) {
      connection.send({ type: "move", index: index });
    }
  }

  function finishByTimeout() {
    if (!gameState || gameState.status !== "playing") return;
    gameState.status = "won";
    gameState.winner = gameState.turn === 1 ? 2 : 1;
    gameState.winningCells = [];
    gameState.endReason = "timeout";
    publishState();
  }

  function startClock() {
    if (timerId) window.clearInterval(timerId);
    timerId = window.setInterval(() => {
      if (!gameState || gameState.status !== "playing") return;
      if (role === "host" && connected && Date.now() >= gameState.deadline) {
        finishByTimeout();
        return;
      }
      updateClock();
    }, 100);
  }

  function updateClock() {
    if (!gameState || gameState.status !== "playing") {
      $("clock-number").textContent = "—";
      $("clock-wrap").classList.remove("warning");
      return;
    }
    const remaining = Math.max(0, gameState.deadline - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    $("clock-number").textContent = String(seconds);
    $("clock-wrap").classList.toggle("warning", seconds <= 3);
  }

  function render() {
    if (!gameState) return;

    const myColor = role === "host" ? 1 : 2;
    const isPlaying = gameState.status === "playing";
    const isMyTurn = isPlaying && gameState.turn === myColor;
    const turnColor = gameState.turn === 1 ? "BLACK" : "WHITE";

    $("turn-kicker").textContent = isPlaying ? (isMyTurn ? "YOUR TURN" : "OPPONENT'S TURN") : "GAME OVER";
    $("turn-title").textContent = isPlaying ? (isMyTurn ? "あなたの番" : "相手の番") : "対局終了";
    $("turn-panel").style.borderColor = isMyTurn ? "#806342" : "#303438";
    $("move-count").textContent = gameState.moveCount + " MOVES";
    $("black-player-name").textContent = myColor === 1 ? "あなた" : "相手";
    $("white-player-name").textContent = myColor === 2 ? "あなた" : "相手";
    $("black-indicator").classList.toggle("active", isPlaying && gameState.turn === 1);
    $("white-indicator").classList.toggle("active", isPlaying && gameState.turn === 2);

    for (let i = 0; i < CELL_COUNT; i += 1) {
      const cell = cells[i];
      const value = gameState.board[i];
      cell.classList.toggle("black", value === 1);
      cell.classList.toggle("white", value === 2);
      cell.classList.toggle("last-move", gameState.lastMove === i);
      cell.classList.toggle("winning", gameState.winningCells.includes(i));
      cell.disabled = !connected || !isMyTurn || value !== 0;
      if (value === 1) {
        cell.setAttribute("aria-label", "黒 " + (Math.floor(i / SIZE) + 1) + "行 " + (i % SIZE + 1) + "列");
      } else if (value === 2) {
        cell.setAttribute("aria-label", "白 " + (Math.floor(i / SIZE) + 1) + "行 " + (i % SIZE + 1) + "列");
      } else {
        cell.setAttribute("aria-label", "空きマス " + (Math.floor(i / SIZE) + 1) + "行 " + (i % SIZE + 1) + "列");
      }
    }

    const resultPanel = $("result-panel");
    resultPanel.hidden = isPlaying;
    if (!isPlaying) {
      if (gameState.status === "draw") {
        $("result-title").textContent = "引き分け";
        $("result-detail").textContent = "盤面が埋まりました。";
      } else {
        $("result-title").textContent = gameState.winner === myColor ? "勝利" : "敗北";
        $("result-detail").textContent = gameState.endReason === "timeout"
          ? (gameState.winner === myColor ? "相手の時間切れ。" : "持ち時間がなくなりました。")
          : "五つ並びました。";
      }
      $("rematch-button").textContent = role === "host" ? "もう一局" : "再戦を申し込む";
    }

    if (connected) {
      $("connection-dot").style.background = "#80ae87";
      $("connection-label").textContent = "CONNECTED";
    }
    updateClock();
  }

  $("create-room-button").addEventListener("click", startHost);

  $("join-form").addEventListener("submit", (event) => {
    event.preventDefault();
    setMenuError("");
    joinRoom($("room-code-input").value);
  });

  $("room-code-input").addEventListener("input", () => {
    $("room-code-input").value = $("room-code-input").value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, "").slice(0, 6);
  });

  $("copy-code-button").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      $("copy-code-button").textContent = "コピー済";
    } catch (_) {
      $("copy-code-button").textContent = roomCode;
    }
  });

  $("cancel-wait-button").addEventListener("click", goHome);
  $("leave-game-button").addEventListener("click", goHome);

  $("rematch-button").addEventListener("click", () => {
    if (!connected || !gameState || gameState.status === "playing") return;
    if (role === "host") {
      gameState = makeNewState();
      $("game-notice").textContent = "";
      publishState();
    } else if (connection && connection.open) {
      connection.send({ type: "rematch" });
      $("game-notice").textContent = "相手の返答を待っています。";
    }
  });

  createBoard();
  showView("home");
})();