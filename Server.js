const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));
app.use(express.json());

const PORT = process.env.PORT || 3000;

// Owner password (full control)
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || "Timmy3";

// Role keys (owner can change these)
let ADMIN_KEY = process.env.ADMIN_KEY || "admin-123";
let MOD_KEY = process.env.MOD_KEY || "mod-123";

// ✅ JWT secret (change this in deployment env)
const JWT_SECRET = process.env.JWT_SECRET || "CHANGE_ME_SUPER_SECRET";

// ---------------------------
// Data paths
// ---------------------------
const DATA_DIR = path.join(__dirname, "data");
const LEADERBOARD_FILE = path.join(DATA_DIR, "leaderboard.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");

// ---------------------------
// Helpers
// ---------------------------
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function atomicWriteJson(filepath, obj) {
  ensureDataDir();
  const tmp = filepath + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, filepath);
}

function safeReadJson(filepath, fallback) {
  try {
    if (!fs.existsSync(filepath)) return fallback;
    const raw = fs.readFileSync(filepath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function sanitizeDeviceId(id) {
  let d = String(id || "").trim();
  d = d.slice(0, 80);
  d = d.replace(/[^a-zA-Z0-9\-_]/g, "");
  return d || "";
}

function sanitizeName(name) {
  let n = String(name || "").trim();
  if (!n) n = "Player";
  n = n.slice(0, 16);
  n = n.replace(/[^\w\s\-]/g, "");
  return n || "Player";
}

function sanitizeUsername(u) {
  let s = String(u || "").trim().toLowerCase();
  s = s.slice(0, 16);
  s = s.replace(/[^a-z0-9_]/g, "");
  return s;
}

function makeId(prefix = "id") {
  return prefix + "_" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

// ---------------------------
// Users DB (JSON file)
// ---------------------------
// usersDB shape:
// {
//   usersById: { [userId]: { id, username, passHash, createdAt, lastLoginAt } },
//   idByUsername: { [username]: userId }
// }
let usersDB = { usersById: {}, idByUsername: {} };

function loadUsers() {
  ensureDataDir();
  const db = safeReadJson(USERS_FILE, { usersById: {}, idByUsername: {} });
  if (!db.usersById) db.usersById = {};
  if (!db.idByUsername) db.idByUsername = {};
  usersDB = db;
}

function saveUsers() {
  atomicWriteJson(USERS_FILE, usersDB);
}

loadUsers();

// JWT helpers
function makeTokenForUser(user) {
  return jwt.sign(
    { sub: user.id, username: user.username },
    JWT_SECRET,
    { expiresIn: "30d" }
  );
}

function getUserFromToken(token) {
  try {
    const payload = jwt.verify(String(token || ""), JWT_SECRET);
    const userId = payload?.sub;
    if (!userId) return null;
    const user = usersDB.usersById[userId];
    if (!user) return null;
    return { id: user.id, username: user.username };
  } catch {
    return null;
  }
}

function requireAuth(req, res, next) {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const user = getUserFromToken(token);
  if (!user) return res.status(401).json({ ok: false, error: "Unauthorized" });
  req.user = user;
  next();
}

// Register
app.post("/api/auth/register", (req, res) => {
  const username = sanitizeUsername(req.body?.username);
  const password = String(req.body?.password || "");

  if (!username || username.length < 3) {
    return res.status(400).json({ ok: false, error: "Username must be 3-16 chars (a-z, 0-9, _)." });
  }
  if (password.length < 6) {
    return res.status(400).json({ ok: false, error: "Password must be at least 6 characters." });
  }
  if (usersDB.idByUsername[username]) {
    return res.status(409).json({ ok: false, error: "Username already taken." });
  }

  const id = makeId("u");
  const passHash = bcrypt.hashSync(password, 10);

  usersDB.usersById[id] = {
    id,
    username,
    passHash,
    createdAt: nowIso(),
    lastLoginAt: null
  };
  usersDB.idByUsername[username] = id;
  saveUsers();

  const token = makeTokenForUser(usersDB.usersById[id]);
  res.json({ ok: true, token, user: { id, username } });
});

// Login
app.post("/api/auth/login", (req, res) => {
  const username = sanitizeUsername(req.body?.username);
  const password = String(req.body?.password || "");

  const userId = usersDB.idByUsername[username];
  if (!userId) return res.status(401).json({ ok: false, error: "Invalid username or password." });

  const user = usersDB.usersById[userId];
  if (!user) return res.status(401).json({ ok: false, error: "Invalid username or password." });

  const ok = bcrypt.compareSync(password, user.passHash);
  if (!ok) return res.status(401).json({ ok: false, error: "Invalid username or password." });

  user.lastLoginAt = nowIso();
  saveUsers();

  const token = makeTokenForUser(user);
  res.json({ ok: true, token, user: { id: user.id, username: user.username } });
});

// Me
app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ ok: true, user: req.user });
});

