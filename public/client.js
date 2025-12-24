const socket = io();

let currentRoomCode = null;
let lastRoomState = null;

// --------------------
// Device ID (fallback identity)
// --------------------
function getOrMakeDeviceId() {
  let id = localStorage.getItem("deviceId") || "";
  if (!id) {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      id = window.crypto.randomUUID().replace(/-/g, "");
    } else {
      id = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    }
    localStorage.setItem("deviceId", id);
  }
  return id;
}
const DEVICE_ID = getOrMakeDeviceId();

// --------------------
// Auth (Accounts)
// --------------------
const authTokenKey = "authToken";
let authToken = localStorage.getItem(authTokenKey) || "";
let authUser = null;

// Auth UI
const authUserInput = document.getElementById("authUser");
const authPassInput = document.getElementById("authPass");
const registerBtn = document.getElementById("registerBtn");
const loginBtn = document.getElementById("loginBtn");
const logoutBtn = document.getElementById("logoutBtn");
const authMsg = document.getElementById("authMsg");
const whoami = document.getElementById("whoami");
const accountLoggedOut = document.getElementById("accountLoggedOut");
const accountLoggedIn = document.getElementById("accountLoggedIn");

// --------------------
// Elements (Game UI)
// --------------------
const screenHome = document.getElementById("screenHome");
const screenRoom = document.getElementById("screenRoom");

const nameInput = document.getElementById("nameInput");
const codeInput = document.getElementById("codeInput");
const createBtn = document.getElementById("createBtn");
const joinBtn = document.getElementById("joinBtn");
const homeMsg = document.getElementById("homeMsg");

const roomCodeLabel = document.getElementById("roomCodeLabel");
const roomPhase = document.getElementById("roomPhase");
const playersList = document.getElementById("playersList");
const scoreList = document.getElementById("scoreList");

const readyToggle = document.getElementById("readyToggle");
const startBtn = document.getElementById("startBtn");
const pullBtn = document.getElementById("pullBtn");
const turnLabel = document.getElementById("turnLabel");
const eventMsg = document.getElementById("eventMsg");

const copyBtn = document.getElementById("copyBtn");
const leaveBtn = document.getElementById("leaveBtn");

// Leaderboard UI
const leaderboardList = document.getElementById("leaderboardList");

// --------------------
// Voice UI
// --------------------
const voiceJoinBtn = document.getElementById("voiceJoinBtn");
const voiceLeaveBtn = document.getElementById("voiceLeaveBtn");
const voiceMuteBtn = document.getElementById("voiceMuteBtn");
const voiceStatus = document.getElementById("voiceStatus");
const voicePeersList = document.getElementById("voicePeers");

// --------------------
// Admin Modal (unchanged)
// --------------------
const adminOpenBtn = document.getElementById("adminOpenBtn");
const adminModal = document.getElementById("adminModal");
const adminCloseBtn = document.getElementById("adminCloseBtn");

const adminRoleLabel = document.getElementById("adminRoleLabel");

const adminLoginView = document.getElementById("adminLoginView");
const adminPanelView = document.getElementById("adminPanelView");

const adminSecretInput = document.getElementById("adminSecretInput");
const adminLoginBtn = document.getElementById("adminLoginBtn");
const adminLoginMsg = document.getElementById("adminLoginMsg");

const adminEventToggle = document.getElementById("adminEventToggle");
const adminApplyEventBtn = document.getElementById("adminApplyEventBtn");
const adminEventMsg = document.getElementById("adminEventMsg");

const adminRefreshBtn = document.getElementById("adminRefreshBtn");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const adminRoomsList = document.getElementById("adminRoomsList");

const unbanRoomInput = document.getElementById("unbanRoomInput");
const unbanNameInput = document.getElementById("unbanNameInput");
const unbanByNameBtn = document.getElementById("unbanByNameBtn");
const unbanMsg = document.getElementById("unbanMsg");

const ownerKeysBox = document.getElementById("ownerKeysBox");
const newAdminKey = document.getElementById("newAdminKey");
const newModKey = document.getElementById("newModKey");
const saveKeysBtn = document.getElementById("saveKeysBtn");
const keysMsg = document.getElementById("keysMsg");

let adminToken = localStorage.getItem("adminToken") || "";
let adminRole = localStorage.getItem("adminRole") || "";

