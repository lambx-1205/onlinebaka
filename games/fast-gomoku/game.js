(() => {
  "use strict";

  const SIZE = 15;
  const CELL_COUNT = SIZE * SIZE;
  const COUNTDOWN_MS = 4000;
  const PEER_PREFIX = "ob-gomoku-";
  const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  const $ = (id) => document.getElementById(id);
  const ROOM_DIRECTORY_PATH = "onlinebaka/fast-gomoku/rooms";
  const ROOM_STALE_MS = 120000;
  let firebaseDb = null;
  let roomDirectoryRef = null;
  let directoryReady = false;
  let ownRoomRef = null;
  let ownRoomCode = "";
  let roomHeartbeatId = null;

  const views = {
    home: $("home-view"),
    waiting: $("waiting-view"),
    game: $("game-view")
  };

  const boardEl = $("board");
  const cells = [];
  let peer = null;
  let playerConnection = null;
  const spectatorConnections = new Map();

  let role = null;
  let roomCode = "";
  let connected = false;
  let gameState = null;
  let spectatorCount = 0;
  let tickerId = null;
  let localCountdownEndsAt = null;
  let localGameStartedAt = null;
  let localGameFinishedAt = null;

  function showView(name) {
    Object.keys(views).forEach((key) => {
      views[key].hidden = key !== name;
    });
  }

  function setMenuError(message) {
    $("menu-error").textContent = message || "";
  }

  function setRoomListStatus(message) {
    $("room-list-status").textContent = message;
  }

  function firebaseErrorLabel(error) {
    const detail = error && (error.code || error.message);
    return String(detail || "unknown").slice(0, 120);
  }

  function renderRoomList(snapshot) {
    const roomList = $("room-list");
    const rooms = [];
    const now = Date.now();

    snapshot.forEach((child) => {
      const data = child.val() || {};
      const code = String(data.code || child.key || "").toUpperCase();
      const lastSeen = Number(data.lastSeen || 0);
      if (
        data.status === "waiting" &&
        /^[A-HJ-NP-Z2-9]{6}$/.test(code) &&
        lastSeen > 0 &&
        now - lastSeen < ROOM_STALE_MS
      ) {
        rooms.push({
          code,
          createdAt: Number(data.createdAt || 0)
        });
      } else if (data.status === "waiting" && lastSeen > 0 && now - lastSeen >= ROOM_STALE_MS) {
        child.ref.remove().catch(() => {});
      }
    });

    rooms.sort((a, b) => b.createdAt - a.createdAt);
    $("room-list-count").textContent = String(rooms.length);
    roomList.replaceChildren();

    if (rooms.length === 0) {
      const empty = document.createElement("div");
      empty.className = "room-list-empty";
      empty.textContent = "現在募集中の部屋はありません";
      roomList.appendChild(empty);
      setRoomListStatus("募集中の部屋ができると、ここに表示されます。");
      return;
    }

    rooms.forEach((room) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "room-entry";
      button.dataset.roomCode = room.code;

      const code = document.createElement("span");
      code.className = "room-entry-code";
      code.textContent = room.code;

      const status = document.createElement("span");
      status.className = "room-entry-status";
      status.textContent = "募集中";

      const arrow = document.createElement("span");
      arrow.className = "room-entry-arrow";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "↗";

      button.append(code, status, arrow);
      roomList.appendChild(button);
    });

    setRoomListStatus("部屋を選択して参加");
  }

  function initializeRoomDirectory() {
    const config = window.ONLINEBAKA_FIREBASE_CONFIG;
    const configReady = config &&
      typeof config === "object" &&
      config.apiKey &&
      !String(config.apiKey).includes("YOUR_") &&
      config.projectId &&
      !String(config.projectId).includes("YOUR_") &&
      config.databaseURL &&
      !String(config.databaseURL).includes("YOUR_") &&
      config.appId &&
      !String(config.appId).includes("YOUR_");

    if (!window.firebase) {
      setRoomListStatus("Firebase SDKを読み込めません。ページを再読み込みしてください。");
      return;
    }
    if (!configReady) {
      setRoomListStatus("Firebase設定待ち：firebase-config.js の内容を確認してください。");
      return;
    }

    try {
      if (!firebase.apps.length) firebase.initializeApp(config);
      firebase.auth().signInAnonymously().then(() => {
        firebaseDb = firebase.database();
        roomDirectoryRef = firebaseDb.ref(ROOM_DIRECTORY_PATH);
        directoryReady = true;
        roomDirectoryRef.on(
          "value",
          renderRoomList,
          (error) => {
            console.error("Room directory read failed:", error);
            setRoomListStatus("データベース読込エラー: " + firebaseErrorLabel(error));
          }
        );
        if (role === "host" && peer && !playerConnection) registerOwnRoom();
      }).catch((error) => {
        console.error("Firebase anonymous sign-in failed:", error);
        setRoomListStatus("Firebase匿名認証エラー: " + firebaseErrorLabel(error));
      });
    } catch (error) {
      console.error("Firebase initialization failed:", error);
      setRoomListStatus("Firebase初期化エラー: " + firebaseErrorLabel(error));
    }
  }

  async function registerOwnRoom() {
    if (!directoryReady || role !== "host" || !peer || !roomCode || playerConnection) return;
    if (ownRoomRef && ownRoomCode === roomCode) {
      ownRoomRef.update({ lastSeen: firebase.database.ServerValue.TIMESTAMP }).catch(() => {});
      return;
    }

    removeOwnRoomListing();
    const ref = roomDirectoryRef.child(roomCode);
    ownRoomRef = ref;
    ownRoomCode = roomCode;

    try {
      await ref.onDisconnect().remove();
      await ref.set({
        code: roomCode,
        peerId: peerRoomId(roomCode),
        status: "waiting",
        createdAt: firebase.database.ServerValue.TIMESTAMP,
        lastSeen: firebase.database.ServerValue.TIMESTAMP
      });

      if (role !== "host" || ownRoomRef !== ref || playerConnection) {
        await ref.remove().catch(() => {});
        return;
      }

      if (roomHeartbeatId) window.clearInterval(roomHeartbeatId);
      roomHeartbeatId = window.setInterval(() => {
        if (ownRoomRef === ref) {
          ref.update({ lastSeen: firebase.database.ServerValue.TIMESTAMP }).catch((error) => {
            console.warn("Room heartbeat failed:", error);
          });
        }
      }, 15000);
      $("waiting-status").textContent = "部屋一覧にも募集中として表示中です。";
    } catch (error) {
      console.error("Room registration failed:", error);
      setRoomListStatus("部屋登録エラー: " + firebaseErrorLabel(error));
      $("waiting-status").textContent = "部屋一覧への登録に失敗しました: " + firebaseErrorLabel(error);
      if (ownRoomRef === ref) {
        ownRoomRef = null;
        ownRoomCode = "";
      }
    }
  }

  function removeOwnRoomListing() {
    if (roomHeartbeatId) {
      window.clearInterval(roomHeartbeatId);
      roomHeartbeatId = null;
    }
    const ref = ownRoomRef;
    ownRoomRef = null;
    ownRoomCode = "";
    if (!ref) return;

    ref.onDisconnect().cancel()
      .catch(() => {})
      .then(() => ref.remove().catch(() => {}));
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

  function makeCountdownState() {
    const countdownEndsAt = Date.now() + COUNTDOWN_MS;
    return {
      board: Array(CELL_COUNT).fill(0),
      status: "countdown",
      winner: 0,
      moveCount: 0,
      lastMove: -1,
      winningCells: [],
      countdownEndsAt,
      startedAt: countdownEndsAt,
      finishedAt: null,
      endReason: ""
    };
  }

  function cloneState() {
    return gameState ? JSON.parse(JSON.stringify(gameState)) : null;
  }

  function sendTo(connection, message) {
    if (!connection || !connection.open) return false;
    try {
      connection.send(message);
      return true;
    } catch (error) {
      console.warn("Could not send message:", error);
      return false;
    }
  }

  function getOpenSpectatorCount() {
    let count = 0;
    spectatorConnections.forEach((connection) => {
      if (connection && connection.open) count += 1;
    });
    return count;
  }

  function updateWaitingAudience(count) {
    spectatorCount = Number.isFinite(count) ? count : getOpenSpectatorCount();
    $("waiting-spectator-count").textContent = String(spectatorCount);
    $("waiting-audience").hidden = spectatorCount === 0;
    $("spectator-count").textContent = String(spectatorCount);
  }

  function sendLobbyTo(connection) {
    sendTo(connection, {
      type: "lobby",
      spectatorCount: getOpenSpectatorCount(),
      playerConnected: Boolean(playerConnection && playerConnection.open)
    });
  }

  function broadcastLobby() {
    const count = getOpenSpectatorCount();
    updateWaitingAudience(count);
    if (gameState) {
      broadcastState();
      return;
    }
    spectatorConnections.forEach((connection) => sendLobbyTo(connection));
  }

  function sendStateTo(connection) {
    if (!gameState) {
      sendLobbyTo(connection);
      return;
    }
    sendTo(connection, {
      type: "state",
      state: cloneState(),
      serverNow: Date.now(),
      spectatorCount: getOpenSpectatorCount()
    });
  }

  function broadcastState() {
    if (playerConnection && playerConnection.open) sendStateTo(playerConnection);
    spectatorConnections.forEach((connection) => sendStateTo(connection));
  }

  function cleanUp() {
    removeOwnRoomListing();
    connected = false;
    gameState = null;
    window.ONLINEBAKA_GAME_ACTIVE = false;
    role = null;
    roomCode = "";
    localCountdownEndsAt = null;
    localGameStartedAt = null;
    localGameFinishedAt = null;
    spectatorCount = 0;

    if (tickerId) {
      window.clearInterval(tickerId);
      tickerId = null;
    }

    if (playerConnection) {
      try { playerConnection.close(); } catch (_) {}
    }
    playerConnection = null;

    spectatorConnections.forEach((connection) => {
      try { connection.close(); } catch (_) {}
    });
    spectatorConnections.clear();

    if (peer) {
      try { peer.destroy(); } catch (_) {}
    }
    peer = null;
  }

  function goHome() {
    cleanUp();
    setMenuError("");
    $("room-code-input").value = "";
    $("game-notice").textContent = "";
    showView("home");
  }

  function showWaiting(code, isHost, message) {
    $("waiting-eyebrow").textContent = isHost
      ? "ROOM CREATED"
      : (role === "spectator" ? "SPECTATOR" : "JOINING ROOM");
    $("waiting-title").textContent = isHost
      ? "対戦相手を待っています"
      : (role === "spectator" ? "試合の開始を待っています" : "部屋に接続しています");
    $("room-code-wrap").hidden = !isHost;
    $("room-code").textContent = code || "------";
    $("waiting-status").textContent = message || "";
    $("waiting-audience").hidden = true;
    showView("waiting");
  }

  function handleIncomingConnection(incoming) {
    const requestedMode = incoming.metadata && incoming.metadata.mode === "spectator"
      ? "spectator"
      : "player";

    if (requestedMode === "player") {
      if (playerConnection) {
        incoming.on("open", () => {
          sendTo(incoming, { type: "rejected", reason: "room-full" });
          window.setTimeout(() => incoming.close(), 150);
        });
        return;
      }

      playerConnection = incoming;
      incoming.on("data", handleHostPlayerMessage);
      incoming.on("open", () => {
        removeOwnRoomListing();
        connected = true;
        gameState = makeCountdownState();
        localCountdownEndsAt = gameState.countdownEndsAt;
        localGameStartedAt = null;
        localGameFinishedAt = null;
        $("room-mini-code").textContent = roomCode;
        $("connection-label").textContent = "CONNECTED";
        $("connection-dot").style.background = "#80ae87";
        $("game-notice").textContent = "";
        showView("game");
        startTicker();
        publishState();
      });
      incoming.on("close", () => handlePlayerDisconnect(incoming));
      incoming.on("error", () => handlePlayerDisconnect(incoming));
      return;
    }

    const spectatorId = incoming.peer || ("spectator-" + Math.random().toString(36).slice(2));
    spectatorConnections.set(spectatorId, incoming);

    incoming.on("open", () => {
      sendTo(incoming, { type: "assigned", role: "spectator" });
      if (gameState) {
        updateWaitingAudience(getOpenSpectatorCount());
        broadcastState();
      } else {
        broadcastLobby();
      }
    });
    incoming.on("close", () => removeSpectator(spectatorId, incoming));
    incoming.on("error", () => removeSpectator(spectatorId, incoming));
  }

  function removeSpectator(id, connection) {
    if (spectatorConnections.get(id) !== connection) return;
    spectatorConnections.delete(id);
    broadcastLobby();
  }

  function handlePlayerDisconnect(disconnectedConnection) {
    if (playerConnection !== disconnectedConnection) return;
    playerConnection = null;
    connected = false;

    if (gameState && (gameState.status === "playing" || gameState.status === "countdown")) {
      gameState.status = "abandoned";
      gameState.winner = 0;
      gameState.finishedAt = Date.now();
      gameState.endReason = "disconnect";
      localGameFinishedAt = Date.now();
      publishState();
    } else {
      broadcastLobby();
    }
    if (role === "host" && peer) registerOwnRoom();
    $("connection-label").textContent = "DISCONNECTED";
    $("connection-dot").style.background = "#e37d70";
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
      updateWaitingAudience(0);
      registerOwnRoom();
    });

    peer.on("connection", handleIncomingConnection);

    peer.on("error", (error) => {
      console.error("PeerJS:", error);
      if (error && error.type === "unavailable-id") {
        $("waiting-status").textContent = "部屋コードが重複しました。戻って作り直してください。";
      } else {
        $("waiting-status").textContent = "通信エラーが発生しました。接続環境を確認してください。";
      }
    });
  }

  function joinRoom(rawCode, mode) {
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
    role = mode === "spectator" ? "spectator" : "guest";
    roomCode = code;
    showWaiting("", false, role === "spectator" ? "観戦席に接続しています…" : "通信サーバーに接続しています…");

    try {
      peer = new window.Peer();
    } catch (error) {
      setMenuError("通信を開始できませんでした。");
      goHome();
      return;
    }

    peer.on("open", () => {
      $("waiting-status").textContent = role === "spectator"
        ? "部屋を探しています…"
        : "対戦相手の部屋を探しています…";

      playerConnection = peer.connect(peerRoomId(code), {
        reliable: true,
        metadata: { mode: role === "spectator" ? "spectator" : "player" }
      });

      playerConnection.on("open", () => {
        $("waiting-status").textContent = role === "spectator"
          ? "観戦席に接続しました。"
          : "対戦相手に接続しました。";
      });
      playerConnection.on("data", handleClientMessage);
      playerConnection.on("close", handleClientDisconnect);
      playerConnection.on("error", handleClientDisconnect);
    });

    peer.on("error", (error) => {
      console.error("PeerJS:", error);
      if (error && (error.type === "peer-unavailable" || error.type === "unavailable-id")) {
        $("waiting-status").textContent = "部屋が見つかりません。コードを確認してください。";
      } else {
        $("waiting-status").textContent = "接続できませんでした。通信環境を確認してください。";
      }
    });
  }

  function handleHostPlayerMessage(message) {
    if (!message || typeof message !== "object" || !connected) return;

    if (message.type === "move") {
      applyMove(Number(message.index), 2);
    } else if (message.type === "rematch" && gameState && gameState.status !== "playing" && gameState.status !== "countdown") {
      beginRound();
    }
  }

  function handleClientMessage(message) {
    if (!message || typeof message !== "object") return;

    if (message.type === "rejected") {
      if (message.reason === "room-full") {
        $("waiting-status").textContent = "この部屋の対戦枠は埋まっています。観戦モードで入り直してください。";
      } else {
        $("game-notice").textContent = message.reason === "occupied"
          ? "そこにはもう石が置かれている。"
          : "その操作は受け付けられませんでした。";
      }
      return;
    }

    if (message.type === "lobby") {
      connected = true;
      if (role === "spectator") {
        showWaiting("", false, message.playerConnected
          ? "対戦者の準備を待っています…"
          : "対戦者が入室すると試合が始まります。");
      }
      updateWaitingAudience(message.spectatorCount);
      return;
    }

    if (message.type === "assigned") {
      if (message.role === "spectator") role = "spectator";
      connected = true;
      return;
    }

    if (message.type === "state" && message.state) {
      receiveState(message);
    }
  }

  function receiveState(message) {
    const previousStatus = gameState ? gameState.status : null;
    gameState = message.state;
    connected = true;
    updateWaitingAudience(message.spectatorCount);

    const serverNow = Number.isFinite(message.serverNow) ? message.serverNow : Date.now();

    if (gameState.status === "countdown") {
      const remaining = Math.max(0, gameState.countdownEndsAt - serverNow);
      localCountdownEndsAt = Date.now() + remaining;
      localGameStartedAt = null;
      localGameFinishedAt = null;
    } else if (gameState.status === "playing") {
      localCountdownEndsAt = null;
      if (previousStatus !== "playing" || localGameStartedAt === null) {
        const elapsedBeforeSnapshot = Math.max(0, serverNow - gameState.startedAt);
        localGameStartedAt = Date.now() - elapsedBeforeSnapshot;
      }
      localGameFinishedAt = null;
    } else {
      localCountdownEndsAt = null;
      if (gameState.finishedAt) {
        const elapsedAfterFinish = Math.max(0, serverNow - gameState.finishedAt);
        localGameFinishedAt = Date.now() - elapsedAfterFinish;
      }
    }

    $("room-mini-code").textContent = roomCode;
    $("connection-label").textContent = role === "spectator" ? "SPECTATING" : "CONNECTED";
    $("connection-dot").style.background = "#80ae87";
    $("game-notice").textContent = "";
    showView("game");
    startTicker();
    render();
  }

  function handleClientDisconnect() {
    connected = false;
    $("connection-label").textContent = "DISCONNECTED";
    $("connection-dot").style.background = "#e37d70";
    if (views.game.hidden) {
      const waitingText = $("waiting-status").textContent;
      if (!waitingText.includes("対戦枠は埋まっています")) {
        $("waiting-status").textContent = "接続が切れました。部屋コードを確認して入り直してください。";
      }
    } else {
      $("game-notice").textContent = "通信が切断されました。ページを退出して入り直してください。";
      render();
    }
  }

  function beginRound() {
    if (!connected || !playerConnection || !playerConnection.open) return;
    gameState = makeCountdownState();
    localCountdownEndsAt = gameState.countdownEndsAt;
    localGameStartedAt = null;
    localGameFinishedAt = null;
    $("game-notice").textContent = "";
    showView("game");
    startTicker();
    publishState();
  }

  function publishState() {
    updateWaitingAudience(getOpenSpectatorCount());
    render();
    broadcastState();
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
        while (
          r >= 0 && r < SIZE &&
          c >= 0 && c < SIZE &&
          gameState.board[r * SIZE + c] === color
        ) {
          line.push(r * SIZE + c);
          r += dr * sign;
          c += dc * sign;
        }
      }

      if (line.length >= 5) return line;
    }
    return [];
  }

  function applyMove(index, color) {
    if (!gameState || !connected || gameState.status !== "playing") {
      if (color === 2) sendTo(playerConnection, { type: "rejected", reason: "not-playing" });
      return false;
    }

    if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) return false;

    if (gameState.board[index] !== 0) {
      if (color === 2) sendTo(playerConnection, { type: "rejected", reason: "occupied" });
      return false;
    }

    gameState.board[index] = color;
    gameState.moveCount += 1;
    gameState.lastMove = index;

    const winningCells = getWinningCells(index, color);
    if (winningCells.length >= 5) {
      gameState.status = "won";
      gameState.winner = color;
      gameState.winningCells = winningCells;
      gameState.finishedAt = Date.now();
      gameState.endReason = "five";
      localGameFinishedAt = Date.now();
    } else if (gameState.moveCount >= CELL_COUNT) {
      gameState.status = "draw";
      gameState.winner = 0;
      gameState.finishedAt = Date.now();
      gameState.endReason = "draw";
      localGameFinishedAt = Date.now();
    }

    publishState();
    return true;
  }

  function requestMove(index) {
    if (!connected || !gameState || gameState.status !== "playing" || role === "spectator") return;
    if (!Number.isInteger(index) || gameState.board[index] !== 0) return;

    if (role === "host") {
      applyMove(index, 1);
    } else if (role === "guest") {
      sendTo(playerConnection, { type: "move", index });
    }
  }

  function startTicker() {
    if (tickerId) return;
    tickerId = window.setInterval(tick, 50);
    tick();
  }

  function tick() {
    if (role === "host" && gameState && gameState.status === "countdown" && Date.now() >= gameState.countdownEndsAt) {
      gameState.status = "playing";
      gameState.startedAt = gameState.countdownEndsAt;
      gameState.countdownEndsAt = null;
      localCountdownEndsAt = null;
      localGameStartedAt = Date.now();
      publishState();
      return;
    }
    updateClock();
  }

  function formatDuration(milliseconds) {
    const secondsTotal = Math.max(0, Math.floor(milliseconds / 1000));
    const minutes = String(Math.floor(secondsTotal / 60)).padStart(2, "0");
    const seconds = String(secondsTotal % 60).padStart(2, "0");
    return minutes + ":" + seconds;
  }

  function updateClock() {
    if (!gameState) return;

    if (gameState.status === "countdown") {
      const endAt = role === "host" ? gameState.countdownEndsAt : localCountdownEndsAt;
      const remaining = Math.max(0, (endAt || Date.now()) - Date.now());
      const countdownNumber = Math.max(0, Math.ceil(remaining / 1000) - 1);
      $("countdown-number").textContent = String(countdownNumber);
      $("clock-label").textContent = "START";
      $("clock-number").textContent = "00:00";
      return;
    }

    if (gameState.status === "playing") {
      const startAt = localGameStartedAt || Date.now();
      $("clock-label").textContent = "TIME";
      $("clock-number").textContent = formatDuration(Date.now() - startAt);
      return;
    }

    const finishAt = localGameFinishedAt || Date.now();
    const startAt = localGameStartedAt || finishAt;
    $("clock-label").textContent = "TIME";
    $("clock-number").textContent = formatDuration(finishAt - startAt);
  }

  function updateConnectionIndicator() {
    const disconnected = !connected || Boolean(gameState && gameState.endReason === "disconnect");
    const label = $("connection-label");
    const badge = label.parentElement;
    if (badge) badge.classList.toggle("is-disconnected", disconnected);
    label.textContent = disconnected ? "DISCONNECTED" : (role === "spectator" ? "SPECTATING" : "CONNECTED");
    $("connection-dot").style.background = disconnected ? "#e37d70" : "#80ae87";
  }

  function render() {
    if (!gameState) return;

    const isCountdown = gameState.status === "countdown";
    const isPlaying = gameState.status === "playing";
    const isFinished = !isCountdown && !isPlaying;
    window.ONLINEBAKA_GAME_ACTIVE = Boolean(connected && (isCountdown || isPlaying));
    updateConnectionIndicator();
    const isSpectator = role === "spectator";
    const myColor = role === "host" ? 1 : (role === "guest" ? 2 : 0);

    $("countdown-overlay").hidden = !isCountdown;
    $("turn-kicker").textContent = isCountdown
      ? "GET READY"
      : (isPlaying ? (isSpectator ? "SPECTATOR MODE" : "SIMULTANEOUS BATTLE") : "GAME OVER");
    $("turn-title").textContent = isCountdown
      ? "まもなく開始"
      : (isPlaying ? (isSpectator ? "観戦中" : "両者同時に着手") : "対局終了");
    $("turn-panel").style.borderColor = isCountdown ? "#806342" : (isPlaying ? "#806342" : "#303438");
    $("move-count").textContent = gameState.moveCount + " MOVES";

    $("black-player-name").textContent = myColor === 1 ? "あなた" : "黒 / ホスト";
    $("white-player-name").textContent = myColor === 2 ? "あなた" : "白 / ゲスト";
    $("black-indicator").classList.toggle("active", connected);
    $("white-indicator").classList.toggle("active", connected);
    $("spectator-count").textContent = String(spectatorCount);

    for (let i = 0; i < CELL_COUNT; i += 1) {
      const cell = cells[i];
      const value = gameState.board[i];
      cell.classList.toggle("black", value === 1);
      cell.classList.toggle("white", value === 2);
      cell.classList.toggle("last-move", gameState.lastMove === i);
      cell.classList.toggle("winning", gameState.winningCells.includes(i));
      cell.disabled = !connected || !isPlaying || isSpectator || value !== 0;

      if (value === 1) {
        cell.setAttribute("aria-label", "黒 " + (Math.floor(i / SIZE) + 1) + "行 " + (i % SIZE + 1) + "列");
      } else if (value === 2) {
        cell.setAttribute("aria-label", "白 " + (Math.floor(i / SIZE) + 1) + "行 " + (i % SIZE + 1) + "列");
      } else {
        cell.setAttribute("aria-label", "空きマス " + (Math.floor(i / SIZE) + 1) + "行 " + (i % SIZE + 1) + "列");
      }
    }

    const resultPanel = $("result-panel");
    resultPanel.hidden = !isFinished;
    $("rematch-button").hidden = isSpectator || (role === "host" && !(playerConnection && playerConnection.open));
    if (isFinished) {
      if (gameState.status === "draw") {
        $("result-title").textContent = "引き分け";
        $("result-detail").textContent = "盤面が全部埋まった。";
      } else if (gameState.status === "abandoned") {
        $("result-title").textContent = "通信終了";
        $("result-detail").textContent = "対戦者が退出しました。";
      } else {
        $("result-title").textContent = gameState.winner === myColor && !isSpectator ? "勝利" : "敗北";
        if (isSpectator) $("result-title").textContent = "試合終了";
        $("result-detail").textContent = gameState.winner === myColor && !isSpectator
          ? "先に5つ並べた。"
          : (isSpectator ? "対局を観戦しました。" : "相手に先を越された。");
      }
      $("rematch-button").textContent = role === "host" ? "もう一局" : "再戦を申し込む";
    }

    if (connected) {
      $("connection-dot").style.background = "#80ae87";
      $("connection-label").textContent = isSpectator ? "SPECTATING" : "CONNECTED";
    }
    updateClock();
  }

  $("create-room-button").addEventListener("click", startHost);

  $("room-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-room-code]");
    if (!button) return;
    setMenuError("");
    joinRoom(button.dataset.roomCode, "player");
  });

  $("refresh-rooms-button").addEventListener("click", () => {
    if (!roomDirectoryRef) {
      setRoomListStatus("Firebase設定待ち：firebase-config.js を設定してください。");
      return;
    }
    $("refresh-rooms-button").disabled = true;
    roomDirectoryRef.once("value")
      .then(renderRoomList)
      .catch((error) => {
        console.error("Room refresh failed:", error);
        setRoomListStatus("部屋一覧の更新エラー: " + firebaseErrorLabel(error));
      })
      .finally(() => {
        $("refresh-rooms-button").disabled = false;
      });
  });

  $("join-form").addEventListener("submit", (event) => {
    event.preventDefault();
    setMenuError("");
    joinRoom($("room-code-input").value, "player");
  });

  $("spectate-button").addEventListener("click", () => {
    setMenuError("");
    joinRoom($("room-code-input").value, "spectator");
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
    if (!connected || !gameState || gameState.status === "playing" || gameState.status === "countdown") return;
    if (role === "host") {
      beginRound();
    } else if (role === "guest") {
      sendTo(playerConnection, { type: "rematch" });
      $("game-notice").textContent = "相手の返答を待っています。";
    }
  });

  createBoard();
  showView("home");
  initializeRoomDirectory();
})();