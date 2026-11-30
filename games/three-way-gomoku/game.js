(() => {
  "use strict";

  const SIZE = 15;
  const CELL_COUNT = SIZE * SIZE;
  const COUNTDOWN_MS = 4000;
  const PEER_PREFIX = "ob-three-way-gomoku-";
  const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const ROOM_DIRECTORY_PATH = "onlinebaka/three-way-gomoku/rooms";
  const ROOM_STALE_MS = 120000;
  const COLOR_NAMES = { 1: "黒", 2: "白", 3: "赤" };

  const $ = (id) => document.getElementById(id);
  const views = {
    home: $("home-view"),
    waiting: $("waiting-view"),
    game: $("game-view")
  };

  const boardEl = $("board");
  const cells = [];
  const playerConnections = new Map();
  const spectatorConnections = new Map();

  let peer = null;
  let playerConnection = null;
  let role = null;
  let mySeat = 0;
  let roomCode = "";
  let connected = false;
  let gameState = null;
  let spectatorCount = 0;
  let currentPlayerCount = 1;
  let tickerId = null;
  let localCountdownEndsAt = null;
  let localGameStartedAt = null;
  let localGameFinishedAt = null;
  let hasRequestedRematch = false;
  const rematchVotes = new Set();

  let firebaseDb = null;
  let roomDirectoryRef = null;
  let directoryReady = false;
  let ownRoomRef = null;
  let ownRoomCode = "";
  let roomHeartbeatId = null;

  function showView(name) {
    Object.keys(views).forEach((key) => {
      views[key].hidden = key !== name;
    });
  }

  function setMenuError(message) {
    $("menu-error").textContent = message || "";
  }

  function setRoomListStatus(message) {
    $("room-list-status").textContent = message || "";
  }

  function firebaseErrorLabel(error) {
    const detail = error && (error.code || error.message);
    return String(detail || "unknown").slice(0, 120);
  }

  function getPlayerCount() {
    let count = 1;
    playerConnections.forEach((seat, connection) => {
      if (connection && connection.open) count += 1;
    });
    return count;
  }

  function getOpenSpectatorCount() {
    let count = 0;
    spectatorConnections.forEach((connection) => {
      if (connection && connection.open) count += 1;
    });
    return count;
  }

  function updateWaitingPlayers(count) {
    currentPlayerCount = Number.isFinite(count) ? count : getPlayerCount();
    $("waiting-player-count").textContent = currentPlayerCount + " / 3 人";
  }

  function updateWaitingAudience(count) {
    spectatorCount = Number.isFinite(count) ? count : getOpenSpectatorCount();
    $("waiting-spectator-count").textContent = String(spectatorCount);
    $("waiting-audience").hidden = spectatorCount === 0;
    $("spectator-count").textContent = String(spectatorCount);
  }

  function renderRoomList(snapshot) {
    const roomList = $("room-list");
    const rooms = [];
    const now = Date.now();

    snapshot.forEach((child) => {
      const data = child.val() || {};
      const code = String(data.code || child.key || "").toUpperCase();
      const lastSeen = Number(data.lastSeen || 0);
      const players = Number(data.players || 1);
      if (
        data.status === "waiting" &&
        /^[A-HJ-NP-Z2-9]{6}$/.test(code) &&
        lastSeen > 0 &&
        now - lastSeen < ROOM_STALE_MS &&
        players >= 1 &&
        players < 3
      ) {
        rooms.push({
          code,
          players,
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
      status.textContent = room.players + " / 3 人";

      const arrow = document.createElement("span");
      arrow.className = "room-entry-arrow";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "↗";

      button.append(code, status, arrow);
      roomList.appendChild(button);
    });

    setRoomListStatus("部屋を選択して参加。3人そろうと自動で開始します。");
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
        if (role === "host" && peer && !gameState) registerOwnRoom();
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
    if (!directoryReady || role !== "host" || !peer || !roomCode || gameState || getPlayerCount() >= 3) return;

    if (ownRoomRef && ownRoomCode === roomCode) {
      ownRoomRef.update({
        players: getPlayerCount(),
        lastSeen: firebase.database.ServerValue.TIMESTAMP
      }).catch(() => {});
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
        players: getPlayerCount(),
        maxPlayers: 3,
        createdAt: firebase.database.ServerValue.TIMESTAMP,
        lastSeen: firebase.database.ServerValue.TIMESTAMP
      });

      if (role !== "host" || ownRoomRef !== ref || gameState || getPlayerCount() >= 3) {
        await ref.remove().catch(() => {});
        return;
      }

      if (roomHeartbeatId) window.clearInterval(roomHeartbeatId);
      roomHeartbeatId = window.setInterval(() => {
        if (ownRoomRef === ref) {
          ref.update({
            players: getPlayerCount(),
            lastSeen: firebase.database.ServerValue.TIMESTAMP
          }).catch((error) => console.warn("Room heartbeat failed:", error));
        }
      }, 15000);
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

  function syncRoomListing() {
    if (role !== "host" || gameState || getPlayerCount() >= 3) {
      removeOwnRoomListing();
      return;
    }
    if (ownRoomRef) {
      ownRoomRef.update({
        players: getPlayerCount(),
        lastSeen: firebase.database.ServerValue.TIMESTAMP
      }).catch(() => {});
    } else {
      registerOwnRoom();
    }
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
      turn: 1,
      lastMove: -1,
      winningCells: [],
      rematchVotes: 0,
      countdownEndsAt,
      startedAt: countdownEndsAt,
      finishedAt: null,
      endReason: ""
    };
  }

  function cloneState() {
    return gameState ? JSON.parse(JSON.stringify(gameState)) : null;
  }

  function onConnectionOpen(connection, callback) {
    let handled = false;
    const run = () => {
      if (handled || !connection || !connection.open) return;
      handled = true;
      callback();
    };
    connection.on("open", run);
    // PeerJS may deliver an already-open DataConnection to the peer event handler.
    // Check its current state as well as listening for the event.
    if (connection && connection.open) window.setTimeout(run, 0);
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

  function sendLobbyTo(connection) {
    sendTo(connection, {
      type: "lobby",
      playerCount: getPlayerCount(),
      spectatorCount: getOpenSpectatorCount()
    });
  }

  function broadcastLobby() {
    updateWaitingPlayers(getPlayerCount());
    updateWaitingAudience(getOpenSpectatorCount());
    playerConnections.forEach((seat, connection) => sendLobbyTo(connection));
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
      playerCount: getPlayerCount(),
      spectatorCount: getOpenSpectatorCount()
    });
  }

  function broadcastState() {
    playerConnections.forEach((seat, connection) => sendStateTo(connection));
    spectatorConnections.forEach((connection) => sendStateTo(connection));
  }

  function publishState() {
    updateWaitingPlayers(getPlayerCount());
    updateWaitingAudience(getOpenSpectatorCount());
    render();
    broadcastState();
  }

  function cleanUp() {
    removeOwnRoomListing();
    connected = false;
    gameState = null;
    window.ONLINEBAKA_GAME_ACTIVE = false;
    role = null;
    mySeat = 0;
    roomCode = "";
    localCountdownEndsAt = null;
    localGameStartedAt = null;
    localGameFinishedAt = null;
    hasRequestedRematch = false;
    rematchVotes.clear();

    if (tickerId) {
      window.clearInterval(tickerId);
      tickerId = null;
    }

    const oldPlayerConnection = playerConnection;
    playerConnection = null;
    if (oldPlayerConnection) {
      try { oldPlayerConnection.close(); } catch (_) {}
    }

    const oldPlayerConnections = [...playerConnections.keys()];
    playerConnections.clear();
    oldPlayerConnections.forEach((connection) => {
      try { connection.close(); } catch (_) {}
    });

    const oldSpectators = [...spectatorConnections.values()];
    spectatorConnections.clear();
    oldSpectators.forEach((connection) => {
      try { connection.close(); } catch (_) {}
    });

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
      ? "あと2人の参加を待っています"
      : (role === "spectator" ? "試合の開始を待っています" : "3人目の参加を待っています");
    $("room-code-wrap").hidden = !isHost;
    $("room-code").textContent = code || "------";
    $("waiting-status").textContent = message || "";
    $("waiting-audience").hidden = true;
    updateWaitingPlayers(getPlayerCount());
    showView("waiting");
  }

  function rejectConnection(incoming, reason) {
    onConnectionOpen(incoming, () => {
      sendTo(incoming, { type: "rejected", reason });
      window.setTimeout(() => incoming.close(), 180);
    });
  }

  function handleIncomingConnection(incoming) {
    const requestedMode = incoming.metadata && incoming.metadata.mode === "spectator"
      ? "spectator"
      : "player";

    if (requestedMode === "player") {
      const occupiedSeats = new Set(playerConnections.values());
      const availableSeat = [2, 3].find((seat) => !occupiedSeats.has(seat));
      if (gameState || !availableSeat || getPlayerCount() >= 3) {
        rejectConnection(incoming, "room-full");
        return;
      }

      playerConnections.set(incoming, availableSeat);
      incoming.on("data", (message) => handleHostPlayerMessage(message, incoming));
      onConnectionOpen(incoming, () => {
        if (!playerConnections.has(incoming)) return;
        sendTo(incoming, {
          type: "assigned",
          role: "player",
          seat: availableSeat,
          color: availableSeat
        });
        updateWaitingPlayers(getPlayerCount());
        updateWaitingAudience(getOpenSpectatorCount());

        if (getPlayerCount() >= 3) {
          removeOwnRoomListing();
          beginRound();
        } else {
          syncRoomListing();
          broadcastLobby();
        }
      });
      incoming.on("close", () => handlePlayerDisconnect(incoming));
      incoming.on("error", () => handlePlayerDisconnect(incoming));
      return;
    }

    const spectatorId = incoming.peer || ("spectator-" + Math.random().toString(36).slice(2));
    spectatorConnections.set(spectatorId, incoming);

    onConnectionOpen(incoming, () => {
      if (!spectatorConnections.has(spectatorId)) return;
      sendTo(incoming, { type: "assigned", role: "spectator" });
      updateWaitingAudience(getOpenSpectatorCount());
      if (gameState) {
        sendStateTo(incoming);
        broadcastState();
      } else {
        sendLobbyTo(incoming);
        broadcastLobby();
      }
    });
    incoming.on("close", () => removeSpectator(spectatorId, incoming));
    incoming.on("error", () => removeSpectator(spectatorId, incoming));
  }

  function removeSpectator(id, connection) {
    if (spectatorConnections.get(id) !== connection) return;
    spectatorConnections.delete(id);
    updateWaitingAudience(getOpenSpectatorCount());
    if (gameState) broadcastState();
    else broadcastLobby();
  }

  function handlePlayerDisconnect(disconnectedConnection) {
    if (!playerConnections.has(disconnectedConnection)) return;
    playerConnections.delete(disconnectedConnection);
    connected = getPlayerCount() >= 3;

    if (gameState && (gameState.status === "playing" || gameState.status === "countdown")) {
      gameState.status = "abandoned";
      gameState.winner = 0;
      gameState.finishedAt = Date.now();
      gameState.endReason = "disconnect";
      localGameFinishedAt = Date.now();
      publishState();
    } else if (!gameState) {
      syncRoomListing();
      broadcastLobby();
    } else {
      publishState();
    }
  }

  function startHost() {
    if (typeof window.Peer !== "function") {
      setMenuError("通信ライブラリを読み込めませんでした。ページを再読み込みしてください。");
      return;
    }

    cleanUp();
    role = "host";
    mySeat = 1;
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
      $("waiting-status").textContent = "コードを共有して、あと2人を待ってください。";
      updateWaitingPlayers(1);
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
    showWaiting("", false, role === "spectator" ? "観戦席に接続しています…" : "部屋に接続しています…");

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
        : "参加枠を確認しています…";

      playerConnection = peer.connect(peerRoomId(code), {
        reliable: true,
        metadata: { mode: role === "spectator" ? "spectator" : "player" }
      });

      onConnectionOpen(playerConnection, () => {
        $("waiting-status").textContent = role === "spectator"
          ? "観戦席に接続しました。"
          : "接続しました。3人そろうと開始します。";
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

  function sendRejectToSeat(seat, reason) {
    playerConnections.forEach((assignedSeat, connection) => {
      if (assignedSeat === seat) sendTo(connection, { type: "rejected", reason });
    });
  }

  function handleHostPlayerMessage(message, connection) {
    if (!message || typeof message !== "object" || !playerConnections.has(connection)) return;
    const seat = playerConnections.get(connection);

    if (message.type === "move") {
      applyMove(Number(message.index), seat, connection);
    } else if (message.type === "rematch" && gameState && gameState.status !== "playing" && gameState.status !== "countdown") {
      requestRematch(seat);
    }
  }

  function handleClientMessage(message) {
    if (!message || typeof message !== "object") return;

    if (message.type === "rejected") {
      if (message.reason === "room-full") {
        $("waiting-status").textContent = "この部屋の参加枠は埋まっています。別の部屋を選んでください。";
      } else if (message.reason === "not-your-turn") {
        $("game-notice").textContent = "まだあなたの手番ではありません。";
      } else if (message.reason === "occupied") {
        $("game-notice").textContent = "そこにはすでに石があります。";
      } else {
        $("game-notice").textContent = "その操作は受け付けられませんでした。";
      }
      return;
    }

    if (message.type === "lobby") {
      connected = true;
      updateWaitingPlayers(Number(message.playerCount || 1));
      updateWaitingAudience(Number(message.spectatorCount || 0));
      if (role === "spectator") {
        $("waiting-status").textContent = "参加者 " + (message.playerCount || 1) + " / 3 人。全員そろうと開始します。";
      } else {
        $("waiting-status").textContent = "現在 " + (message.playerCount || 1) + " / 3 人。全員そろうと開始します。";
      }
      return;
    }

    if (message.type === "assigned") {
      connected = true;
      if (message.role === "spectator") {
        role = "spectator";
        mySeat = 0;
      } else {
        role = "guest";
        mySeat = Number(message.seat) || 0;
      }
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
    updateWaitingPlayers(Number(message.playerCount || 3));
    updateWaitingAudience(Number(message.spectatorCount || 0));

    const serverNow = Number.isFinite(message.serverNow) ? message.serverNow : Date.now();

    if (gameState.status === "countdown") {
      const remaining = Math.max(0, gameState.countdownEndsAt - serverNow);
      localCountdownEndsAt = Date.now() + remaining;
      localGameStartedAt = null;
      localGameFinishedAt = null;
      hasRequestedRematch = false;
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
      if (!$("waiting-status").textContent.includes("参加枠は埋まっています")) {
        $("waiting-status").textContent = "接続が切れました。部屋コードを確認して入り直してください。";
      }
    } else {
      $("game-notice").textContent = "通信が切断されました。ページを退出して入り直してください。";
      render();
    }
  }

  function beginRound() {
    if (role !== "host" || getPlayerCount() < 3) return;
    connected = true;
    updateWaitingPlayers(getPlayerCount());
    gameState = makeCountdownState();
    rematchVotes.clear();
    hasRequestedRematch = false;
    localCountdownEndsAt = gameState.countdownEndsAt;
    localGameStartedAt = null;
    localGameFinishedAt = null;
    $("game-notice").textContent = "";
    showView("game");
    startTicker();
    publishState();
  }

  function requestRematch(seat) {
    if (role !== "host" || !gameState || gameState.status === "playing" || gameState.status === "countdown") return;
    if (seat < 1 || seat > 3 || rematchVotes.has(seat)) return;
    rematchVotes.add(seat);
    gameState.rematchVotes = rematchVotes.size;
    if (rematchVotes.size >= 3 && getPlayerCount() >= 3) {
      beginRound();
    } else {
      publishState();
    }
  }

  function publishState() {
    updateWaitingPlayers(getPlayerCount());
    updateWaitingAudience(getOpenSpectatorCount());
    render();
    broadcastState();
  }

  function getWinningCells(index, color) {
    const row = Math.floor(index / SIZE);
    const col = index % SIZE;
    const directions = [[1, 0], [0, 1], [1, 1], [1, -1]];

    for (const [dr, dc] of directions) {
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

  function applyMove(index, seat, sourceConnection) {
    if (!gameState || gameState.status !== "playing") {
      if (sourceConnection) sendTo(sourceConnection, { type: "rejected", reason: "not-playing" });
      return false;
    }
    if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) return false;
    if (seat !== gameState.turn) {
      if (sourceConnection) sendTo(sourceConnection, { type: "rejected", reason: "not-your-turn" });
      return false;
    }
    if (gameState.board[index] !== 0) {
      if (sourceConnection) sendTo(sourceConnection, { type: "rejected", reason: "occupied" });
      return false;
    }

    gameState.board[index] = seat;
    gameState.moveCount += 1;
    gameState.lastMove = index;

    const winningCells = getWinningCells(index, seat);
    if (winningCells.length >= 5) {
      gameState.status = "won";
      gameState.winner = seat;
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
    } else {
      gameState.turn = (seat % 3) + 1;
    }

    publishState();
    return true;
  }

  function requestMove(index) {
    if (!connected || !gameState || gameState.status !== "playing" || role === "spectator") return;
    if (!Number.isInteger(index) || gameState.board[index] !== 0) return;
    if (mySeat !== gameState.turn) return;

    if (role === "host") {
      applyMove(index, 1, null);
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
    const turnName = COLOR_NAMES[gameState.turn] || "次";
    const names = [
      { id: "black", color: 1, label: "BLACK / HOST" },
      { id: "white", color: 2, label: "WHITE / PLAYER 2" },
      { id: "red", color: 3, label: "RED / PLAYER 3" }
    ];

    $("countdown-overlay").hidden = !isCountdown;
    $("turn-kicker").textContent = isCountdown
      ? "THREE PLAYERS"
      : (isPlaying ? (isSpectator ? "SPECTATOR MODE" : "YOUR TURN / WAIT") : "GAME OVER");
    $("turn-title").textContent = isCountdown
      ? "3人そろった。まもなく開始"
      : (isPlaying
        ? (isSpectator ? turnName + "の番です" : (gameState.turn === mySeat ? "あなたの番です" : turnName + "の番です"))
        : "対局終了");
    $("turn-panel").style.borderColor = isCountdown ? "#806342" : (isPlaying ? "#806342" : "#303438");
    $("move-count").textContent = gameState.moveCount + " MOVES";

    names.forEach((player) => {
      const own = mySeat === player.color && !isSpectator;
      $(player.id + "-player-name").textContent = own ? "あなた" : player.label;
      $(player.id + "-indicator").classList.toggle("active", isPlaying && gameState.turn === player.color);
    });
    $("spectator-count").textContent = String(spectatorCount);

    for (let i = 0; i < CELL_COUNT; i += 1) {
      const cell = cells[i];
      const value = gameState.board[i];
      cell.classList.toggle("black", value === 1);
      cell.classList.toggle("white", value === 2);
      cell.classList.toggle("red", value === 3);
      cell.classList.toggle("last-move", gameState.lastMove === i);
      cell.classList.toggle("winning", gameState.winningCells.includes(i));
      cell.disabled = !connected || !isPlaying || isSpectator || mySeat !== gameState.turn || value !== 0;

      const row = Math.floor(i / SIZE) + 1;
      const col = (i % SIZE) + 1;
      cell.setAttribute("aria-label", value
        ? COLOR_NAMES[value] + " " + row + "行 " + col + "列"
        : "空きマス " + row + "行 " + col + "列");
    }

    const resultPanel = $("result-panel");
    resultPanel.hidden = !isFinished;
    $("rematch-button").hidden = isSpectator;
    $("rematch-button").disabled = hasRequestedRematch || currentPlayerCount < 3;
    if (isFinished) {
      if (gameState.status === "draw") {
        $("result-title").textContent = "引き分け";
        $("result-detail").textContent = "盤面がすべて埋まった。";
      } else if (gameState.status === "abandoned") {
        $("result-title").textContent = "通信終了";
        $("result-detail").textContent = "参加者の通信が切断されました。";
      } else {
        $("result-title").textContent = gameState.winner === mySeat && !isSpectator ? "勝利" : "敗北";
        if (isSpectator) $("result-title").textContent = "試合終了";
        $("result-detail").textContent = isSpectator
          ? COLOR_NAMES[gameState.winner] + "の勝利を見届けました。"
          : (gameState.winner === mySeat ? "先に5つ並べた。" : COLOR_NAMES[gameState.winner] + "が先に5つ並べた。");
      }
      $("rematch-button").textContent = hasRequestedRematch
        ? "再戦希望を送信済み"
        : "もう一局 (" + Number(gameState.rematchVotes || 0) + " / 3)";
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
      setRoomListStatus("Firebase設定待ち：firebase-config.js を確認してください。");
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
    if (!connected || !gameState || gameState.status === "playing" || gameState.status === "countdown" || hasRequestedRematch) return;
    if (role === "host") {
      hasRequestedRematch = true;
      requestRematch(1);
    } else if (role === "guest") {
      hasRequestedRematch = true;
      sendTo(playerConnection, { type: "rematch" });
      render();
    }
  });

  createBoard();
  showView("home");
  initializeRoomDirectory();
})();