// --------------------
// Helpers
// --------------------
function setMsg(el, msg) {
  if (!el) return;
  el.textContent = msg || "";
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function roleRank(role) {
  if (role === "owner") return 3;
  if (role === "admin") return 2;
  if (role === "mod") return 1;
  return 0;
}

function shortId(id) {
  const s = String(id || "");
  if (s.length <= 10) return s;
  return s.slice(0, 6) + "…" + s.slice(-4);
}

function showHome(msg = "") {
  screenHome.classList.remove("hidden");
  screenRoom.classList.add("hidden");
  homeMsg.textContent = msg;
}

function showRoom() {
  screenHome.classList.add("hidden");
  screenRoom.classList.remove("hidden");
}

function myName() {
  // if logged in, server will override name to username anyway
  const n = (nameInput.value || "").trim();
  return n || "Player";
}

function currentPlayer(state) {
  return state.players.find((p) => p.id === socket.id);
}

function isMyTurn(state) {
  if (state.phase !== "playing") return false;
  const alive = state.players.filter((p) => p.alive);
  if (alive.length <= 1) return false;
  const cur = state.players[state.turnIndex];
  return cur && cur.id === socket.id;
}

// --------------------
// Auth API
// --------------------
async function authFetch(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const res = await fetch(path, { ...options, headers });
  return res.json();
}

function setAuthUI() {
  const loggedIn = !!authUser;
  accountLoggedOut.classList.toggle("hidden", loggedIn);
  accountLoggedIn.classList.toggle("hidden", !loggedIn);

  if (loggedIn) {
    whoami.textContent = `${authUser.username}`;
    nameInput.value = authUser.username;
    nameInput.disabled = true;
  } else {
    nameInput.disabled = false;
  }
}

async function loadMe() {
  if (!authToken) {
    authUser = null;
    setAuthUI();
    return;
  }
  const data = await authFetch("/api/auth/me");
  if (!data.ok) {
    authToken = "";
    localStorage.removeItem(authTokenKey);
    authUser = null;
    setAuthUI();
    return;
  }
  authUser = data.user;
  setAuthUI();
}

async function doRegister() {
  setMsg(authMsg, "");
  const username = (authUserInput.value || "").trim();
  const password = (authPassInput.value || "").trim();

  const data = await authFetch("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ username, password })
  });

  if (!data.ok) return setMsg(authMsg, data.error || "Register failed.");

  authToken = data.token;
  localStorage.setItem(authTokenKey, authToken);
  authUser = data.user;

  authPassInput.value = "";
  setMsg(authMsg, "Registered + logged in!");
  setAuthUI();
  fetchLeaderboard();
}

async function doLogin() {
  setMsg(authMsg, "");
  const username = (authUserInput.value || "").trim();
  const password = (authPassInput.value || "").trim();

  const data = await authFetch("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password })
  });

  if (!data.ok) return setMsg(authMsg, data.error || "Login failed.");

  authToken = data.token;
  localStorage.setItem(authTokenKey, authToken);
  authUser = data.user;

  authPassInput.value = "";
  setMsg(authMsg, "Logged in!");
  setAuthUI();
  fetchLeaderboard();
}

function doLogout() {
  authToken = "";
  localStorage.removeItem(authTokenKey);
  authUser = null;
  setMsg(authMsg, "Logged out.");
  setAuthUI();
  fetchLeaderboard();
}

if (registerBtn) registerBtn.addEventListener("click", doRegister);
if (loginBtn) loginBtn.addEventListener("click", doLogin);
if (logoutBtn) logoutBtn.addEventListener("click", doLogout);

// Load auth state
loadMe();

// --------------------
// Leaderboard
// --------------------
function renderLeaderboard(top) {
  if (!leaderboardList) return;

  if (!top || top.length === 0) {
    leaderboardList.innerHTML = `<div class="item"><div><strong>No scores yet</strong></div><div class="badge">Play a round!</div></div>`;
    return;
  }

  const myIdentity = authUser ? authUser.id : DEVICE_ID;

  leaderboardList.innerHTML = "";
  top.forEach((p, i) => {
    const div = document.createElement("div");
    div.className = "item";

    const isMe = p.identityId === myIdentity;
    div.innerHTML = `
      <div>
        <strong>${i + 1}. ${escapeHtml(p.name || "Player")}</strong>
        ${isMe ? `<span class="badge">YOU</span>` : ``}
        <div class="hint">wins: ${p.wins || 0} • games: ${p.games || 0} • ${escapeHtml(p.type || "")}</div>
      </div>
      <div class="badge">points: ${p.points || 0}</div>
    `;
    leaderboardList.appendChild(div);
  });
}

