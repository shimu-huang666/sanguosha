import { game, get, lib, ui, _status } from "noname";

export const type = "extension";

/** 各模式共用的房间选项，旧客户端的 connect 配置里不一定带有。 */
const commonRoomKeys = ["connect_choose_timeout", "connect_observe", "connect_observe_handcard", "connect_mount_combine"];

/**
 * 把大厅下发的云端配置写入本机配置。
 * 只在云端版本号（revision）变化时写入，避免重连时覆盖玩家刚在本机改的设置。
 */
function applyCloudSettings(snapshot) {
	if (!snapshot || typeof snapshot.revision !== "number" || !snapshot.settings || typeof snapshot.settings !== "object") {
		return false;
	}
	if (lib.config.cloud_room_settings_rev === snapshot.revision) return false;

	let shared = null;
	for (const [mode, cfg] of Object.entries(snapshot.settings)) {
		if (!cfg || typeof cfg !== "object" || !lib.mode[mode]?.connect) continue;
		shared ??= cfg;

		const keys = new Set([...Object.keys(lib.mode[mode].connect), ...commonRoomKeys]);
		for (const key of keys) {
			if (key === "update" || !key.startsWith("connect_")) continue;
			const short = key.slice(8);
			if (Object.hasOwn(cfg, short)) game.saveConfig(key, get.copy(cfg[short]), mode);
		}
		if (Array.isArray(cfg.banned)) game.saveConfig(`connect_${mode}_banned`, cfg.banned.slice());
		if (Array.isArray(cfg.bannedcards)) game.saveConfig(`connect_${mode}_bannedcards`, cfg.bannedcards.slice());
		if (mode === "doudizhu" && Object.hasOwn(cfg, "character_online")) {
			game.saveConfig("character_online", cfg.character_online === null ? undefined : get.copy(cfg.character_online), "doudizhu");
		}
	}

	if (shared) {
		if (Array.isArray(shared.characterPack)) {
			game.saveConfig("connect_characters", lib.connectCharacterPack.filter(pack => !shared.characterPack.includes(pack)));
		}
		if (Array.isArray(shared.cardPack)) {
			game.saveConfig("connect_cards", lib.connectCardPack.filter(pack => !shared.cardPack.includes(pack)));
		}
		if (Array.isArray(shared.zhinang_tricks)) game.saveConfig("connect_zhinang_tricks", shared.zhinang_tricks.slice());
		if (Array.isArray(shared.forbidai)) {
			// BOSS 类武将由游戏自带规则禁用，不记入玩家自定义列表。
			const userList = shared.forbidai.filter(name => !lib.character[name]?.isBoss && !lib.character[name]?.isHiddenBoss);
			game.saveConfig("forbidai_user", userList);
			if (Array.isArray(lib.config.forbidai)) {
				lib.config.forbidai.length = 0;
				lib.config.forbidai.push(...shared.forbidai);
			}
		}
	}

	game.saveConfig("cloud_room_settings_rev", snapshot.revision);
	// 旧版菜单在连接前就已创建，界面要重启后才会显示新值；建房时读取的是已写入的本机配置。
	alert("已同步云端联机设置。建房将使用本机当前设置，重启 App 后菜单显示也会更新。");
	return true;
}

export default {
	name: "云端建房",
	editable: false,
	connect: true,
	package: {
		nopack: true,
		intro: "让旧版客户端进入联机大厅时自动加载云端保存的设置，建房时使用本机当前设置。",
		version: "2.0.0",
	},

	precontent() {
		// 新版客户端已内置同样的逻辑。
		if (typeof game.getRoomConfig === "function") return;

		const messages = lib.message.client;

		const roomlist = messages.roomlist;
		messages.roomlist = function (list, events, clients, wsid, canSaveRoomSettings, cloudRoomSettings) {
			if (game.ws) game.ws.canSaveRoomSettings = canSaveRoomSettings === true;
			const result = roomlist.apply(this, arguments);
			applyCloudSettings(cloudRoomSettings);
			return result;
		};

		// 有人在大厅点击“保存联机设置到云端”时实时推送。
		messages.roomsettings = applyCloudSettings;
		messages.roomsettingssaved = function () {};

		// 建房协议版本 2：大厅不再用云端配置覆盖，房间按本机当前配置创建。
		const send = game.send;
		game.send = function (channel, action, key, nickname, avatar, config, mode) {
			if (channel !== "server" || action !== "create" || !game.ws?.canSaveRoomSettings) {
				return send.apply(this, arguments);
			}
			const roomMode = mode || lib.configOL?.mode || lib.config.connect_mode;
			return send.call(this, channel, action, key, nickname, avatar, config ?? null, roomMode, 2);
		};

		const enterroomfailed = messages.enterroomfailed;
		messages.enterroomfailed = function (reason) {
			if (reason === "cloud-client-outdated") {
				alert("请更新游戏后再创建房间");
				_status.enteringroom = false;
				ui.create.connecting(true);
				return;
			}
			return enterroomfailed.apply(this, arguments);
		};
	},
};
