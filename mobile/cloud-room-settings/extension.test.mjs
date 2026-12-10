// 用法：node mobile/cloud-room-settings/extension.test.mjs
// 用模拟的原生无名杀旧版客户端环境验证“云端建房”扩展 3.0.0 全部功能。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(fileURLToPath(new URL("./extension.js", import.meta.url)), "utf8")
	.replace(/^import .*$/m, "")
	.replace(/^export const type = "extension";$/m, "")
	.replace("export default", "return");

function createFakeElement(tag = "div", classText = "", text = "") {
	const classes = new Set(
		String(classText || "")
			.split(".")
			.map(item => item.trim())
			.filter(Boolean)
	);
	const el = {
		tagName: tag.toUpperCase(),
		style: {},
		children: [],
		parentNode: null,
		innerHTML: text,
		textContent: text,
		value: "",
		classList: {
			add: (...names) => names.forEach(n => classes.add(n)),
			remove: (...names) => names.forEach(n => classes.delete(n)),
			contains: name => classes.has(name),
			toggle: (name, force) => {
				if (force === undefined) {
					if (classes.has(name)) {
						classes.delete(name);
						return false;
					}
					classes.add(name);
					return true;
				}
				if (force) classes.add(name);
				else classes.delete(name);
				return Boolean(force);
			},
		},
		appendChild(child) {
			child.parentNode = this;
			this.children.push(child);
			return child;
		},
		remove() {
			this.removed = true;
			if (this.parentNode) {
				const idx = this.parentNode.children.indexOf(this);
				if (idx !== -1) this.parentNode.children.splice(idx, 1);
				this.parentNode = null;
			}
		},
		delete() {
			this.remove();
		},
		listen(fn) {
			this._listener = fn;
		},
		click() {
			const fn = this._onclick || this._listener;
			if (fn) fn.call(this, { stopPropagation() {} });
		},
	};
	return el;
}

function createFakeDb() {
	const records = new Map();
	return {
		records,
		transaction() {
			const tx = {
				oncomplete: null,
				onabort: null,
				onerror: null,
				objectStore() {
					return {
						put(record) {
							records.set(record.time, structuredClone(record));
							queueMicrotask(() => tx.oncomplete?.());
						},
						add(record) {
							records.set(record.time, structuredClone(record));
							queueMicrotask(() => tx.oncomplete?.());
						},
						delete(key) {
							records.delete(key);
						},
						count() {
							const req = { result: records.size, onsuccess: null };
							queueMicrotask(() => req.onsuccess?.());
							return req;
						},
						openCursor() {
							const entries = [...records.entries()].sort((a, b) => a[0] - b[0]);
							let index = 0;
							const req = { result: null, onsuccess: null };
							const step = () => {
								if (index < entries.length) {
									const [key, value] = entries[index++];
									req.result = { key, primaryKey: key, value, continue: () => queueMicrotask(step) };
								} else {
									req.result = null;
								}
								req.onsuccess?.();
							};
							queueMicrotask(step);
							return req;
						},
						openKeyCursor() {
							const keys = [...records.keys()].sort((a, b) => a - b);
							let index = 0;
							const req = { result: null, onsuccess: null };
							const step = () => {
								if (index < keys.length) {
									const key = keys[index++];
									req.result = { key, primaryKey: key, continue: () => queueMicrotask(step) };
								} else {
									req.result = null;
								}
								req.onsuccess?.();
							};
							queueMicrotask(step);
							return req;
						},
					};
				},
			};
			return tx;
		},
	};
}