async function fetchLeaderboard() {
  try {
    const r = await fetch("/api/leaderboard");
    const data = await r.json();
    if (data.ok) renderLeaderboard(data.top);
  } catch {
    // ignore
  }
}

socket.on("leaderboard:update", (top) => renderLeaderboard(top));
fetchLeaderboard();

// --------------------
// Voice Chat (unchanged)
// --------------------
let voiceEnabled = false;
let voiceMuted = false;
let localStream = null;
const voicePeers = new Map();

const RTC_CONFIG = {
  iceServers: [{ urls: ["stun:stun.l.google.com:19302"] }]
};

function setVoiceUI() {
  if (!voiceStatus) return;

  voiceJoinBtn.disabled = !currentRoomCode || voiceEnabled;
  voiceLeaveBtn.disabled = !voiceEnabled;
  voiceMuteBtn.disabled = !voiceEnabled;

  voiceMuteBtn.textContent = voiceMuted ? "Unmute" : "Mute";
  voiceStatus.textContent = voiceEnabled
    ? `Voice connected • peers: ${voicePeers.size}`
    : "Not connected to voice.";
}

function renderVoicePeers() {
  if (!voicePeersList) return;
  voicePeersList.innerHTML = "";

  if (!voiceEnabled) {
    voicePeersList.innerHTML = `<div class="item"><div><strong>Voice off</strong></div><div class="badge">Join Voice</div></div>`;
    return;
  }

  if (voicePeers.size === 0) {
    voicePeersList.innerHTML = `<div class="item"><div><strong>No one else</strong></div><div class="badge">Waiting…</div></div>`;
    return;
  }

  for (const [peerId] of voicePeers.entries()) {
    const div = document.createElement("div");
    div.className = "item";
    div.innerHTML = `<div><strong>Peer</strong><div class="hint">${escapeHtml(shortId(peerId))}</div></div><div class="badge">Voice</div>`;
    voicePeersList.appendChild(div);
  }
}

function applyMuteState() {
  if (!localStream) return;
  for (const track of localStream.getAudioTracks()) track.enabled = !voiceMuted;
}

async function ensureLocalStream() {
  if (localStream) return localStream;

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  });

  localStream = stream;
  applyMuteState();
  return localStream;
}

function createPeerConnection(peerId) {
  if (voicePeers.has(peerId) && voicePeers.get(peerId).pc) return voicePeers.get(peerId).pc;

  const pc = new RTCPeerConnection(RTC_CONFIG);

  if (localStream) {
    for (const track of localStream.getTracks()) pc.addTrack(track, localStream);
  }

  pc.onicecandidate = (event) => {
    if (!event.candidate || !currentRoomCode) return;
    socket.emit("voice:ice", { code: currentRoomCode, to: peerId, candidate: event.candidate });
  };

  pc.ontrack = (event) => {
    const stream = event.streams && event.streams[0] ? event.streams[0] : null;
    if (!stream) return;

    let entry = voicePeers.get(peerId);
    if (!entry) return;

    if (!entry.audioEl) {
      const audio = document.createElement("audio");
      audio.autoplay = true;
      audio.playsInline = true;
      audio.srcObject = stream;
      entry.audioEl = audio;
      audio.style.display = "none";
      document.body.appendChild(audio);
    } else {
      entry.audioEl.srcObject = stream;
    }
  };

  pc.onconnectionstatechange = () => {
    if (["failed", "disconnected", "closed"].includes(pc.connectionState)) {
      removePeer(peerId);
      setVoiceUI();
      renderVoicePeers();
    }
  };

  const existing = voicePeers.get(peerId) || { pc: null, audioEl: null };
  existing.pc = pc;
  voicePeers.set(peerId, existing);

  setVoiceUI();
  renderVoicePeers();
  return pc;
}