// ---------------------------
// Leaderboard "Database" (JSON file)
// ---------------------------
// leaderboard shape:
// {
//   players: {
//     [identityId]: { identityId, name, points, wins, games, lastUpdated, type: "account"|"device" }
//   }
// }
let leaderboardDB = { players: {} };

function loadLeaderboard() {
  ensureDataDir();
  const db = safeReadJson(LEADERBOARD_FILE, { players: {} });
  if (!db.players) db.players = {};
  leaderboardDB = db;
}

function saveLeaderboard() {
  atomicWriteJson(LEADERBOARD_FILE, leaderboardDB);
}

function sanitizeIdentityId(id) {
  let s = String(id || "").trim();
  s = s.slice(0, 120);
  s = s.replace(/[^a-zA-Z0-9\-_]/g, "");
  return s || "";
}

function upsertLeaderboardPlayer(identityId, name, type) {
  const id = sanitizeIdentityId(identityId);
  if (!id) return null;

  if (!leaderboardDB.players[id]) {
    leaderboardDB.players[id] = {
      identityId: id,
      name: sanitizeName(name),
      points: 0,
      wins: 0,
      games: 0,
      lastUpdated: nowIso(),
      type: type === "account" ? "account" : "device"
    };
  } else {
    leaderboardDB.players[id].name = sanitizeName(name || leaderboardDB.players[id].name);
    leaderboardDB.players[id].lastUpdated = nowIso();
    leaderboardDB.players[id].type = type === "account" ? "account" : leaderboardDB.players[id].type;
  }

  return leaderboardDB.players[id];
}

function addGameResult({ identityId, name, pointsAwarded, type }) {
  const p = upsertLeaderboardPlayer(identityId, name, type);
  if (!p) return;

  p.points += Number(pointsAwarded || 0);
  p.wins += 1;
  p.games += 1;
  p.lastUpdated = nowIso();

  saveLeaderboard();
}

function addGamePlayed(identityId, name, type) {
  const p = upsertLeaderboardPlayer(identityId, name, type);
  if (!p) return;
  p.games += 1;
  p.lastUpdated = nowIso();
  saveLeaderboard();
}

function getTopLeaderboard(limit = 10) {
  const arr = Object.values(leaderboardDB.players || {});
  arr.sort((a, b) => (b.points - a.points) || (b.wins - a.wins) || (b.games - a.games));
  return arr.slice(0, limit);
}

app.get("/api/leaderboard", (req, res) => {
  res.json({ ok: true, top: getTopLeaderboard(10) });
});

loadLeaderboard();

// ---------------------------
// Global live event
// ---------------------------
const liveEvent = {
  enabled: false,
  mode: "NONE", // NONE | DOUBLE_SCORE
  message: ""
};

// ---------------------------
// Rooms
// ---------------------------
// room = {
//  code, hostId, phase, turnIndex, lastEvent,
//  players: [{id,name,ready,score,alive,deviceId, accountId, identityId, identityType}],
//  bans: Map(identityId => {name,at}),
//  logs: [{at, action, by, target, extra?}]
// }
const rooms = new Map();