function createNativeEnv() {
	const alerts = [];
	const toasts = [];
	const sheets = [];
	const sent = [];
	const wsPayloads = [];
	const broadcasts = [];
	const playedVideos = [];
	const fakeDb = createFakeDb();

	class FakePlayer {
		constructor(id) {
			this.playerid = id;
			this.node = { name: { textContent: "" } };
		}
		wait() {}
		unwait() {}
		showTimer() {}
	}

	const _status = {
		connectMode: false,
		over: false,
		video: false,
		videoInited: false,
		gameStarted: false,
		waitingForPlayer: false,
		event: { getParent: () => ({}) },
	};

	const ui = {
		window: createFakeElement("div", "window"),
		system2: createFakeElement("div", "system2"),
		timer: {
			last: null,
			set(current, ratio) {
				this.last = { current, ratio };
			},
		},
		refresh() {},
		click: {
			target() {
				return "orig-target";
			},
		},
		create: {
			toast: msg => toasts.push(msg),
			connecting() {},
			system(text, onclick) {
				const el = createFakeElement("div", "system", text);
				el._onclick = onclick;
				return el;
			},
			div(className, content, parent, onclick) {
				let cls = className;
				let text = "";
				let targetParent = parent;
				let handler = onclick;
				if (typeof className !== "string") {
					targetParent = className;
					cls = "";
				} else if (typeof content === "string") {
					text = content;
				} else if (typeof content === "function") {
					handler = content;
					targetParent = parent;
				} else if (content && typeof content === "object") {
					targetParent = content;
					if (typeof parent === "function") handler = parent;
				}
				const el = createFakeElement("div", cls, text);
				if (typeof handler === "function") el._onclick = handler;
				if (targetParent?.appendChild) targetParent.appendChild(el);
				return el;
			},
			node(tag, parent) {
				const el = createFakeElement(tag);
				if (parent?.appendChild) parent.appendChild(el);
				return el;
			},
			dialog() {
				const dlg = createFakeElement("div", "dialog");
				dlg.content = createFakeElement("div", "content");
				dlg.contentContainer = dlg.content;
				dlg.addText = text => {
					const row = createFakeElement("div", "text", text);
					dlg.content.appendChild(row);
					return row;
				};
				return dlg;
			},
			connectPlayers() {
				ui.connectStartBar = createFakeElement("div", "", "");
			},
			videoNode() {},
		},
	};

	const lib = {
		config: {
			mode: "identity",
			video: "10",
			mode_config: {},
			forbidai: ["boss_a"],
			forbidai_user: [],
			connect_characters: [],
			connect_cards: [],
			banBlacklist: [],
		},
		connectCharacterPack: ["standard", "sp"],
		connectCardPack: ["standard", "extra"],
		character: {
			boss_a: { isBoss: true },
			zhangjiao: {},
			menghuo: { sex: "male", group: "shu", hp: 4, skills: ["huoshou", "zaiqixx", "twqiushou"] },
		},
		characterPack: {
			shenhua: {
				menghuo: ["male", "shu", 4, ["huoshou", "zaiqixx", "twqiushou"], []],
			},
		},
		skilllist: ["huoshou", "zaiqixx"],
		mode: { identity: { connect: { connect_player_number: {}, update() {} } } },
		configOL: { choose_timeout: "30", mode: "identity", gameStarted: false },
		video: [],
		videos: [],
		db: fakeDb,
		getUTC: () => 1700000000000,
		init: {
			sheet: css => {
				sheets.push(css);
				return css;
			},
		},
		element: { Player: FakePlayer },
		node: { torespond: {}, torespondtimeout: {}, observing: [], banned: [] },
		playerOL: {},
		message: {
			server: {
				reinited() {},
			},
			client: {
				roomlist() {
					ui.createRoomButton = createFakeElement("div", "createroom");
				},
				updateevents() {},
				enterroomfailed() {},
				reinit() {},
			},
		},
	};

	const game = {
		ws: {
			readyState: 1,
			send: payload => wsPayloads.push(JSON.parse(payload)),
		},
		online: false,
		observe: false,
		players: [],
		dead: [],
		me: { name: "caocao", nickname: "主公" },
		getVideoName: () => ["曹操", "身份"],
		send: (...args) => sent.push(args),
		broadcastAll(msg, ...args) {
			broadcasts.push([msg, ...args]);
			if (msg === "discussionTime") game.applyDiscussionTime(...args);
		},
		broadcast() {},
		saveConfig(key, value, mode) {
			(mode ? (lib.config.mode_config[mode] ??= {}) : lib.config)[key] = value;
		},
		addVideo(type, player, info) {
			lib.video.push([type, player, info]);
		},
		over(result) {
			_status.over = true;
			game.addVideo("over", null, String(result));
		},
		clearConnect() {
			ui.createRoomButton?.remove();
			delete ui.createRoomButton;
		},
		clearArena() {},
		showHistory() {},
		countDown() {},
		stopCountChoose() {
			if (_status.countDown) {
				clearInterval(_status.countDown);
				delete _status.countDown;
			}
		},
		playVideo(time, mode) {
			playedVideos.push({ time, mode });
		},
		updateWaiting() {
			game._waitingUpdated = (game._waitingUpdated || 0) + 1;
		},
		alert: msg => alerts.push(msg),
	};

	const get = {
		copy: value => structuredClone(value),
		mode: () => lib.config.mode,
		translation: key => ({ caocao: "曹操", identity: "身份" }[key] || key),
		verticalStr: str => str,
		is: { banWords: str => str.includes("违禁") },
		id: () => "ban_1",
	};

	globalThis.alert = message => alerts.push(message);
	globalThis.confirm = () => false;
	globalThis.indexedDB = {};
	globalThis.nodb = false;
	globalThis.isNonameServer = false;

	const extension = new Function("game", "get", "lib", "ui", "_status", source)(game, get, lib, ui, _status);
	return { extension, game, get, lib, ui, _status, alerts, toasts, sheets, sent, wsPayloads, broadcasts, playedVideos, fakeDb };
}