function removePeer(peerId) {
  const entry = voicePeers.get(peerId);
  if (!entry) return;
  try { entry.pc && entry.pc.close(); } catch {}
  if (entry.audioEl) {
    try { entry.audioEl.srcObject = null; } catch {}
    try { entry.audioEl.remove(); } catch {}
  }
  voicePeers.delete(peerId);
}

async function joinVoice() {
  if (!currentRoomCode) return setMsg(eventMsg, "Join a room first.");
  if (voiceEnabled) return;

  try {
    await ensureLocalStream();
    socket.emit("voice:join", { code: currentRoomCode }, (res) => {
      if (!res?.ok) return setMsg(eventMsg, res?.error || "Voice join failed.");
      voiceEnabled = true;
      setVoiceUI();
      renderVoicePeers();
      setMsg(eventMsg, "Voice connected.");
    });
  } catch {
    setMsg(eventMsg, "Mic permission denied or no mic found.");
  }
}

function leaveVoice() {
  if (!voiceEnabled) return;

  for (const [peerId] of voicePeers.entries()) removePeer(peerId);

  if (localStream) for (const t of localStream.getTracks()) { try { t.stop(); } catch {} }
  localStream = null;

  if (currentRoomCode) socket.emit("voice:leave", { code: currentRoomCode });

  voiceEnabled = false;
  voiceMuted = false;
  setVoiceUI();
  renderVoicePeers();
  setMsg(eventMsg, "Left voice.");
}

async function makeOffer(toPeerId) {
  const pc = createPeerConnection(toPeerId);
  const offer = await pc.createOffer({ offerToReceiveAudio: true });
  await pc.setLocalDescription(offer);

  socket.emit("voice:offer", { code: currentRoomCode, to: toPeerId, sdp: pc.localDescription });
}

socket.on("voice:make-offer", async ({ roomCode, peerId }) => {
  if (!voiceEnabled || !currentRoomCode || roomCode !== currentRoomCode) return;
  try { await makeOffer(peerId); } catch {}
});

socket.on("voice:peers", ({ roomCode, peers }) => {
  if (!voiceEnabled || !currentRoomCode || roomCode !== currentRoomCode) return;
  for (const pid of peers || []) {
    if (pid === socket.id) continue;
    if (!voicePeers.has(pid)) voicePeers.set(pid, { pc: null, audioEl: null });
  }
  setVoiceUI();
  renderVoicePeers();
});

socket.on("voice:peer-joined", ({ peerId }) => {
  if (!voiceEnabled || peerId === socket.id) return;
  if (!voicePeers.has(peerId)) voicePeers.set(peerId, { pc: null, audioEl: null });
  setVoiceUI();
  renderVoicePeers();
});

socket.on("voice:peer-left", ({ peerId }) => {
  removePeer(peerId);
  setVoiceUI();
  renderVoicePeers();
});

socket.on("voice:offer", async ({ from, sdp }) => {
  if (!voiceEnabled || !currentRoomCode) return;
  try {
    const pc = createPeerConnection(from);
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit("voice:answer", { code: currentRoomCode, to: from, sdp: pc.localDescription });
  } catch {}
});

socket.on("voice:answer", async ({ from, sdp }) => {
  const entry = voicePeers.get(from);
  if (!entry?.pc) return;
  try { await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp)); } catch {}
});

socket.on("voice:ice", async ({ from, candidate }) => {
  const entry = voicePeers.get(from);
  const pc = entry?.pc || createPeerConnection(from);
  try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch {}
});

if (voiceJoinBtn) voiceJoinBtn.addEventListener("click", joinVoice);
if (voiceLeaveBtn) voiceLeaveBtn.addEventListener("click", leaveVoice);
if (voiceMuteBtn) voiceMuteBtn.addEventListener("click", () => {
  if (!voiceEnabled) return;
  voiceMuted = !voiceMuted;
  applyMuteState();
  setVoiceUI();
});

setVoiceUI();
renderVoicePeers();