// ---------------------------
// Voice chat tracking
// ---------------------------
const voicePeersByRoom = new Map();
function getVoiceSet(code) {
  const roomCode = String(code || "").toUpperCase().trim();
  if (!voicePeersByRoom.has(roomCode)) voicePeersByRoom.set(roomCode, new Set());
  return voicePeersByRoom.get(roomCode);
}
function removeFromAllVoiceRooms(socketId) {
  for (const [code, set] of voicePeersByRoom.entries()) {
    if (set.has(socketId)) {
      set.delete(socketId);
      io.to(code).emit("voice:peer-left", { peerId: socketId });
    }
    if (set.size === 0) voicePeersByRoom.delete(code);
  }
}

// ---------------------------
// Game helpers
// ---------------------------
function makeRoomCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function addLog(room, entry) {
  if (!room.logs) room.logs = [];
  room.logs.unshift(entry);
  if (room.logs.length > 200) room.logs.length = 200;
}

function ensureBanMap(room) {
  if (!room.bans) room.bans = new Map();
  return room.bans;
}

function isBanned(room, identityId) {
  return ensureBanMap(room).has(identityId);
}

function banIdentity(room, identityId, name) {
  ensureBanMap(room).set(identityId, { name: String(name || "Unknown"), at: nowIso() });
}

function unbanIdentity(room, identityId) {
  ensureBanMap(room).delete(identityId);
}

function getPlayer(room, socketId) {
  return room.players.find((p) => p.id === socketId);
}

function allReady(room) {
  return room.players.length >= 2 && room.players.every((p) => p.ready);
}

function ensureTurnValid(room) {
  if (room.players.length === 0) return;
  let guard = 0;
  while (guard < 50 && room.players[room.turnIndex] && !room.players[room.turnIndex].alive) {
    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    guard++;
  }
}

function alivePlayers(room) {
  return room.players.filter((p) => p.alive);
}

function resetForNewRound(room) {
  room.phase = "playing";
  room.turnIndex = 0;
  room.lastEvent = { type: "round_start", message: "Round started!" };
  room.players.forEach((p) => {
    p.alive = true;
    p.ready = false;
  });

  // mark games played for everyone
  for (const p of room.players) {
    addGamePlayed(p.identityId, p.name, p.identityType);
  }
}

function endRound(room, winnerId) {
  const winner = room.players.find((p) => p.id === winnerId);

  const pointsAwarded = liveEvent.enabled && liveEvent.mode === "DOUBLE_SCORE" ? 2 : 1;
  if (winner) {
    winner.score += pointsAwarded;

    addGameResult({
      identityId: winner.identityId,
      name: winner.name,
      type: winner.identityType,
      pointsAwarded
    });

    io.emit("leaderboard:update", getTopLeaderboard(10));
  }

  room.phase = "lobby";
  room.turnIndex = 0;

  const msg = winner ? `${winner.name} wins the round! (+${pointsAwarded})` : "Round ended.";
  room.lastEvent = { type: "round_end", message: msg };

  room.players.forEach((p) => {
    p.alive = true;
    p.ready = false;
  });
}

function destroyRoomIfEmpty(code) {
  const room = rooms.get(code);
  if (!room) return;
  if (room.players.length === 0) rooms.delete(code);
}

function getPublicRoomState(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    turnIndex: room.turnIndex,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      ready: p.ready,
      score: p.score,
      alive: p.alive
    })),
    lastEvent: room.lastEvent,
    liveEvent: { ...liveEvent }
  };
}

function broadcastRoom(room) {
  io.to(room.code).emit("room:update", getPublicRoomState(room));
}

function broadcastAllRooms() {
  for (const room of rooms.values()) broadcastRoom(room);
}

// ---------------------------
// Admin auth + roles
// ---------------------------
const tokenToRole = new Map(); // token -> role