// === 主场景测试：模拟原生旧版 App ===
const env = createNativeEnv();
const { extension, game, lib, ui, _status, alerts, toasts, sheets, sent, wsPayloads, playedVideos, fakeDb } = env;

assert.equal(extension.package.version, "3.0.0");
extension.precontent();
extension.content();

// 1. 云端联机设置自动同步与建房协议 v2
const settings = {
	identity: {
		player_number: "6",
		characterPack: ["standard"],
		cardPack: ["standard"],
		banned: ["x"],
		bannedcards: [],
		zhinang_tricks: [],
		forbidai: ["boss_a", "zhangjiao"],
	},
};
lib.message.client.roomlist([], [], [], "1", true, { revision: 10, settings });
assert.equal(game.ws.canSaveRoomSettings, true);
assert.equal(lib.config.mode_config.identity.connect_player_number, "6");
assert.deepEqual(lib.config.connect_characters, ["sp"]);
assert.deepEqual(lib.config.connect_cards, ["extra"]);
assert.deepEqual(lib.config.forbidai_user, ["zhangjiao"]);
assert.equal(alerts.length, 1);

// 本机修改后同版本重连不被覆盖，新版本推送时才覆盖
game.saveConfig("connect_player_number", "5", "identity");
lib.message.client.roomlist([], [], [], "1", true, { revision: 10, settings });
assert.equal(lib.config.mode_config.identity.connect_player_number, "5");
lib.message.client.roomsettings({ revision: 11, settings });
assert.equal(lib.config.mode_config.identity.connect_player_number, "6");

// 建房使用协议版本 2
game.send("server", "create", "key", "nick", "avatar", null, "identity");
assert.deepEqual(sent.at(-1), ["server", "create", "key", "nick", "avatar", null, "identity", 2]);

// 2. 武将技能修正：孟获 zaiqixx -> zaiqi（兼容对象与数组两种定义）
assert.deepEqual(lib.character.menghuo.skills, ["huoshou", "zaiqi", "twqiushou"]);
assert.deepEqual(lib.characterPack.shenhua.menghuo[3], ["huoshou", "zaiqi", "twqiushou"]);
assert.ok(lib.skilllist.includes("zaiqi"));

// 3. 大厅“对局记录”按钮、列表接收与服务器录像点击播放
assert.ok(ui.connectReplays, "进入大厅应自动创建对局记录按钮");
assert.equal(ui.connectReplays.style.transform, "translateX(-325px)");
assert.ok(sent.some(args => args[0] === "server" && args[1] === "getReplays"));
const serverList = [
	{ id: "r1", name: ["曹操", "身份"], mode: "identity", host: "房主A", time: 1700000001000, players: ["房主A", "玩家B"] },
];
lib.message.client.replayslist(serverList);
assert.deepEqual(ui.connectReplays.info, serverList);

// 打开对局记录弹窗并点击录像，再模拟服务端返回 replaydata
ui.connectReplays.click();
const replayDialog = ui.window.children.find(el => el.classList.contains("onlineevent"));
assert.ok(replayDialog, "点击对局记录按钮应弹出记录列表");
const replayRow = replayDialog.content.children.find(el => el.info?.id === "r1");
assert.ok(replayRow, "列表中应渲染服务器录像条目");
replayRow.click();
assert.equal(_status.loadingServerReplayId, "r1");
assert.deepEqual(sent.at(-1), ["server", "getReplay", "r1"]);

lib.message.client.replaydata("r1", {
	time: 1700000001000,
	mode: "identity",
	name: ["曹操", "身份"],
	video: [["init", null, null]],
});
await new Promise(resolve => setTimeout(resolve, 20));
assert.deepEqual(playedVideos, [{ time: 1700000001000, mode: "identity" }]);
assert.ok(fakeDb.records.has(1700000001000));