// --------------------
// Room rendering
// --------------------
function renderRoom(state) {
  lastRoomState = state;
  roomCodeLabel.textContent = state.code;

  const phaseText = state.phase === "playing" ? "Round running" : "Lobby (ready up)";
  roomPhase.textContent = `${phaseText} • Host: ${state.players.find(p => p.id === state.hostId)?.name ?? "?"}`;

  setMsg(eventMsg, state.lastEvent?.message || "");

  playersList.innerHTML = "";
  for (const p of state.players) {
    const div = document.createElement("div");
    div.className = "item";

    const left = document.createElement("div");
    left.innerHTML = `<strong>${escapeHtml(p.name)}</strong> ${p.id === state.hostId ? '<span class="badge">HOST</span>' : ""}`;

    const right = document.createElement("div");
    const badge = state.phase === "lobby"
      ? `<span class="badge">${p.ready ? "READY" : "NOT READY"}</span>`
      : `<span class="badge">${p.alive ? "IN" : "OUT"}</span>`;
    right.innerHTML = badge;

    div.appendChild(left);
    div.appendChild(right);
    playersList.appendChild(div);
  }

  scoreList.innerHTML = "";
  const sorted = [...state.players].sort((a, b) => b.score - a.score);
  for (const p of sorted) {
    const div = document.createElement("div");
    div.className = "item";
    div.innerHTML = `<div><strong>${escapeHtml(p.name)}</strong></div><div class="badge">Score: ${p.score}</div>`;
    scoreList.appendChild(div);
  }

  const me = currentPlayer(state);
  readyToggle.checked = !!me?.ready;

  const amHost = state.hostId === socket.id;
  const canStart = amHost && state.phase === "lobby" && state.players.length >= 2 && state.players.every(p => p.ready);
  startBtn.classList.toggle("hidden", !amHost);
  startBtn.disabled = !canStart;

  if (state.phase === "lobby") {
    turnLabel.textContent = "Waiting in lobby…";
    pullBtn.disabled = true;
  } else {
    const cur = state.players[state.turnIndex];
    const curName = cur ? cur.name : "?";
    turnLabel.textContent = isMyTurn(state) ? "YOUR TURN — Pull!" : `Turn: ${curName}`;
    pullBtn.disabled = !isMyTurn(state);
  }

  setVoiceUI();
  renderVoicePeers();
}

// --------------------
// Game buttons
// --------------------
createBtn.addEventListener("click", () => {
  setMsg(homeMsg, "");
  socket.emit(
    "room:create",
    { name: myName(), deviceId: DEVICE_ID, authToken },
    (res) => {
      if (!res?.ok) return setMsg(homeMsg, res?.error || "Create failed.");
      currentRoomCode = res.code;
      showRoom();
      setVoiceUI();
      renderVoicePeers();
    }
  );
});

joinBtn.addEventListener("click", () => {
  setMsg(homeMsg, "");
  const code = (codeInput.value || "").trim().toUpperCase();
  if (!code) return setMsg(homeMsg, "Enter a room code.");
  socket.emit(
    "room:join",
    { code, name: myName(), deviceId: DEVICE_ID, authToken },
    (res) => {
      if (!res?.ok) return setMsg(homeMsg, res?.error || "Join failed.");
      currentRoomCode = res.code;
      showRoom();
      setVoiceUI();
      renderVoicePeers();
    }
  );
});

readyToggle.addEventListener("change", () => {
  if (!currentRoomCode) return;
  socket.emit("player:ready", { code: currentRoomCode, ready: readyToggle.checked }, (res) => {
    if (!res?.ok) setMsg(eventMsg, res?.error || "Ready failed.");
  });
});

startBtn.addEventListener("click", () => {
  if (!currentRoomCode) return;
  socket.emit("round:start", { code: currentRoomCode }, (res) => {
    if (!res?.ok) setMsg(eventMsg, res?.error || "Start failed.");
  });
});

pullBtn.addEventListener("click", () => {
  if (!currentRoomCode) return;
  pullBtn.disabled = true;
  socket.emit("turn:pull", { code: currentRoomCode }, (res) => {
    if (!res?.ok) setMsg(eventMsg, res?.error || "Turn failed.");
  });
});

copyBtn.addEventListener("click", async () => {
  if (!currentRoomCode) return;
  try {
    await navigator.clipboard.writeText(currentRoomCode);
    setMsg(eventMsg, "Copied room code!");
  } catch {
    setMsg(eventMsg, "Couldn’t copy. Select and copy manually.");
  }
});

leaveBtn.addEventListener("click", () => {
  leaveVoice();
  if (!currentRoomCode) return showHome("Left room.");
  socket.emit("room:leave", { code: currentRoomCode }, () => {
    currentRoomCode = null;
    lastRoomState = null;
    showHome("Left room.");
    setVoiceUI();
    renderVoicePeers();
  });
});