function makeToken() {
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

function roleRank(role) {
  if (role === "owner") return 3;
  if (role === "admin") return 2;
  if (role === "mod") return 1;
  return 0;
}

function requireRole(minRole) {
  return (req, res, next) => {
    const token = String(req.headers["x-admin-token"] || "");
    const role = tokenToRole.get(token);
    if (!role) return res.status(401).json({ ok: false, error: "Unauthorized" });

    if (roleRank(role) < roleRank(minRole)) {
      return res.status(403).json({ ok: false, error: `Forbidden: requires ${minRole}` });
    }

    req.adminRole = role;
    next();
  };
}

app.post("/api/admin/login", (req, res) => {
  const secret = String(req.body?.secret || "");

  let role = null;
  if (secret === OWNER_PASSWORD) role = "owner";
  else if (secret === ADMIN_KEY) role = "admin";
  else if (secret === MOD_KEY) role = "mod";

  if (!role) return res.status(401).json({ ok: false, error: "Wrong password/key" });

  const token = makeToken();
  tokenToRole.set(token, role);
  res.json({ ok: true, token, role });
});

app.get("/api/admin/rooms", requireRole("mod"), (req, res) => {
  const data = Array.from(rooms.values()).map((room) => {
    const bans = Array.from(ensureBanMap(room).entries()).map(([identityId, info]) => ({
      identityId,
      name: info.name,
      at: info.at
    }));

    return {
      code: room.code,
      hostId: room.hostId,
      phase: room.phase,
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        ready: p.ready,
        alive: p.alive,
        identityId: p.identityId,
        identityType: p.identityType
      })),
      lastEvent: room.lastEvent,
      bans,
      logs: (room.logs || []).slice(0, 50)
    };
  });

  res.json({ ok: true, rooms: data, liveEvent: { ...liveEvent }, role: req.adminRole });
});

app.get("/api/admin/keys", requireRole("owner"), (req, res) => {
  res.json({ ok: true, adminKey: ADMIN_KEY, modKey: MOD_KEY, role: req.adminRole });
});

app.post("/api/admin/keys", requireRole("owner"), (req, res) => {
  const newAdminKey = String(req.body?.adminKey || "").trim();
  const newModKey = String(req.body?.modKey || "").trim();
  if (newAdminKey.length < 4 || newModKey.length < 4) {
    return res.status(400).json({ ok: false, error: "Keys must be at least 4 characters." });
  }
  ADMIN_KEY = newAdminKey;
  MOD_KEY = newModKey;
  res.json({ ok: true, adminKey: ADMIN_KEY, modKey: MOD_KEY });
});

// kick (mod+)
app.post("/api/admin/kick", requireRole("mod"), (req, res) => {
  const code = String(req.body?.code || "").toUpperCase().trim();
  const playerId = String(req.body?.playerId || "");
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: "Room not found" });

  const player = room.players.find((p) => p.id === playerId);
  if (!player) return res.status(404).json({ ok: false, error: "Player not found" });

  io.to(playerId).emit("room:kicked", { reason: `You were kicked by ${req.adminRole}.` });
  const sock = io.sockets.sockets.get(playerId);
  if (sock) sock.leave(code);

  const vset = getVoiceSet(code);
  if (vset.has(playerId)) {
    vset.delete(playerId);
    io.to(code).emit("voice:peer-left", { peerId: playerId });
  }

  room.players = room.players.filter((p) => p.id !== playerId);
  if (room.hostId === playerId && room.players.length > 0) room.hostId = room.players[0].id;

  room.lastEvent = { type: "admin", message: `${req.adminRole.toUpperCase()} kicked ${player.name}.` };
  addLog(room, { at: nowIso(), action: "KICK", by: req.adminRole, target: player.name });

  if (room.players.length < 2) {
    room.phase = "lobby";
    room.turnIndex = 0;
  } else {
    ensureTurnValid(room);
  }

  broadcastRoom(room);
  destroyRoomIfEmpty(code);
  res.json({ ok: true });
});

