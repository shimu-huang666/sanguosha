import type { IncomingMessage } from "node:http";
import { WebSocket, WebSocketServer } from "ws";

import type { ServerInstance, ServerOptions } from "../types";
import { openReplays } from "./replays";
import { openRoomSettings } from "./roomSettings";

interface Client extends WebSocket {
	wsid: string;
	nickname: string;
	avatar: string;
	clientIp: string;
	onlineKey?: string;
	reconnectKey?: string;
	previousId?: string;
	joinTimeout?: NodeJS.Timeout;
	expectedAck?: "inited" | "reinited";
	status?: string;
	owner?: Client;
	room?: Room;
	servermode?: boolean;
	beat?: boolean;
	keyCheck?: NodeJS.Timeout;
	heartbeat?: NodeJS.Timeout;
}

interface Room {
	key: string;
	seatKeys: Map<string, string>;
	owner?: Client;
	config?: any;
	servermode?: boolean;
}

interface EventItem {
	id: string;
	creator: string;
	nickname: string;
	avatar: string;
	utc: number;
	day: number;
	hour: number;
	content: string;
	members: string[];
}

export function createServer(options: ServerOptions = {}): ServerInstance {
	const port = options.port ?? 8082;
	const roomSettings = openRoomSettings();
	const replays = openReplays({
		dir: options.replayDir,
		limit: options.replayLimit,
	});

	const clients = new Map<string, Client>();
	const rooms = new Map<string, Room>();
	const events: EventItem[] = [];

	const bannedKeys = new Set<string>();
	const bannedIps = new Set<string>();
	const bannedKeyWords: string[] = [];

	let wss: WebSocketServer | undefined;

	const clearClientTimers = (client: Client) => {
		clearTimeout(client.keyCheck);
		clearTimeout(client.joinTimeout);
		clearInterval(client.heartbeat);
	};

	const util = {
		nickname(str: any): string {
			return typeof str === "string" ? str.slice(0, 12) : "无名玩家";
		},

		isBanned(str: string): boolean {
			return bannedKeyWords.some(k => str.includes(k));
		},

		sendl(client: Client, ...args: any[]) {
			try {
				client.send(JSON.stringify(args));
			} catch {
				client.close();
			}
		},

		newId(): string {
			return Math.floor(1e9 + Math.random() * 9e9).toString();
		},

		buildRoomList(): any[] {
			const roomList: any[] = [];
			const clientCount = new Map<string, number>();

			// init counter
			rooms.forEach((room, key) => clientCount.set(key, 0));

			// count clients per room
			clients.forEach(c => {
				if (c.room && !c.servermode && !c.joinTimeout && rooms.get(c.room.key) === c.room) {
					const key = c.room.key;
					clientCount.set(key, (clientCount.get(key) || 0) + 1);
				}
			});

			// build output list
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

		buildClientList(): any[] {
			const out: any[] = [];
			clients.forEach(c => {
				out.push([c.nickname, c.avatar, !c.room, c.status, c.wsid, c.onlineKey]);
			});
			return out;
		},

		updateRooms() {
			const roomList = util.buildRoomList();
			const clientList = util.buildClientList();
			clients.forEach(c => {
				if (!c.room) util.sendl(c, "updaterooms", roomList, clientList);
			});
		},

		updateClients() {
			const list = util.buildClientList();
			clients.forEach(c => {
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
			clients.forEach(c => {
				if (!c.room) util.sendl(c, "updateevents", events);
			});
		},

		updateReplays() {
			const list = replays.list();
			clients.forEach(c => {
				if (!c.room) util.sendl(c, "updatereplays", list);
			});
		},
	};

	const handlers: Record<string, (client: Client, ...args: any[]) => void> = {
		create(client: Client, key: string, nickname: string, avatar: string, _config: unknown, mode: string, cloudSettingsVersion?: number) {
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

			const room: Room = { key, owner: client, seatKeys: new Map() };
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

		saveRoomSettings(client: Client, settings: unknown, legacySettings?: unknown) {
			if (typeof client.onlineKey !== "string" || client.room) {
				return util.sendl(client, "roomsettingssaved", "forbidden");
			}
			// Older clients send a credential before the settings.
			const config = typeof settings === "string" ? legacySettings : settings;
			const result = roomSettings.save(config);
			if (result.status !== "ok") {
				return util.sendl(client, "roomsettingssaved", result.status);
			}
			util.sendl(client, "roomsettingssaved", "ok", result.snapshot.revision);
			clients.forEach(c => {
				if (!c.room && c !== client) {
					util.sendl(c, "roomsettings", result.snapshot);
				}
			});
		},

		enter(client: Client, key: string, nickname: string, avatar: string) {
			const room = rooms.get(key);
			if (!room?.owner || !room.config) return util.sendl(client, "enterroomfailed");
			const previousId = client.previousId;
			const returning = previousId && client.reconnectKey && room.seatKeys.get(previousId) === client.reconnectKey;
			if (room.config.gameStarted && !returning && (!room.config.observe || !room.config.observeReady)) {
				return util.sendl(client, "enterroomfailed");
			}

			// 换网时旧连接可能仍未断开。先通知房主释放旧座位，再转发新连接。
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
			// 心跳正常也可能卡在入房握手。断开后客户端会按原有流程重新连接大厅。
			client.joinTimeout = setTimeout(() => client.terminate(), 30000);
			util.sendl(room.owner, "onconnection", client.wsid);
			util.updateRooms();
		},

		changeAvatar(client: Client, nickname: string, avatar: string) {
			client.nickname = util.nickname(nickname);
			client.avatar = avatar;
			util.updateClients();
		},

		key(client: Client, id: any) {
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

		events(client: Client, cfg: any, id: string, type: string) {
			if (bannedKeys.has(id) || typeof id !== "string" || client.onlineKey !== id) {
				bannedIps.add(client.clientIp);
				client.close();
				return;
			}

			let changed = false;
			const now = Date.now();

			if (typeof cfg === "string") {
				// join / leave existing event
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
					const item: EventItem = {
						...cfg,
						nickname: util.nickname(cfg.nickname),
						avatar: cfg.avatar || "caocao",
						creator: id,
						id: util.newId(),
						members: [id],
					};
					events.unshift(item);
					changed = true;
				}
			}

			if (changed) util.updateEvents();
		},

		config(client: Client, config: any) {
			const room = client.room;
			if (!room || room.owner !== client) return;

			if (room.servermode) {
				room.servermode = false;
			}
			room.config = config;
			util.updateRooms();
		},

		status(client: Client, str: any) {
			if (typeof str === "string") client.status = str;
			else delete client.status;
			util.updateClients();
		},

		send(client: Client, id: string, message: string) {
			const target = clients.get(id);
			if (target && target.owner === client) {
				try {
					// 只有房主发出入座或恢复消息后，才接受对应的客户端确认。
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

		close(client: Client, id: string) {
			const target = clients.get(id);
			if (target && target.owner === client) target.close();
		},

		renameClient(client: Client, id: string, nickname: string) {
			if (typeof id !== "string" || typeof nickname !== "string") return;
			const target = clients.get(id);
			if (!target || target.owner !== client) return;
			const clean = util.nickname(nickname.trim());
			if (!clean || /[<>&]/.test(clean) || util.isBanned(clean)) return;
			target.nickname = clean;
			util.updateClients();
		},

		replayStart(client: Client, matchId: string, meta: unknown, initialEvents: unknown) {
			const room = client.room;
			if (!room || room.owner !== client) return;
			if (replays.startMatch(client.wsid, matchId, meta, initialEvents, client.nickname)) {
				util.updateReplays();
			}
		},

		replayChunk(client: Client, matchId: string, events: unknown) {
			const room = client.room;
			if (!room || room.owner !== client) return;
			replays.appendEvents(client.wsid, matchId, events);
		},

		replayFinish(client: Client, matchId: string, finalEvents: unknown, win: unknown, metaPatch?: unknown) {
			const room = client.room;
			if (!room || room.owner !== client) return;
			if (replays.finishMatch(client.wsid, matchId, finalEvents, win, metaPatch)) {
				util.updateReplays();
			}
		},

		getReplays(client: Client) {
			util.sendl(client, "replayslist", replays.list());
		},

		getReplay(client: Client, replayId: unknown) {
			util.sendl(client, "replaydata", replayId, replays.get(replayId));
		},
	};

	const handleConnection = (ws: WebSocket, req: IncomingMessage) => {
		const client = ws as Client;
		const ip = req.socket.remoteAddress ?? "";

		// ban check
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
		}, 2000);

		util.sendl(client, "roomlist", util.buildRoomList(), util.checkEvents(), util.buildClientList(), client.wsid, true, roomSettings.snapshot());

		// heartbeat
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
		}, 60000);

		// message handler
		client.on("message", msg => {
			const raw = msg.toString();
			if (raw === "heartbeat") {
				client.beat = false;
				return;
			}

			// forward from slave to owner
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

			let arr: any[];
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

		// disconnect handler
		client.on("close", () => {
			clearClientTimers(client);
			const finalizedReplay = replays.finalizeOwnerMatch(client.wsid);

			// remove rooms owned by this client
			rooms.forEach((room, key) => {
				if (room.owner === client) {
					// notify all clients in this room
					clients.forEach(c => {
						if (c.room === room && c !== client) {
							util.sendl(c, "selfclose");
						}
					});
					rooms.delete(key);
				}
			});

			// notify owner if client was slave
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

			return new Promise<void>((resolve, reject) => {
				const server = new WebSocketServer({
					port,
					perMessageDeflate: {
						threshold: 1024,
					},
				});

				const handleError = (error: Error) => {
					server.off("listening", handleListening);
					server.off("connection", handleConnection);
					wss = undefined;
					reject(error);
				};
				const handleListening = () => {
					server.off("error", handleError);
					resolve();
				};

				server.once("error", handleError);
				server.once("listening", handleListening);
				server.on("connection", handleConnection);
				wss = server;
			});
		},

		stop() {
			if (!wss) return Promise.resolve();

			const server = wss;
			wss = undefined;

			const curClients = [...clients];
			for (const [wsid, client] of curClients) {
				replays.finalizeOwnerMatch(wsid);
				clearClientTimers(client);
				client.close();
			}

			return new Promise<void>((resolve, reject) => {
				server.close(error => {
					if (error) reject(error);
					else resolve();
				});
			});
		},
	};
}