socket.on("room:kicked", ({ reason }) => {
  leaveVoice();
  currentRoomCode = null;
  lastRoomState = null;
  closeAdmin();
  showHome(reason || "You were removed from the room.");
  setVoiceUI();
  renderVoicePeers();
});

socket.on("room:update", (state) => {
  if (!currentRoomCode) return;
  if (state.code !== currentRoomCode) return;
  renderRoom(state);
});

// --------------------
// Admin modal (same as before) — only 1 change: unban uses identityId now
// --------------------
function openAdmin() {
  adminModal.classList.remove("hidden");
  setMsg(adminLoginMsg, "");
  setMsg(adminEventMsg, "");
  setMsg(keysMsg, "");
  setMsg(unbanMsg, "");

  adminRoleLabel.textContent = adminRole || "none";

  if (adminToken) {
    showAdminPanel();
    adminRefreshRooms();
    refreshOwnerKeysUI();
  } else {
    showAdminLogin();
  }
}

function closeAdmin() {
  adminModal.classList.add("hidden");
}

function showAdminLogin() {
  adminLoginView.classList.remove("hidden");
  adminPanelView.classList.add("hidden");
  ownerKeysBox.classList.add("hidden");
  adminRoleLabel.textContent = "none";
}

function showAdminPanel() {
  adminLoginView.classList.add("hidden");
  adminPanelView.classList.remove("hidden");
  adminRoleLabel.textContent = adminRole || "unknown";
}

async function adminApi(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-admin-token": adminToken,
      ...(options.headers || {})
    }
  });

  if (res.status === 401) {
    adminLogout("Logged out (bad token).");
    return { ok: false, error: "Logged out (bad token)." };
  }

  return res.json();
}

async function adminLogin() {
  setMsg(adminLoginMsg, "");
  const secret = adminSecretInput.value || "";

  const res = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret })
  });

  const data = await res.json();
  if (!data.ok) return setMsg(adminLoginMsg, data.error || "Login failed.");

  adminToken = data.token;
  adminRole = data.role;

  localStorage.setItem("adminToken", adminToken);
  localStorage.setItem("adminRole", adminRole);

  adminSecretInput.value = "";
  showAdminPanel();
  adminRefreshRooms();
  refreshOwnerKeysUI();
}

function applyRolePermissionsUI() {
  const canAdmin = roleRank(adminRole) >= roleRank("admin");
  const isOwner = adminRole === "owner";

  adminEventToggle.disabled = !canAdmin;
  adminApplyEventBtn.disabled = !canAdmin;
  unbanByNameBtn.disabled = !canAdmin;

  ownerKeysBox.classList.toggle("hidden", !isOwner);
}

function renderBans(room) {
  const bans = room.bans || [];
  if (bans.length === 0) return `<div class="hint">No bans in this room.</div>`;

  const canUnban = roleRank(adminRole) >= roleRank("admin");

  return bans.map((b) => {
    const btn = canUnban
      ? `<button class="ghost" data-admin-unban="${room.code}|${b.identityId}">Unban</button>`
      : `<button class="ghost" disabled title="Admin+ only">Unban</button>`;

    return `
      <div class="item" style="margin-top:8px;">
        <div>
          <strong>${escapeHtml(b.name)}</strong>
          <span class="badge">${escapeHtml(b.at || "")}</span>
          <div class="hint">id: ${escapeHtml(shortId(b.identityId))}</div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${btn}
        </div>
      </div>
    `;
  }).join("");
}

function renderLogs(room) {
  const logs = room.logs || [];
  if (logs.length === 0) return `<div class="hint">No logs yet.</div>`;

  return logs.slice(0, 12).map((l) => {
    const extra = l.extra ? ` • ${escapeHtml(l.extra)}` : "";
    return `
      <div class="item" style="margin-top:8px;">
        <div>
          <strong>${escapeHtml(l.action)}</strong>
          <span class="badge">${escapeHtml(l.at || "")}</span>
          <div class="hint">by: ${escapeHtml(l.by)} • target: ${escapeHtml(l.target)}${extra}</div>
        </div>
      </div>
    `;
  }).join("");
}