// ban (admin+): bans identityId (account OR device)
app.post("/api/admin/ban", requireRole("admin"), (req, res) => {
  const code = String(req.body?.code || "").toUpperCase().trim();
  const playerId = String(req.body?.playerId || "");
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: "Room not found" });

  const player = room.players.find((p) => p.id === playerId);
  if (!player) return res.status(404).json({ ok: false, error: "Player not found" });

  const identityId = String(player.identityId || "");
  if (!identityId) return res.status(400).json({ ok: false, error: "Missing identity for player." });

  banIdentity(room, identityId, player.name);

  io.to(playerId).emit("room:kicked", { reason: "You were BANNED from this room." });
  const sock = io.sockets.sockets.get(playerId);
  if (sock) sock.leave(code);

  const vset = getVoiceSet(code);
  if (vset.has(playerId)) {
    vset.delete(playerId);
    io.to(code).emit("voice:peer-left", { peerId: playerId });
  }

  room.players = room.players.filter((p) => p.id !== playerId);
  if (room.hostId === playerId && room.players.length > 0) room.hostId = room.players[0].id;

  room.lastEvent = { type: "admin", message: `ADMIN banned ${player.name}.` };
  addLog(room, { at: nowIso(), action: "BAN", by: req.adminRole, target: player.name, extra: player.identityType });

  if (room.players.length < 2) {
    room.phase = "lobby";
    room.turnIndex = 0;
  } else {
    ensureTurnValid(room);
  }

  broadcastRoom(room);
  res.json({ ok: true });
});

// unban by identityId (admin+)
app.post("/api/admin/unban", requireRole("admin"), (req, res) => {
  const code = String(req.body?.code || "").toUpperCase().trim();
  const identityId = sanitizeIdentityId(req.body?.identityId);
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: "Room not found" });
  if (!identityId) return res.status(400).json({ ok: false, error: "identityId required" });

  const bans = ensureBanMap(room);
  const info = bans.get(identityId);
  if (!info) return res.status(404).json({ ok: false, error: "Not banned" });

  unbanIdentity(room, identityId);
  room.lastEvent = { type: "admin", message: `${req.adminRole.toUpperCase()} unbanned ${info.name}.` };
  addLog(room, { at: nowIso(), action: "UNBAN", by: req.adminRole, target: info.name });

  broadcastRoom(room);
  res.json({ ok: true });
});

// unban by EXACT name (admin+)
app.post("/api/admin/unbanByName", requireRole("admin"), (req, res) => {
  const code = String(req.body?.code || "").toUpperCase().trim();
  const name = String(req.body?.name || "").trim().toLowerCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: "Room not found" });
  if (!name) return res.status(400).json({ ok: false, error: "name required" });

  const bans = ensureBanMap(room);
  const matches = [];
  for (const [identityId, info] of bans.entries()) {
    if (String(info.name || "").toLowerCase() === name) matches.push({ identityId, name: info.name });
  }
  if (matches.length === 0) return res.status(404).json({ ok: false, error: "No banned player with that exact name" });

  for (const m of matches) unbanIdentity(room, m.identityId);

  room.lastEvent = { type: "admin", message: `${req.adminRole.toUpperCase()} unbanned ${matches.length} match(es) for "${matches[0].name}".` };
  addLog(room, { at: nowIso(), action: "UNBAN_BY_NAME", by: req.adminRole, target: matches[0].name, extra: `count=${matches.length}` });

  broadcastRoom(room);
  res.json({ ok: true, count: matches.length });
});

// clear bans (owner only)
app.post("/api/admin/clearBans", requireRole("owner"), (req, res) => {
  const code = String(req.body?.code || "").toUpperCase().trim();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: "Room not found" });

  room.bans = new Map();
  room.lastEvent = { type: "admin", message: "OWNER cleared all bans for this room." };
  addLog(room, { at: nowIso(), action: "CLEAR_BANS", by: req.adminRole, target: "-" });

  broadcastRoom(room);
  res.json({ ok: true });
});

// end round (admin+)
app.post("/api/admin/endRound", requireRole("admin"), (req, res) => {
  const code = String(req.body?.code || "").toUpperCase().trim();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: "Room not found" });

  room.phase = "lobby";
  room.turnIndex = 0;
  room.players.forEach((p) => {
    p.alive = true;
    p.ready = false;
  });

  room.lastEvent = { type: "admin", message: `${req.adminRole.toUpperCase()} ended the round.` };
  addLog(room, { at: nowIso(), action: "END_ROUND", by: req.adminRole, target: "-" });

  broadcastRoom(room);
  res.json({ ok: true });
});