// 清理大厅时应同步移除对局记录按钮；从对局异步返回大厅时 updateevents 应能补建按钮
game.clearConnect();
assert.equal(ui.connectReplays, undefined);
ui.createRoomButton = createFakeElement("div", "createroom");
lib.message.client.updateevents([]);
assert.ok(ui.connectReplays, "异步进入大厅后 updateevents 应自动补建对局记录按钮");
game.clearConnect();
assert.equal(ui.connectReplays, undefined);

// 4. 联机房主自动增量同步录像 + 局内保存未完局录像
_status.connectMode = true;
_status.videoInited = true;
_status.over = false;
game.players = [game.me, { name: "liubei", nickname: "反贼" }];
game.addVideo("init", null, "start");
assert.ok(ui.saveVideoButton, "对局初始化时应创建保存录像按钮");
assert.equal(wsPayloads[0][1], "replayStart");
const matchId = wsPayloads[0][2];

// 局内点击保存未完局录像，且局中禁止回放本局录像
ui.saveVideoButton.click();
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(game.activeOnlineReplayTimes.size, 1);
const savedTime = [...game.activeOnlineReplayTimes][0];
const playedBefore = playedVideos.length;
game.playVideo(savedTime, "identity");
assert.equal(playedVideos.length, playedBefore, "本局未结束时应禁止回看本局录像");
assert.ok(toasts.includes("本局结束或退出房间后可播放或导出"));

// 阶段切换应触发增量 replayChunk
game.addVideo("phaseChange", null, "p1");
assert.equal(wsPayloads.at(-1)[1], "replayChunk");
assert.equal(wsPayloads.at(-1)[2], matchId);

// 5. 房主讨论延时开关（含计时器重置、断线重连推送）
_status.gameStarted = true;
lib.configOL.gameStarted = true;
game.showHistory();
assert.ok(ui.discussionTime, "房主开局后应看到讨论延时按钮");
assert.equal(ui.discussionTime.textContent, "讨论延时");
assert.equal(game.getChooseTimeout(), 30);

const fakeRemote = new lib.element.Player("p2");
fakeRemote.ws = { closed: false, ws: { close() {} } };
lib.playerOL.p2 = fakeRemote;
lib.node.torespondtimeout.p2 = setTimeout(() => {}, 10000);
game.countDown(30, () => {});
ui.discussionTime.click();
assert.equal(lib.configOL.discussionTime, true);
assert.equal(game.getChooseTimeout(), 999);
assert.equal(ui.discussionTime.textContent, "恢复计时");
assert.equal(ui.timer.last.current, 999);

const reconnectSent = [];
lib.message.server.reinited.call({ send: (...args) => reconnectSent.push(args) });
assert.deepEqual(reconnectSent.at(-1), ["discussionTime", true]);

// 清理定时器，避免测试进程挂起
clearTimeout(lib.node.torespondtimeout.p2);
game.stopCountChoose();

// 对局结束时应发送一次 replayFinish 并清理按钮与锁
game.over(true);
assert.equal(wsPayloads.filter(p => p[1] === "replayFinish").length, 1);
assert.equal(wsPayloads.at(-1)[4], true);
assert.equal(ui.saveVideoButton, undefined);
assert.equal(ui.discussionTime, undefined);
assert.equal(game.activeOnlineReplayTimes.size, 0);

// 6. 房主在等待房间修改玩家昵称（等价于玩家自己修改：落盘 + 刷新菜单 + 通知大厅）
_status.waitingForPlayer = true;
game.onlineroom = true;
const sentToClient = [];
const waitingPlayer = {
	classList: { contains: name => name === "connect" },
	playerid: "p2",
	nickname: "旧昵称",
	avatar: "liubei",
	node: { name: { textContent: "旧昵称" } },
	ws: {
		id: "p2",
		ws: { wsid: "ws-p2" },
		closed: false,
		nickname: "旧昵称",
		send(...args) {
			sentToClient.push(args);
		},
	},
	initOL(name) {
		this.nickname = name;
		this.node.name.textContent = name;
	},
};
ui.click.target.call(waitingPlayer);
const popup = ui.window.children.find(el => el.classList.contains("popup-container"));
assert.ok(popup, "点击等待玩家应弹出改昵称/踢出弹窗");
const promptBox = popup.children[0].children[0].children[0];
const inputNode = promptBox.children[1].children[0];
const controlsNode = promptBox.children[2];
inputNode.value = "新昵称";
controlsNode.children[0].click(); // 点“改昵称”
assert.equal(waitingPlayer.ws.nickname, "新昵称");
assert.equal(waitingPlayer.nickname, "新昵称");
assert.equal(game._waitingUpdated, 1);
assert.deepEqual(sent.at(-1), ["server", "renameClient", "ws-p2", "新昵称"]);