function renderAdminRooms(data) {
  adminRoomsList.innerHTML = "";
  adminRole = data.role || adminRole;
  localStorage.setItem("adminRole", adminRole);
  adminRoleLabel.textContent = adminRole;

  applyRolePermissionsUI();
  adminEventToggle.checked = !!data.liveEvent?.enabled && data.liveEvent?.mode === "DOUBLE_SCORE";

  const canAdmin = roleRank(adminRole) >= roleRank("admin");
  const isOwner = adminRole === "owner";

  for (const room of data.rooms) {
    const wrap = document.createElement("div");
    wrap.className = "item";
    wrap.style.display = "block";

    const clearBansBtn = isOwner
      ? `<button class="ghost" data-admin-clearbans="${room.code}">Clear Bans</button>`
      : `<button class="ghost" disabled title="Owner only">Clear Bans</button>`;

    const playersHtml = room.players.map((p) => {
      const banBtn = canAdmin
        ? `<button class="danger" data-admin-ban="${room.code}|${p.id}">Ban</button>`
        : `<button class="danger" disabled title="Admin+ only">Ban</button>`;

      return `
        <div class="item" style="margin-top:8px;">
          <div>
            <strong>${escapeHtml(p.name)}</strong>
            <span class="badge">score: ${p.score}</span>
            <span class="badge">${p.alive ? "IN" : "OUT"}</span>
            <span class="badge">${escapeHtml(p.identityType || "")}</span>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="ghost" data-admin-kick="${room.code}|${p.id}">Kick</button>
            ${banBtn}
          </div>
        </div>
      `;
    }).join("");

    const endBtn = canAdmin
      ? `<button class="ghost" data-admin-end="${room.code}">End Round</button>`
      : `<button class="ghost" disabled title="Admin+ only">End Round</button>`;

    wrap.innerHTML = `
      <div style="display:flex; justify-content:space-between; gap:10px; align-items:center;">
        <div>
          <strong>Room ${room.code}</strong>
          <div class="hint">Phase: ${room.phase} • Players: ${room.players.length}</div>
          <div class="msg">${escapeHtml(room.lastEvent?.message || "")}</div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${endBtn}
          ${clearBansBtn}
        </div>
      </div>

      <div class="divider"></div>
      <h4 style="margin:0;">Players</h4>
      ${playersHtml}

      <div class="divider"></div>
      <h4 style="margin:0;">Bans</h4>
      ${renderBans(room)}

      <div class="divider"></div>
      <h4 style="margin:0;">Recent Logs</h4>
      ${renderLogs(room)}
    `;

    adminRoomsList.appendChild(wrap);
  }
}

async function adminRefreshRooms() {
  const data = await adminApi("/api/admin/rooms");
  if (!data.ok) return setMsg(adminLoginMsg, data.error || "Admin error.");
  renderAdminRooms(data);
}

async function adminApplyEvent() {
  setMsg(adminEventMsg, "");
  if (roleRank(adminRole) < roleRank("admin")) return setMsg(adminEventMsg, "Admin+ only.");

  const enabled = !!adminEventToggle.checked;
  const data = await adminApi("/api/admin/liveEvent", {
    method: "POST",
    body: JSON.stringify({ enabled, mode: "DOUBLE_SCORE" })
  });

  if (!data.ok) return setMsg(adminEventMsg, data.error || "Failed.");
  setMsg(adminEventMsg, enabled ? "Live Event ON!" : "Live Event OFF.");
  adminRefreshRooms();
}

async function adminUnbanByName() {
  setMsg(unbanMsg, "");
  if (roleRank(adminRole) < roleRank("admin")) return setMsg(unbanMsg, "Admin+ only.");

  const code = (unbanRoomInput.value || "").trim().toUpperCase();
  const name = (unbanNameInput.value || "").trim();
  if (!code) return setMsg(unbanMsg, "Enter room code.");
  if (!name) return setMsg(unbanMsg, "Enter exact player name.");

  const res = await adminApi("/api/admin/unbanByName", {
    method: "POST",
    body: JSON.stringify({ code, name })
  });

  if (!res.ok) return setMsg(unbanMsg, res.error || "Unban failed.");
  setMsg(unbanMsg, `Unbanned ${res.count} ban(s) for "${name}".`);
  adminRefreshRooms();
}