// live event (admin+)
app.post("/api/admin/liveEvent", requireRole("admin"), (req, res) => {
  const enabled = !!req.body?.enabled;
  const mode = String(req.body?.mode || "NONE");

  liveEvent.enabled = enabled;
  liveEvent.mode = enabled ? mode : "NONE";
  liveEvent.message = enabled
    ? (mode === "DOUBLE_SCORE" ? "🔥 LIVE EVENT: Double Score is ON" : "🔥 LIVE EVENT: Special Mode")
    : "Live event off";

  for (const room of rooms.values()) {
    room.lastEvent = { type: "event", message: liveEvent.message };
    addLog(room, { at: nowIso(), action: "LIVE_EVENT", by: req.adminRole, target: enabled ? mode : "OFF" });
  }
  broadcastAllRooms();

  res.json({ ok: true, liveEvent: { ...liveEvent } });
});

// ---------------------------
// Socket.IO
// ---------------------------
io.on("connection", (socket) => {
  socket.emit("leaderboard:update", getTopLeaderboard(10));

  // ---- VOICE signaling ----
  socket.on("voice:join", ({ code }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const room = rooms.get(roomCode);
    if (!room) return cb && cb({ ok: false, error: "Room not found." });

    const isInRoom = room.players.some((p) => p.id === socket.id);
    if (!isInRoom) return cb && cb({ ok: false, error: "Not in that room." });

    const vset = getVoiceSet(roomCode);
    if (vset.has(socket.id)) return cb && cb({ ok: true });

    const existingPeers = Array.from(vset);
    vset.add(socket.id);

    for (const peerId of existingPeers) {
      io.to(peerId).emit("voice:make-offer", { roomCode, peerId: socket.id });
    }

    socket.emit("voice:peers", { roomCode, peers: existingPeers });
    io.to(roomCode).emit("voice:peer-joined", { peerId: socket.id });

    cb && cb({ ok: true });
  });

  socket.on("voice:leave", ({ code }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const vset = getVoiceSet(roomCode);
    if (vset.has(socket.id)) {
      vset.delete(socket.id);
      io.to(roomCode).emit("voice:peer-left", { peerId: socket.id });
    }
    if (vset.size === 0) voicePeersByRoom.delete(roomCode);
    cb && cb({ ok: true });
  });

  socket.on("voice:offer", ({ code, to, sdp }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const vset = getVoiceSet(roomCode);
    if (!vset.has(socket.id) || !vset.has(to)) return cb && cb({ ok: false });
    io.to(to).emit("voice:offer", { from: socket.id, sdp });
    cb && cb({ ok: true });
  });

  socket.on("voice:answer", ({ code, to, sdp }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const vset = getVoiceSet(roomCode);
    if (!vset.has(socket.id) || !vset.has(to)) return cb && cb({ ok: false });
    io.to(to).emit("voice:answer", { from: socket.id, sdp });
    cb && cb({ ok: true });
  });

  socket.on("voice:ice", ({ code, to, candidate }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const vset = getVoiceSet(roomCode);
    if (!vset.has(socket.id) || !vset.has(to)) return cb && cb({ ok: false });
    io.to(to).emit("voice:ice", { from: socket.id, candidate });
    cb && cb({ ok: true });
  });

  // ---- GAME: create/join with optional account token ----
  function resolveIdentity({ authToken, deviceId, name }) {
    const dev = sanitizeDeviceId(deviceId);
    const displayName = sanitizeName(name);

    const user = authToken ? getUserFromToken(authToken) : null;
    if (user) {
      // account identity
      return {
        ok: true,
        name: sanitizeName(user.username),
        identityId: sanitizeIdentityId(user.id),
        identityType: "account",
        accountId: user.id,
        deviceId: dev
      };
    }
    // guest identity
    if (!dev) return { ok: false, error: "Missing device id (refresh page)." };
    return {
      ok: true,
      name: displayName,
      identityId: sanitizeIdentityId(dev),
      identityType: "device",
      accountId: null,
      deviceId: dev
    };
  }

  socket.on("room:create", ({ name, deviceId, authToken }, cb) => {
    try {
      const ident = resolveIdentity({ authToken, deviceId, name });
      if (!ident.ok) return cb && cb({ ok: false, error: ident.error });

      // Keep leaderboard entry synced
      upsertLeaderboardPlayer(ident.identityId, ident.name, ident.identityType);
      saveLeaderboard();

      let code = makeRoomCode();
      while (rooms.has(code)) code = makeRoomCode();

      const room = {
        code,
        hostId: socket.id,
        phase: "lobby",
        turnIndex: 0,
        lastEvent: { type: "info", message: "Room created." },
        bans: new Map(),
        logs: [],
        players: [{
          id: socket.id,
          name: ident.name,
          ready: false,
          score: 0,
          alive: true,
          deviceId: ident.deviceId,
          accountId: ident.accountId,
          identityId: ident.identityId,
          identityType: ident.identityType
        }]
      };

      rooms.set(code, room);
      socket.join(code);

      addLog(room, { at: nowIso(), action: "ROOM_CREATE", by: "system", target: ident.name });

      broadcastRoom(room);
      cb && cb({ ok: true, code });
    } catch {
      cb && cb({ ok: false, error: "Failed to create room." });
    }
  });

  socket.on("room:join", ({ code, name, deviceId, authToken }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const room = rooms.get(roomCode);
    if (!room) return cb && cb({ ok: false, error: "Room not found." });
    if (room.players.length >= 8) return cb && cb({ ok: false, error: "Room is full (max 8)." });

    const ident = resolveIdentity({ authToken, deviceId, name });
    if (!ident.ok) return cb && cb({ ok: false, error: ident.error });

    // sync leaderboard name
    upsertLeaderboardPlayer(ident.identityId, ident.name, ident.identityType);
    saveLeaderboard();

    if (isBanned(room, ident.identityId)) return cb && cb({ ok: false, error: "You are banned from this room." });

    room.players.push({
      id: socket.id,
      name: ident.name,
      ready: false,
      score: 0,
      alive: true,
      deviceId: ident.deviceId,
      accountId: ident.accountId,
      identityId: ident.identityId,
      identityType: ident.identityType
    });

    socket.join(roomCode);

    room.lastEvent = { type: "info", message: `${ident.name} joined.` };
    addLog(room, { at: nowIso(), action: "JOIN", by: "system", target: ident.name });

    broadcastRoom(room);
    cb && cb({ ok: true, code: roomCode });
  });

  socket.on("room:leave", ({ code }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const room = rooms.get(roomCode);
    if (!room) return cb && cb({ ok: true });

    const vset = getVoiceSet(roomCode);
    if (vset.has(socket.id)) {
      vset.delete(socket.id);
      io.to(roomCode).emit("voice:peer-left", { peerId: socket.id });
    }
    if (vset.size === 0) voicePeersByRoom.delete(roomCode);

    const leaving = room.players.find((p) => p.id === socket.id);
    room.players = room.players.filter((p) => p.id !== socket.id);
    socket.leave(roomCode);

    if (leaving) addLog(room, { at: nowIso(), action: "LEAVE", by: "system", target: leaving.name });

    if (room.hostId === socket.id && room.players.length > 0) {
      room.hostId = room.players[0].id;
      room.lastEvent = { type: "info", message: "Host left. New host assigned." };
      addLog(room, { at: nowIso(), action: "HOST_CHANGE", by: "system", target: room.players[0].name });
    } else {
      room.lastEvent = { type: "info", message: "A player left." };
    }

    if (room.players.length < 2) {
      room.phase = "lobby";
      room.turnIndex = 0;
    } else {
      ensureTurnValid(room);
    }

    broadcastRoom(room);
    destroyRoomIfEmpty(roomCode);

    cb && cb({ ok: true });
  });

  socket.on("player:ready", ({ code, ready }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const room = rooms.get(roomCode);
    if (!room) return cb && cb({ ok: false, error: "Room not found." });

    const player = getPlayer(room, socket.id);
    if (!player) return cb && cb({ ok: false, error: "Not in room." });

    player.ready = !!ready;
    room.lastEvent = { type: "info", message: `${player.name} is ${player.ready ? "ready" : "not ready"}.` };
    addLog(room, { at: nowIso(), action: player.ready ? "READY" : "UNREADY", by: "system", target: player.name });

    broadcastRoom(room);
    cb && cb({ ok: true });
  });

  socket.on("round:start", ({ code }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const room = rooms.get(roomCode);
    if (!room) return cb && cb({ ok: false, error: "Room not found." });
    if (room.hostId !== socket.id) return cb && cb({ ok: false, error: "Only host can start." });
    if (!allReady(room)) return cb && cb({ ok: false, error: "Need 2+ players and everyone ready." });
    if (room.phase !== "lobby") return cb && cb({ ok: false, error: "Round already in progress." });

    resetForNewRound(room);
    ensureTurnValid(room);
    addLog(room, { at: nowIso(), action: "ROUND_START", by: "system", target: "-" });
    broadcastRoom(room);
    cb && cb({ ok: true });
  });

  socket.on("turn:pull", ({ code }, cb) => {
    const roomCode = String(code || "").toUpperCase().trim();
    const room = rooms.get(roomCode);
    if (!room) return cb && cb({ ok: false, error: "Room not found." });
    if (room.phase !== "playing") return cb && cb({ ok: false, error: "No round running." });

    ensureTurnValid(room);
    const current = room.players[room.turnIndex];
    if (!current) return cb && cb({ ok: false, error: "No current player." });
    if (current.id !== socket.id) return cb && cb({ ok: false, error: "Not your turn." });

    const chamber = Math.floor(Math.random() * 6);
    const isOut = chamber === 0;
    if (isOut) current.alive = false;

    room.lastEvent = {
      type: "turn_result",
      message: isOut ? `${current.name} got CLICK 😵 (out)` : `${current.name} got CONFETTI 🎉 (safe)`
    };

    addLog(room, { at: nowIso(), action: "PULL", by: current.name, target: isOut ? "CLICK" : "SAFE" });

    const alive = alivePlayers(room);
    if (alive.length <= 1) {
      const winnerId = alive[0] ? alive[0].id : null;
      endRound(room, winnerId);
      addLog(room, { at: nowIso(), action: "ROUND_END", by: "system", target: alive[0]?.name || "none" });

      broadcastRoom(room);
      return cb && cb({ ok: true, done: true });
    }

    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    ensureTurnValid(room);
    broadcastRoom(room);

    cb && cb({ ok: true, done: false });
  });

  socket.on("disconnect", () => {
    removeFromAllVoiceRooms(socket.id);

    for (const [code, room] of rooms.entries()) {
      const wasInRoom = room.players.some((p) => p.id === socket.id);
      if (!wasInRoom) continue;

      const leaving = room.players.find((p) => p.id === socket.id);
      room.players = room.players.filter((p) => p.id !== socket.id);

      if (leaving) addLog(room, { at: nowIso(), action: "DISCONNECT", by: "system", target: leaving.name });

      if (room.hostId === socket.id && room.players.length > 0) {
        room.hostId = room.players[0].id;
        room.lastEvent = { type: "info", message: "Host disconnected. New host assigned." };
        addLog(room, { at: nowIso(), action: "HOST_CHANGE", by: "system", target: room.players[0].name });
      } else {
        room.lastEvent = { type: "info", message: "A player disconnected." };
      }

      if (room.players.length < 2) {
        room.phase = "lobby";
        room.turnIndex = 0;
      } else {
        ensureTurnValid(room);
      }

      broadcastRoom(room);
      destroyRoomIfEmpty(code);
    }
  });
});

server.listen(PORT, () => {
  console.log(`✅ Server running on http://localhost:${PORT}`);
});
