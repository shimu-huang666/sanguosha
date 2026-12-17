#!/usr/bin/env node

// lobby/src/server/createServer.ts
var import_ws = require("ws");

// lobby/src/server/replays.ts
var import_node_fs = require("node:fs");
var import_node_path = require("node:path");
var import_node_zlib = require("node:zlib");
var DEFAULT_REPLAY_LIMIT = 50;
var MAX_REPLAY_LIMIT = 1e4;
var MAX_EVENTS_PER_MATCH = 5e4;
var MAX_BYTES_PER_MATCH = 16 * 1024 * 1024;
var MAX_PLAYERS = 20;
function parseLimit(raw) {
  const value = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    return DEFAULT_REPLAY_LIMIT;
  }
  return Math.min(value, MAX_REPLAY_LIMIT);
}
function sanitizeText(value, fallback, maxLength = 64) {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : fallback;
}
function sanitizeIdPart(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
}
function sanitizeNamePair(value, fallbackMode) {
  if (Array.isArray(value) && value.length >= 2) {
    return [sanitizeText(value[0], "\u8054\u673A\u5BF9\u5C40", 64), sanitizeText(value[1], fallbackMode, 80)];
  }
  return ["\u8054\u673A\u5BF9\u5C40", fallbackMode];
}
function sanitizePlayers(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (out.length >= MAX_PLAYERS) break;
    const name = sanitizeText(item, "", 24);
    if (name) out.push(name);
  }
  return out;
}
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function isReplayMeta(value) {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && typeof value.matchId === "string" && typeof value.time === "number" && Number.isSafeInteger(value.time) && typeof value.mode === "string" && Array.isArray(value.name) && value.name.length === 2 && typeof value.name[0] === "string" && typeof value.name[1] === "string" && typeof value.name1 === "string" && typeof value.host === "string" && Array.isArray(value.players) && typeof value.win === "boolean" && typeof value.unfinished === "boolean";
}
function estimateEventBytes(event) {
  try {
    return Buffer.byteLength(JSON.stringify(event) ?? "");
  } catch {
    return 0;
  }
}
function openReplays(options = {}) {
  const dir = (0, import_node_path.resolve)(options.dir || process.env.NONAME_REPLAY_DIR || "replays");
  const limit = parseLimit(options.limit ?? process.env.NONAME_REPLAY_LIMIT);
  const indexFile = (0, import_node_path.join)(dir, "index.json");
  let index = [];
  const activeByOwner = /* @__PURE__ */ new Map();
  const ensureDir = () => {
    if (!(0, import_node_fs.existsSync)(dir)) {
      (0, import_node_fs.mkdirSync)(dir, { recursive: true });
    }
  };
  const replayFilePath = (id) => (0, import_node_path.join)(dir, `${id}.json.gz`);
  const saveIndex = () => {
    ensureDir();
    const data = JSON.stringify(index);
    (0, import_node_fs.writeFileSync)(indexFile + ".tmp", data, { mode: 384 });
    (0, import_node_fs.renameSync)(indexFile + ".tmp", indexFile);
  };
  const removeReplayFile = (id) => {
    const file = replayFilePath(id);
    try {
      if ((0, import_node_fs.existsSync)(file)) {
        (0, import_node_fs.unlinkSync)(file);
      }
    } catch (error) {
      console.error("Unable to delete expired replay file:", file, error);
    }
  };
  const loadIndex = () => {
    try {
      if (!(0, import_node_fs.existsSync)(indexFile)) return;
      const raw = (0, import_node_fs.readFileSync)(indexFile, "utf8");
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      index = parsed.filter(isReplayMeta).filter((item) => (0, import_node_fs.existsSync)(replayFilePath(item.id))).sort((a, b) => b.time - a.time);
      if (index.length > limit) {
        const expired = index.splice(limit);
        for (const item of expired) {
          removeReplayFile(item.id);
        }
        saveIndex();
      }
    } catch (error) {
      console.error("Unable to load replay index:", error);
      index = [];
    }
  };
  const nextUniqueTime = (preferred) => {
    let time = typeof preferred === "number" && Number.isSafeInteger(preferred) && preferred > 0 ? preferred : Date.now();
    const used = new Set(index.map((item) => item.time));
    while (used.has(time)) {
      time++;
    }
    return time;
  };
  const appendValidEvents = (active, events) => {
    if (!Array.isArray(events) || events.length === 0) return;
    for (const item of events) {
      if (active.video.length >= MAX_EVENTS_PER_MATCH) break;
      if (!isRecord(item) || typeof item.type !== "string") continue;
      const bytes = estimateEventBytes(item);
      if (bytes === 0 || active.approxBytes + bytes > MAX_BYTES_PER_MATCH) break;
      active.video.push(item);
      active.approxBytes += bytes;
    }
  };
  const persistActive = (ownerKey, unfinished, win, metaPatch) => {
    const active = activeByOwner.get(ownerKey);
    if (!active) return null;
    activeByOwner.delete(ownerKey);
    if (active.video.length === 0) {
      return null;
    }
    if (isRecord(metaPatch)) {
      if (metaPatch.name) active.name = sanitizeNamePair(metaPatch.name, active.mode);
      if (metaPatch.name1) active.name1 = sanitizeText(metaPatch.name1, active.name1, 64);
      if (typeof metaPatch.name2 === "string") {
        active.name2 = sanitizeText(metaPatch.name2, "", 64) || void 0;
      }
      if (metaPatch.players) {
        const players = sanitizePlayers(metaPatch.players);
        if (players.length) active.players = players;
      }
    }
    const time = nextUniqueTime(active.time);
    const safeMatchId = sanitizeIdPart(active.matchId) || "match";
    const id = `${time}_${safeMatchId}`;
    const record = {
      name: active.name,
      mode: active.mode,
      video: active.video,
      win: win === true,
      unfinished,
      name1: active.name1,
      ...active.name2 ? { name2: active.name2 } : {},
      time
    };
    const meta = {
      id,
      matchId: active.matchId,
      time,
      mode: active.mode,
      name: active.name,
      name1: active.name1,
      ...active.name2 ? { name2: active.name2 } : {},
      host: active.host,
      players: active.players,
      win: win === true,
      unfinished,
      eventCount: active.video.length
    };
    try {
      ensureDir();
      const compressed = (0, import_node_zlib.gzipSync)(Buffer.from(JSON.stringify(record), "utf8"));
      const file = replayFilePath(id);
      (0, import_node_fs.writeFileSync)(file + ".tmp", compressed, { mode: 384 });
      (0, import_node_fs.renameSync)(file + ".tmp", file);
      index.unshift(meta);
      index.sort((a, b) => b.time - a.time);
      if (index.length > limit) {
        const expired = index.splice(limit);
        for (const item of expired) {
          removeReplayFile(item.id);
        }
      }
      saveIndex();
      return meta;
    } catch (error) {
      console.error("Unable to persist replay:", error);
      return null;
    }
  };
  loadIndex();
  return {
    get limit() {
      return limit;
    },
    get dir() {
      return dir;
    },
    list() {
      return index.slice();
    },
    get(id) {
      if (typeof id !== "string") return null;
      const entry = index.find((item) => item.id === id);
      if (!entry) return null;
      try {
        const compressed = (0, import_node_fs.readFileSync)(replayFilePath(entry.id));
        const parsed = JSON.parse((0, import_node_zlib.gunzipSync)(compressed).toString("utf8"));
        return isRecord(parsed) && Array.isArray(parsed.video) ? parsed : null;
      } catch (error) {
        console.error("Unable to read replay file:", entry.id, error);
        return null;
      }
    },
    startMatch(ownerKey, matchId, rawMeta, initialEvents, hostNickname) {
      const cleanMatchId = sanitizeIdPart(matchId);
      if (!cleanMatchId) return null;
      let finalizedPrevious = null;
      const existing = activeByOwner.get(ownerKey);
      if (existing && existing.matchId !== cleanMatchId) {
        finalizedPrevious = persistActive(ownerKey, true, false);
      }
      if (existing && existing.matchId === cleanMatchId) {
        appendValidEvents(existing, initialEvents);
        return finalizedPrevious;
      }
      const metaObj = isRecord(rawMeta) ? rawMeta : {};
      const mode = sanitizeText(metaObj.mode, "identity", 32);
      const active = {
        matchId: cleanMatchId,
        time: typeof metaObj.time === "number" && Number.isSafeInteger(metaObj.time) && metaObj.time > 0 ? metaObj.time : Date.now(),
        mode,
        name: sanitizeNamePair(metaObj.name, mode),
        name1: sanitizeText(metaObj.name1, "caocao", 64),
        name2: sanitizeText(metaObj.name2, "", 64) || void 0,
        host: sanitizeText(hostNickname, "\u65E0\u540D\u73A9\u5BB6", 24),
        players: sanitizePlayers(metaObj.players),
        video: [],
        approxBytes: 0
      };
      appendValidEvents(active, initialEvents);
      activeByOwner.set(ownerKey, active);
      return finalizedPrevious;
    },
    appendEvents(ownerKey, matchId, events) {
      const cleanMatchId = sanitizeIdPart(matchId);
      const active = activeByOwner.get(ownerKey);
      if (!active || !cleanMatchId || active.matchId !== cleanMatchId) {
        return false;
      }
      appendValidEvents(active, events);
      return true;
    },
    finishMatch(ownerKey, matchId, finalEvents, win, metaPatch) {
      const cleanMatchId = sanitizeIdPart(matchId);
      const active = activeByOwner.get(ownerKey);
      if (!active || !cleanMatchId || active.matchId !== cleanMatchId) {
        return null;
      }
      appendValidEvents(active, finalEvents);
      return persistActive(ownerKey, false, win === true, metaPatch);
    },
    finalizeOwnerMatch(ownerKey) {
      return persistActive(ownerKey, true, false);
    }
  };
}