function adminLogout(msg = "Logged out.") {
  adminToken = "";
  adminRole = "";
  localStorage.removeItem("adminToken");
  localStorage.removeItem("adminRole");
  setMsg(adminEventMsg, msg);
  showAdminLogin();
}

async function refreshOwnerKeysUI() {
  if (adminRole !== "owner" || !adminToken) return;
  const data = await adminApi("/api/admin/keys");
  if (!data.ok) return;
  newAdminKey.value = data.adminKey || "";
  newModKey.value = data.modKey || "";
}

async function saveKeys() {
  setMsg(keysMsg, "");
  if (adminRole !== "owner") return setMsg(keysMsg, "Owner only.");

  const adminKey = (newAdminKey.value || "").trim();
  const modKey = (newModKey.value || "").trim();

  const data = await adminApi("/api/admin/keys", {
    method: "POST",
    body: JSON.stringify({ adminKey, modKey })
  });

  if (!data.ok) return setMsg(keysMsg, data.error || "Failed.");
  setMsg(keysMsg, "Keys saved!");
}

adminOpenBtn.addEventListener("click", openAdmin);
adminCloseBtn.addEventListener("click", closeAdmin);
adminLoginBtn.addEventListener("click", adminLogin);
adminRefreshBtn.addEventListener("click", adminRefreshRooms);
adminApplyEventBtn.addEventListener("click", adminApplyEvent);
adminLogoutBtn.addEventListener("click", () => adminLogout());
saveKeysBtn.addEventListener("click", saveKeys);
unbanByNameBtn.addEventListener("click", adminUnbanByName);

document.addEventListener("click", async (e) => {
  const kick = e.target.getAttribute("data-admin-kick");
  const ban = e.target.getAttribute("data-admin-ban");
  const unban = e.target.getAttribute("data-admin-unban");
  const end = e.target.getAttribute("data-admin-end");
  const clearBans = e.target.getAttribute("data-admin-clearbans");

  if (kick) {
    const [code, playerId] = kick.split("|");
    const r = await adminApi("/api/admin/kick", { method: "POST", body: JSON.stringify({ code, playerId }) });
    if (!r.ok) setMsg(adminEventMsg, r.error || "Kick failed.");
    adminRefreshRooms();
  }

  if (ban) {
    if (roleRank(adminRole) < roleRank("admin")) return setMsg(adminEventMsg, "Admin+ only.");
    const [code, playerId] = ban.split("|");
    const r = await adminApi("/api/admin/ban", { method: "POST", body: JSON.stringify({ code, playerId }) });
    if (!r.ok) setMsg(adminEventMsg, r.error || "Ban failed.");
    else setMsg(adminEventMsg, "Banned!");
    adminRefreshRooms();
  }

  if (unban) {
    if (roleRank(adminRole) < roleRank("admin")) return setMsg(adminEventMsg, "Admin+ only.");
    const [code, identityId] = unban.split("|");
    const r = await adminApi("/api/admin/unban", { method: "POST", body: JSON.stringify({ code, identityId }) });
    if (!r.ok) setMsg(adminEventMsg, r.error || "Unban failed.");
    else setMsg(adminEventMsg, "Unbanned!");
    adminRefreshRooms();
  }

  if (end) {
    if (roleRank(adminRole) < roleRank("admin")) return setMsg(adminEventMsg, "Admin+ only.");
    const r = await adminApi("/api/admin/endRound", { method: "POST", body: JSON.stringify({ code: end }) });
    if (!r.ok) setMsg(adminEventMsg, r.error || "End failed.");
    adminRefreshRooms();
  }

  if (clearBans) {
    if (adminRole !== "owner") return setMsg(adminEventMsg, "Owner only.");
    const r = await adminApi("/api/admin/clearBans", { method: "POST", body: JSON.stringify({ code: clearBans }) });
    if (!r.ok) setMsg(adminEventMsg, r.error || "Clear bans failed.");
    else setMsg(adminEventMsg, "Cleared bans.");
    adminRefreshRooms();
  }
});

setInterval(() => {
  const isOpen = !adminModal.classList.contains("hidden");
  const inPanel = !adminPanelView.classList.contains("hidden");
  if (isOpen && inPanel && adminToken) adminRefreshRooms();
}, 2000);

adminModal.addEventListener("click", (e) => {
  if (e.target === adminModal) closeAdmin();
});

// Start
showHome("");