// 模拟远端客户端收到 exec 函数后独立反序列化执行（确认无闭包依赖）
assert.equal(sentToClient.length, 1);
const [remoteFn, remoteArg] = sentToClient[0];
assert.equal(typeof remoteFn, "function");
assert.equal(remoteArg, "新昵称");
const remoteSavedConfigs = [];
const activeNicknameInput = { textContent: "旧昵称" };
const cachedNicknameInput = { textContent: "旧昵称" };
const otherInput = { textContent: "保持不变" };
const makeConfigSwitcher = (label, inputEl) => ({
	firstChild: { textContent: label },
	querySelector: selector => (selector === "[contenteditable]" ? inputEl : null),
});
const remoteDocument = {
	querySelectorAll: selector =>
		selector === ".config.switcher"
			? [makeConfigSwitcher("联机昵称", activeNicknameInput), makeConfigSwitcher("联机大厅", otherInput)]
			: [],
};
const remoteUi = {
	menuContainer: {
		querySelectorAll: selector =>
			selector === ".left.pane .menubutton"
				? [
						{
							mode: "connect",
							link: {
								querySelectorAll: inner =>
									inner === ".config.switcher" ? [makeConfigSwitcher("联机昵称", cachedNicknameInput)] : [],
							},
						},
					]
				: [],
	},
};
const remoteGame = {
	saveConfig(...args) {
		remoteSavedConfigs.push(args);
	},
};
const runRemoteFn = new Function("game", "document", "ui", `return (${remoteFn.toString()});`)(
	remoteGame,
	remoteDocument,
	remoteUi
);
runRemoteFn(remoteArg);
assert.deepEqual(remoteSavedConfigs, [
	["connect_nickname", "新昵称"],
	["connect_nickname", "新昵称", "connect"],
]);
assert.equal(activeNicknameInput.textContent, "新昵称");
assert.equal(cachedNicknameInput.textContent, "新昵称");
assert.equal(otherInput.textContent, "保持不变");

// 7. 等待界面“时慕独家”水印与左下角版本角标
ui.create.connectPlayers("wss://example/ws");
assert.ok(ui.connectStartBar.classList.contains("connect-room-bar"));
assert.ok(sheets.some(css => css.includes("时慕独家")));
assert.ok(sheets.some(css => css.includes(".connectevents.left3")));
assert.equal(lib.appVersion, "v3.0.1");
assert.ok(sheets.some(css => css.includes(".app-version-badge") && css.includes("#splash:not(.removing)::after") && css.includes(".connect-room-bar::after")));
lib.message.client.roomlist([], [], [], "1", true, { revision: 11, settings });
assert.ok(ui.connectVersionBadge, "进入联机大厅后应显示左下角版本角标");
assert.equal(ui.connectVersionBadge.innerHTML, "v3.0.1");
game.clearConnect();
assert.equal(ui.connectVersionBadge, undefined, "离开联机大厅后应清理大厅版本角标");
ui.createRoomButton = createFakeElement("div", "createroom");
lib.message.client.updateevents([]);
assert.ok(ui.connectVersionBadge, "异步进入联机大厅后 updateevents 应补建版本角标");
game.clearConnect();
assert.equal(ui.connectVersionBadge, undefined);

// 8. 新版客户端已内置全部功能时，扩展应保持无副作用
const modernEnv = createNativeEnv();
modernEnv.lib.appVersion = "v3.0.1";
modernEnv.game.getRoomConfig = () => ({});
modernEnv.game.canSaveVideo = () => true;
modernEnv.game.saveVideo = async () => null;
modernEnv.game.startOnlineReplaySync = () => {};
modernEnv.game.toggleDiscussionTime = () => {};
modernEnv.ui.click.connectReplays = () => {};
modernEnv.ui.click.target = function () {
	return "改昵称";
};
modernEnv.ui.create.connectPlayers = function () {
	return "connect-room-bar";
};
const origRoomlistRef = modernEnv.lib.message.client.roomlist;
modernEnv.extension.precontent();
assert.equal(modernEnv.lib.message.client.roomlist, origRoomlistRef);
assert.equal(modernEnv.sheets.length, 0);

console.log("extension 3.0.0 tests passed");
