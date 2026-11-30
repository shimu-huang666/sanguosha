// 用法：node mobile/cloud-room-settings/extension.test.mjs
// 用模拟的旧版客户端环境验证“云端建房”扩展 2.0。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(fileURLToPath(new URL("./extension.js", import.meta.url)), "utf8")
	.replace(/^import .*$/m, "")
	.replace(/^export const type = "extension";$/m, "")
	.replace("export default", "return");

const alerts = [];
const sent = [];
const saved = {};
const lib = {
	config: { mode_config: {}, forbidai: ["boss_a"], forbidai_user: [], connect_characters: [], connect_cards: [] },
	connectCharacterPack: ["standard", "sp"],
	connectCardPack: ["standard", "extra"],
	character: { boss_a: { isBoss: true }, zhangjiao: {} },
	mode: { identity: { connect: { connect_player_number: {}, update() {} } } },
	message: { client: { roomlist() {}, enterroomfailed() {} } },
	configOL: {},
};
const game = {
	ws: {},
	send: (...args) => sent.push(args),
	saveConfig(key, value, mode) {
		saved[mode ? `${mode}:${key}` : key] = value;
		(mode ? (lib.config.mode_config[mode] ??= {}) : lib.config)[key] = value;
	},
};
const get = { copy: value => structuredClone(value) };
globalThis.alert = message => alerts.push(message);

const extension = new Function("game", "get", "lib", "ui", "_status", source)(game, get, lib, {}, {});
extension.precontent();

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

// 1. 进入大厅时按版本号写入本机配置
lib.message.client.roomlist([], [], [], "1", true, { revision: 10, settings });
assert.equal(game.ws.canSaveRoomSettings, true);
assert.equal(lib.config.mode_config.identity.connect_player_number, "6");
assert.deepEqual(lib.config.connect_characters, ["sp"]);
assert.deepEqual(lib.config.connect_cards, ["extra"]);
assert.deepEqual(lib.config.forbidai_user, ["zhangjiao"]);
assert.equal(alerts.length, 1);

// 2. 本机改成 5 人后，同版本重连不会被覆盖
game.saveConfig("connect_player_number", "5", "identity");
lib.message.client.roomlist([], [], [], "1", true, { revision: 10, settings });
assert.equal(lib.config.mode_config.identity.connect_player_number, "5");
assert.equal(alerts.length, 1);

// 3. 云端保存新版本时实时推送并更新
lib.message.client.roomsettings({ revision: 11, settings });
assert.equal(lib.config.mode_config.identity.connect_player_number, "6");

// 4. 建房使用协议版本 2，由本机配置决定房间规则
game.send("server", "create", "key", "nick", "avatar", null, "identity");
assert.deepEqual(sent.at(-1), ["server", "create", "key", "nick", "avatar", null, "identity", 2]);

console.log("extension tests passed");