// lobby/src/server/roomSettings.ts
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");
var maxFileSize = 1024 * 1024;
var reservedFields = /* @__PURE__ */ new Set(["mode", "version", "number", "gameStarted", "observeReady", "roomSettingsFromCloud", "a60e024487f63a67c634d782aaaf1127"]);
var listFields = ["characterPack", "cardPack", "banned", "bannedcards", "zhinang_tricks", "forbidai"];
function isRecord2(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function isSettingName(name) {
  return /^[\p{L}\p{N}_-]{1,128}$/u.test(name) && !name.startsWith("_noname_") && name !== "prototype" && !Object.prototype.hasOwnProperty.call(Object.prototype, name);
}
function isSettingText(value) {
  return typeof value === "string" && value.length <= 128 && !value.startsWith("_noname_") && !/[<>]/.test(value);
}
function isStringList(value) {
  return Array.isArray(value) && value.every(isSettingText);
}
function isRoomSettings(value) {
  if (!isRecord2(value) || !Object.keys(value).length) return false;
  return Object.entries(value).every(([mode, config]) => {
    if (!isSettingName(mode) || !isRecord2(config) || !listFields.every((key) => isStringList(config[key]))) {
      return false;
    }
    return Object.entries(config).every(([key, setting]) => {
      if (!isSettingName(key) || reservedFields.has(key)) return false;
      if (key === "character_online" && mode === "doudizhu") {
        if (setting === null) return true;
        if (!isRecord2(setting)) return false;
        const groups = Object.entries(setting);
        return groups.every(([group, characters]) => isSettingName(group) && isStringList(characters)) && groups.filter(([, characters]) => Array.isArray(characters) && characters.length >= 3).length >= 3;
      }
      return typeof setting === "boolean" || Number.isFinite(setting) || isSettingText(setting) || isStringList(setting);
    });
  });
}
function openRoomSettings() {
  const file = (0, import_node_path2.resolve)(process.env.NONAME_ROOM_SETTINGS_FILE || "room-settings.json");
  let settings;
  let revision = 0;
  try {
    const saved = (0, import_node_fs2.readFileSync)(file);
    if (saved.byteLength > maxFileSize) throw new Error("Room settings file is too large: " + file);
    const parsed = JSON.parse(saved.toString("utf8"));
    if (isRecord2(parsed) && typeof parsed.revision === "number" && Number.isSafeInteger(parsed.revision) && parsed.revision > 0 && isRoomSettings(parsed.settings)) {
      settings = parsed.settings;
      revision = parsed.revision;
    } else if (isRoomSettings(parsed)) {
      settings = parsed;
      revision = Math.max(1, Math.floor((0, import_node_fs2.statSync)(file).mtimeMs));
    } else {
      throw new Error("Invalid room settings file: " + file);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return {
    get isConfigured() {
      return settings !== void 0;
    },
    get(mode) {
      return typeof mode === "string" && settings && Object.hasOwn(settings, mode) ? settings[mode] : void 0;
    },
    snapshot() {
      return settings ? { revision, settings } : null;
    },
    save(value) {
      if (!isRoomSettings(value)) {
        return { status: "invalid" };
      }
      const nextRevision = Math.max(Date.now(), revision + 1);
      const nextSnapshot = { revision: nextRevision, settings: value };
      const data = JSON.stringify(nextSnapshot);
      if (!data || Buffer.byteLength(data) > maxFileSize) {
        return { status: "invalid" };
      }
      try {
        (0, import_node_fs2.writeFileSync)(file + ".tmp", data, { mode: 384 });
        (0, import_node_fs2.renameSync)(file + ".tmp", file);
        settings = value;
        revision = nextRevision;
        return { status: "ok", snapshot: nextSnapshot };
      } catch (error) {
        console.error("Unable to save room settings:", error);
        return { status: "storage" };
      }
    }
  };
}

// lobby/src/server/createServer.ts
function createServer(options = {}) {
  const port2 = options.port ?? 8082;
  const roomSettings = openRoomSettings();
  const replays = openReplays({
    dir: options.replayDir,
    limit: options.replayLimit
  });
  const clients = /* @__PURE__ */ new Map();
  const rooms = /* @__PURE__ */ new Map();
  const events = [];
  const bannedKeys = /* @__PURE__ */ new Set();
  const bannedIps = /* @__PURE__ */ new Set();
  const bannedKeyWords = [];
  let wss;
  const clearClientTimers = (client) => {
    clearTimeout(client.keyCheck);
    clearTimeout(client.joinTimeout);
    clearInterval(client.heartbeat);
  };
  const util = {
    nickname(str) {
      return typeof str === "string" ? str.slice(0, 12) : "\u65E0\u540D\u73A9\u5BB6";
    },
    isBanned(str) {
      return bannedKeyWords.some((k) => str.includes(k));
    },
    sendl(client, ...args) {
      try {
        client.send(JSON.stringify(args));
      } catch {
        client.close();
      }
    },
    newId() {
      return Math.floor(1e9 + Math.random() * 9e9).toString();
    },
    buildRoomList() {
      const roomList = [];
      const clientCount = /* @__PURE__ */ new Map();
      rooms.forEach((room, key) => clientCount.set(key, 0));
      clients.forEach((c) => {
        if (c.room && !c.servermode && !c.joinTimeout && rooms.get(c.room.key) === c.room) {
          const key = c.room.key;
          clientCount.set(key, (clientCount.get(key) || 0) + 1);
        }
      });
      rooms.forEach((room, key) => {
        const count = clientCount.get(key) || 0;
        if (room.servermode) {
          roomList.push("server");
        } else if (room.owner && room.config) {
          if (count === 0) {
            util.sendl(room.owner, "reloadroom");
          }
          roomList.push([room.owner.nickname, room.owner.avatar, room.config, count, room.key]);
        }
      });
      return roomList;
    },
    buildClientList() {
      const out = [];
      clients.forEach((c) => {
        out.push([c.nickname, c.avatar, !c.room, c.status, c.wsid, c.onlineKey]);
      });
      return out;
    },
    updateRooms() {
      const roomList = util.buildRoomList();
      const clientList = util.buildClientList();
      clients.forEach((c) => {
        if (!c.room) util.sendl(c, "updaterooms", roomList, clientList);
      });
    },
    updateClients() {
      const list = util.buildClientList();
      clients.forEach((c) => {
        if (!c.room) util.sendl(c, "updateclients", list);
      });
    },
    checkEvents() {
      const now = Date.now();
      for (let i = 0; i < events.length; i++) {
        if (events[i].utc <= now) {
          events.splice(i--, 1);
        }
      }
      return events;
    },
    updateEvents() {
      util.checkEvents();
      clients.forEach((c) => {
        if (!c.room) util.sendl(c, "updateevents", events);
      });
    },
    updateReplays() {
      const list = replays.list();
      clients.forEach((c) => {
        if (!c.room) util.sendl(c, "updatereplays", list);
      });
    }
  };
  const handlers = {
    create(client, key, nickname, avatar, _config, mode, cloudSettingsVersion) {
      if (typeof key !== "string" || client.onlineKey !== key) return;
      const settings = roomSettings.get(mode);
      const useServerSettings = cloudSettingsVersion === 1;
      if (roomSettings.isConfigured) {
        if (cloudSettingsVersion !== 1 && cloudSettingsVersion !== 2) {
          return util.sendl(client, "enterroomfailed", "cloud-client-outdated");
        }
        if (useServerSettings && !settings) {
          return util.sendl(client, "enterroomfailed", "cloud-mode-missing");
        }
      }
      if (replays.finalizeOwnerMatch(client.wsid)) {
        util.updateReplays();
      }
      client.nickname = util.nickname(nickname);
      client.avatar = avatar;
      const room = { key, owner: client, seatKeys: /* @__PURE__ */ new Map() };
      rooms.set(key, room);
      client.room = room;
      delete client.status;
      if (useServerSettings && settings) {
        util.sendl(client, "createroom", key, settings, mode, true);
      } else {
        util.sendl(client, "createroom", key);
      }
      util.updateRooms();
    },
    saveRoomSettings(client, settings, legacySettings) {
      if (typeof client.onlineKey !== "string" || client.room) {
        return util.sendl(client, "roomsettingssaved", "forbidden");
      }
      const config = typeof settings === "string" ? legacySettings : settings;
      const result = roomSettings.save(config);
      if (result.status !== "ok") {
        return util.sendl(client, "roomsettingssaved", result.status);
      }
      util.sendl(client, "roomsettingssaved", "ok", result.snapshot.revision);
      clients.forEach((c) => {
        if (!c.room && c !== client) {
          util.sendl(c, "roomsettings", result.snapshot);
        }
      });
    },
    enter(client, key, nickname, avatar) {
      const room = rooms.get(key);
      if (!room?.owner || !room.config) return util.sendl(client, "enterroomfailed");
      const previousId = client.previousId;
      const returning = previousId && client.reconnectKey && room.seatKeys.get(previousId) === client.reconnectKey;
      if (room.config.gameStarted && !returning && (!room.config.observe || !room.config.observeReady)) {
        return util.sendl(client, "enterroomfailed");
      }
      if (!room.config.gameStarted && returning) {
        const old = clients.get(previousId);
        if (old?.room === room && old.owner === room.owner) {
          util.sendl(room.owner, "onclose", old.wsid);
          room.seatKeys.delete(old.wsid);
          delete old.owner;
          delete old.room;
          util.sendl(old, "selfclose");
          old.close();
        }
      }
      client.nickname = util.nickname(nickname);
      client.avatar = avatar;
      client.room = room;
      delete client.status;
      client.owner = room.owner;
      client.joinTimeout = setTimeout(() => client.terminate(), 3e4);
      util.sendl(room.owner, "onconnection", client.wsid);
      util.updateRooms();
    },
    changeAvatar(client, nickname, avatar) {
      client.nickname = util.nickname(nickname);
      client.avatar = avatar;
      util.updateClients();
    },
    key(client, id) {
      if (!id || typeof id !== "object") {
        util.sendl(client, "denied", "key");
        return client.close();
      }
      if (bannedKeys.has(id[0])) {
        bannedIps.add(client.clientIp);
        return client.close();
      }
      client.onlineKey = id[0];
      if (typeof id[2] === "string" && id[2].length === 32) client.reconnectKey = id[2];
      if (typeof id[3] === "string") client.previousId = id[3];
      clearTimeout(client.keyCheck);
    },
    events(client, cfg, id, type) {
      if (bannedKeys.has(id) || typeof id !== "string" || client.onlineKey !== id) {
        bannedIps.add(client.clientIp);
        client.close();
        return;
      }
      let changed = false;
      const now = Date.now();
      if (typeof cfg === "string") {
        for (let ev of events) {
          if (ev.id === cfg) {
            if (type === "join" && !ev.members.includes(id)) {
              ev.members.push(id);
              changed = true;
            }
            if (type === "leave") {
              const idx = ev.members.indexOf(id);
              if (idx !== -1) {
                ev.members.splice(idx, 1);
                if (ev.members.length === 0) {
                  const index = events.indexOf(ev);
                  events.splice(index, 1);
                }
                changed = true;
              }
            }
          }
        }
      } else if (cfg && typeof cfg === "object" && "utc" in cfg && "day" in cfg && "hour" in cfg && "content" in cfg) {
        if (events.length >= 20) util.sendl(client, "eventsdenied", "total");
        else if (cfg.utc <= now) util.sendl(client, "eventsdenied", "time");
        else if (util.isBanned(cfg.content)) util.sendl(client, "eventsdenied", "ban");
        else {
          const item = {
            ...cfg,
            nickname: util.nickname(cfg.nickname),
            avatar: cfg.avatar || "caocao",
            creator: id,
            id: util.newId(),
            members: [id]
          };
          events.unshift(item);
          changed = true;
        }
      }
      if (changed) util.updateEvents();
    },
    config(client, config) {
      const room = client.room;
      if (!room || room.owner !== client) return;
      if (room.servermode) {
        room.servermode = false;
      }
      room.config = config;
      util.updateRooms();
    },
    status(client, str) {
      if (typeof str === "string") client.status = str;
      else delete client.status;
      util.updateClients();
    },
    send(client, id, message) {
      const target = clients.get(id);
      if (target && target.owner === client) {
        try {
          if (target.joinTimeout && !target.expectedAck) {
            const type = JSON.parse(message)[0];
            if (type === "init") {
              target.expectedAck = "inited";
              if (target.reconnectKey) target.room?.seatKeys.set(target.wsid, target.reconnectKey);
            } else if (type === "reinit") {
              target.expectedAck = "reinited";
            }
          }
          target.send(message);
        } catch {
          target.close();
        }
      }
    },
    close(client, id) {
      const target = clients.get(id);
      if (target && target.owner === client) target.close();
    },
    renameClient(client, id, nickname) {
      if (typeof id !== "string" || typeof nickname !== "string") return;
      const target = clients.get(id);
      if (!target || target.owner !== client) return;
      const clean = util.nickname(nickname.trim());
      if (!clean || /[<>&]/.test(clean) || util.isBanned(clean)) return;
      target.nickname = clean;
      util.updateClients();
    },
    replayStart(client, matchId, meta, initialEvents) {
      const room = client.room;
      if (!room || room.owner !== client) return;
      if (replays.startMatch(client.wsid, matchId, meta, initialEvents, client.nickname)) {
        util.updateReplays();
      }
    },
    replayChunk(client, matchId, events2) {
      const room = client.room;
      if (!room || room.owner !== client) return;
      replays.appendEvents(client.wsid, matchId, events2);
    },
    replayFinish(client, matchId, finalEvents, win, metaPatch) {
      const room = client.room;
      if (!room || room.owner !== client) return;
      if (replays.finishMatch(client.wsid, matchId, finalEvents, win, metaPatch)) {
        util.updateReplays();
      }
    },
    getReplays(client) {
      util.sendl(client, "replayslist", replays.list());
    },
    getReplay(client, replayId) {
      util.sendl(client, "replaydata", replayId, replays.get(replayId));
    }
  };
  const handleConnection = (ws, req) => {
    const client = ws;
    const ip = req.socket.remoteAddress ?? "";
    if (bannedIps.has(ip)) {
      util.sendl(client, "denied", "banned");
      return setTimeout(() => ws.close(), 500);
    }
    client.wsid = util.newId();
    client.clientIp = ip;
    clients.set(client.wsid, client);
    client.keyCheck = setTimeout(() => {
      util.sendl(client, "denied", "key");
      setTimeout(() => client.close(), 500);
    }, 2e3);
    util.sendl(client, "roomlist", util.buildRoomList(), util.checkEvents(), util.buildClientList(), client.wsid, true, roomSettings.snapshot());
    client.heartbeat = setInterval(() => {
      if (client.beat) {
        client.close();
        clearInterval(client.heartbeat);
        return;
      }
      client.beat = true;
      try {
        client.send("heartbeat");
      } catch {
        client.close();
      }
    }, 6e4);
    client.on("message", (msg) => {
      const raw = msg.toString();
      if (raw === "heartbeat") {
        client.beat = false;
        return;
      }
      if (client.owner) {
        if (client.joinTimeout && client.room) {
          let message;
          try {
            message = JSON.parse(raw);
          } catch {
            return;
          }
          if (!Array.isArray(message)) return;
          if (message[0] === "init" && client.room.config.gameStarted) {
            const id = message[2]?.id;
            if (id != null && typeof id !== "string") return client.terminate();
            const seatKey = client.room.seatKeys.get(id);
            if (seatKey && seatKey !== client.reconnectKey) return client.terminate();
          }
          if (message[0] === "inited" || message[0] === "reinited") {
            if (message[0] !== client.expectedAck) return;
            clearTimeout(client.joinTimeout);
            delete client.joinTimeout;
            delete client.expectedAck;
            util.updateRooms();
          }
        }
        util.sendl(client.owner, "onmessage", client.wsid, raw);
        return;
      }
      let arr;
      try {
        arr = JSON.parse(raw);
        if (!Array.isArray(arr)) throw new Error();
      } catch {
        util.sendl(client, "denied", "banned");
        return;
      }
      if (arr.shift() !== "server") return;
      const type = arr.shift();
      if (typeof type !== "string" || !Object.hasOwn(handlers, type)) return;
      handlers[type](client, ...arr);
    });
    client.on("close", () => {
      clearClientTimers(client);
      const finalizedReplay = replays.finalizeOwnerMatch(client.wsid);
      rooms.forEach((room, key) => {
        if (room.owner === client) {
          clients.forEach((c) => {
            if (c.room === room && c !== client) {
              util.sendl(c, "selfclose");
            }
          });
          rooms.delete(key);
        }
      });
      if (client.owner) {
        if (client.room && !client.room.config?.gameStarted) client.room.seatKeys.delete(client.wsid);
        util.sendl(client.owner, "onclose", client.wsid);
      }
      clients.delete(client.wsid);
      if (finalizedReplay) util.updateReplays();
      if (client.room) util.updateRooms();
      else util.updateClients();
    });
  };
  return {
    start() {
      if (wss) return Promise.resolve();
      return new Promise((resolve3, reject) => {
        const server2 = new import_ws.WebSocketServer({
          port: port2,
          perMessageDeflate: {
            threshold: 1024
          }
        });
        const handleError = (error) => {
          server2.off("listening", handleListening);
          server2.off("connection", handleConnection);
          wss = void 0;
          reject(error);
        };
        const handleListening = () => {
          server2.off("error", handleError);
          resolve3();
        };
        server2.once("error", handleError);
        server2.once("listening", handleListening);
        server2.on("connection", handleConnection);
        wss = server2;
      });
    },
    stop() {
      if (!wss) return Promise.resolve();
      const server2 = wss;
      wss = void 0;
      const curClients = [...clients];
      for (const [wsid, client] of curClients) {
        replays.finalizeOwnerMatch(wsid);
        clearClientTimers(client);
        client.close();
      }
      return new Promise((resolve3, reject) => {
        server2.close((error) => {
          if (error) reject(error);
          else resolve3();
        });
      });
    }
  };
}

// lobby/src/cli.ts
function readPort() {
  const portArgIndex = process.argv.findIndex((arg) => arg === "--port" || arg === "-p");
  const rawPort = portArgIndex === -1 ? process.env.PORT : process.argv[portArgIndex + 1];
  const port2 = Number(rawPort ?? 8082);
  if (!Number.isInteger(port2) || port2 < 0 || port2 > 65535) {
    throw new Error(`Invalid port: ${rawPort}`);
  }
  return port2;
}
var port = readPort();
var server = createServer({ port });
var stop = async () => {
  await server.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
async function main() {
  await server.start();
  console.log(`Server listening on port ${port}`);
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
