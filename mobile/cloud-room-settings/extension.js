import { game, get, lib, ui, _status } from "noname";

export const type = "extension";

/** 各模式共用的房间选项，旧客户端的 connect 配置里不一定带有。 */
const commonRoomKeys = ["connect_choose_timeout", "connect_observe", "connect_observe_handcard", "connect_mount_combine"];

const replayButtonCss = `
.connectevents.left3 {
	transform: translateX(-325px);
}
`;

const waitingWatermarkCss = `
#window > .connect-room-bar {
	z-index: 1;
	pointer-events: none;
}
#window > .connect-room-bar > .shadowed {
	pointer-events: auto;
}
#window > .connect-room-bar::before {
	content: "时慕独家";
	position: fixed;
	top: 50%;
	left: 50%;
	z-index: 1;
	transform: translate(-50%, -50%) rotate(-12deg);
	color: white;
	opacity: 0.3;
	text-shadow: 0 1px 2px rgba(0, 0, 0, 0.65);
	font-size: clamp(28px, 8vmin, 72px);
	font-weight: bold;
	white-space: nowrap;
	pointer-events: none;
}
@media (max-height: 480px) {
	#window > .connect-room-bar::before {
		top: auto;
		left: auto;
		right: 4%;
		bottom: 4%;
		transform: rotate(-12deg);
	}
}
`;

const APP_VERSION = "v3.0.1";

const versionBadgeCss = `
.app-version-badge,
:root[data-app-version] #splash:not(.removing)::after,
:root[data-app-version] #window > .connect-room-bar::after {
	position: fixed;
	top: auto;
	right: auto;
	left: 16px;
	bottom: 14px;
	z-index: 5;
	padding: 2px 8px;
	border-radius: 4px;
	background: rgba(0, 0, 0, 0.35);
	color: rgba(255, 255, 255, 0.85);
	text-shadow: 0 1px 2px rgba(0, 0, 0, 0.7);
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
	font-size: 12px;
	line-height: 1.4;
	letter-spacing: 0.4px;
	white-space: nowrap;
	pointer-events: none;
	user-select: none;
}
:root[data-app-version] #splash:not(.removing)::after,
:root[data-app-version] #window > .connect-room-bar::after {
	content: var(--app-version);
}
@media (max-height: 480px) {
	.app-version-badge,
	:root[data-app-version] #splash:not(.removing)::after,
	:root[data-app-version] #window > .connect-room-bar::after {
		left: 12px;
		bottom: 10px;
		font-size: 11px;
	}
}
`;

function notify(message) {
	if (typeof ui?.create?.toast === "function") {
		ui.create.toast(message);
	} else if (typeof alert === "function") {
		alert(message);
	}
}

function injectSheet(css) {
	if (typeof lib?.init?.sheet === "function") {
		return lib.init.sheet(css);
	}
	if (typeof document !== "undefined" && document.head) {
		const style = document.createElement("style");
		style.textContent = css;
		document.head.appendChild(style);
		return style;
	}
	return null;
}

function getNowTimestamp() {
	if (typeof lib?.getUTC === "function") {
		return lib.getUTC(new Date());
	}
	return Date.now();
}

function normalizeCharacterVideoNames(name1, name2) {
	const mode = typeof get?.mode === "function" ? get.mode() : lib.config?.mode;
	const modeCharacters = lib.characterPack?.["mode_" + mode];
	if (modeCharacters) {
		if (mode == "guozhan") {
			if (name1 && modeCharacters[name1]) {
				name1 = name1.startsWith("gz_shibing") ? name1.slice(3, 11) : name1.slice(3);
			}
			if (name2 && modeCharacters[name2]) {
				name2 = name2.startsWith("gz_shibing") ? name2.slice(3, 11) : name2.slice(3);
			}
		} else {
			if (name1 && modeCharacters[name1]) {
				name1 = mode + "::" + name1;
			}
			if (name2 && modeCharacters[name2]) {
				name2 = mode + "::" + name2;
			}
		}
	}
	if (name1 && name1.startsWith("subplayer_")) {
		name1 = name1.slice(10, name1.lastIndexOf("_"));
	}
	if (name2 && name2.startsWith("subplayer_")) {
		name2 = name2.slice(10, name2.lastIndexOf("_"));
	}
	return { name1, name2 };
}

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

/** 1. 云端联机设置自动同步与协议 v2 建房。 */
function installCloudRoomSettings() {
	if (typeof game.getRoomConfig === "function") return;
	const messages = lib.message?.client;
	if (!messages) return;

	const origRoomlist = messages.roomlist;
	messages.roomlist = function (list, events, clients, wsid, canSaveRoomSettings, cloudRoomSettings) {
		if (game.ws) game.ws.canSaveRoomSettings = canSaveRoomSettings === true;
		const result = origRoomlist?.apply(this, arguments);
		applyCloudSettings(cloudRoomSettings);
		return result;
	};

	// 有人在大厅点击“保存联机设置到云端”时实时推送。
	messages.roomsettings = applyCloudSettings;
	messages.roomsettingssaved = function () {};

	// 建房协议版本 2：大厅不再用云端配置覆盖，房间按本机当前配置创建。
	const origSend = game.send;
	if (typeof origSend === "function") {
		game.send = function (channel, action, key, nickname, avatar, config, mode) {
			if (channel !== "server" || action !== "create" || !game.ws?.canSaveRoomSettings) {
				return origSend.apply(this, arguments);
			}
			const roomMode = mode || lib.configOL?.mode || lib.config.connect_mode;
			return origSend.call(this, channel, action, key, nickname, avatar, config ?? null, roomMode, 2);
		};
	}

	const origEnterRoomFailed = messages.enterroomfailed;
	messages.enterroomfailed = function (reason) {
		if (reason === "cloud-client-outdated") {
			alert("请更新游戏后再创建房间");
			_status.enteringroom = false;
			ui.create?.connecting?.(true);
			return;
		}
		return origEnterRoomFailed?.apply(this, arguments);
	};
}

/** 2. 武将技能修正：风火林山孟获“再起”改为亮出已损失体力值张牌（zaiqi）。 */
function replaceCharacterSkill(entry, fromSkill, toSkill) {
	if (!entry) return false;
	const skills = Array.isArray(entry) ? entry[3] : entry.skills;
	if (!Array.isArray(skills)) return false;
	const index = skills.indexOf(fromSkill);
	if (index === -1) return false;
	if (skills.includes(toSkill)) {
		skills.splice(index, 1);
	} else {
		skills[index] = toSkill;
	}
	return true;
}

function patchCharacterSkills() {
	let patched = false;
	patched = replaceCharacterSkill(lib.character?.menghuo, "zaiqixx", "zaiqi") || patched;
	patched = replaceCharacterSkill(lib.characterPack?.shenhua?.menghuo, "zaiqixx", "zaiqi") || patched;
	if (patched && Array.isArray(lib.skilllist) && !lib.skilllist.includes("zaiqi")) {
		lib.skilllist.push("zaiqi");
	}
}

/** 3 & 4. 联机对局录像服务端自动同步、大厅“对局记录”列表与局内保存未完局录像。 */
function installReplayFeatures() {
	const needMidGameSave = typeof game.canSaveVideo !== "function" || typeof game.saveVideo !== "function";
	const needServerReplay = typeof game.startOnlineReplaySync !== "function" || typeof ui?.click?.connectReplays !== "function";
	if (!needMidGameSave && !needServerReplay) return;

	const createSaveVideoButton = () => {
		if (!ui.saveVideoButton && ui.system2 && !globalThis.isNonameServer && !_status.over && game.canSaveVideo?.()) {
			let saving = false;
			ui.saveVideoButton = ui.create.system(
				"保存录像",
				async () => {
					if (saving) return;
					saving = true;
					try {
						const record = await game.saveVideo();
						notify(record ? "当前录像已保存" : "当前没有可保存的录像");
					} catch (error) {
						console.error(error);
						notify("录像保存失败");
					} finally {
						saving = false;
					}
				},
				true
			);
		}
	};

	if (needMidGameSave) {
		game.activeOnlineReplayTimes ??= new Set();

		if (typeof game.canSaveVideo !== "function") {
			game.canSaveVideo = function () {
				return Boolean(
					globalThis.indexedDB &&
					!globalThis.nodb &&
					lib.db &&
					game.getVideoName &&
					_status.videoInited &&
					!_status.video &&
					!game.online
				);
			};
		}

		if (typeof game.saveVideo !== "function") {
			game.saveVideo = async function (win) {
				const unfinished = win === undefined;
				const limit = parseInt(lib.config.video);
				if (!game.canSaveVideo() || (unfinished ? _status.over : !limit)) {
					return null;
				}
				const me = game.me || game.players?.[0];
				if (!me) return null;

				const { name1, name2 } = normalizeCharacterVideoNames(me.name1 || me.name, me.name2);
				const record = {
					name: game.getVideoName(),
					mode: lib.config.mode,
					video: structuredClone(lib.video),
					win: win === true,
					unfinished,
					name1,
					name2,
					time: getNowTimestamp(),
				};

				const transaction = lib.db.transaction(["video"], "readwrite");
				const store = transaction.objectStore("video");
				const expired = new Set();
				await new Promise((resolve, reject) => {
					transaction.oncomplete = resolve;
					transaction.onabort = () => reject(transaction.error ?? new Error("录像保存已中止"));
					transaction.onerror = () => reject(transaction.error);
					const count = store.count();
					count.onsuccess = () => {
						const checkLimit = limit > 0 && count.result >= limit;
						const request = checkLimit
							? store.openCursor()
							: store.openKeyCursor(globalThis.IDBKeyRange ? IDBKeyRange.lowerBound(record.time) : undefined);
						let unstarred = 0;
						const oldest = [];
						request.onsuccess = () => {
							const cursor = request.result;
							if (cursor) {
								if (cursor.key === record.time) {
									record.time++;
								} else if (!checkLimit) {
									store.add(record);
									return;
								}
								if ("value" in cursor && !cursor.value.starred) {
									unstarred++;
									if (oldest.length < 5) oldest.push(cursor.primaryKey);
								}
								cursor.continue();
								return;
							}
							for (const time of oldest.slice(0, Math.max(0, unstarred - limit + 1))) {
								store.delete(time);
								expired.add(time);
							}
							store.add(record);
						};
					};
				});

				if (unfinished && _status.connectMode && !_status.over) {
					game.activeOnlineReplayTimes.add(record.time);
				}
				if (Array.isArray(lib.videos)) {
					for (let i = lib.videos.length - 1; i >= 0; i--) {
						if (expired.has(lib.videos[i].time)) {
							lib.videos.splice(i, 1);
						}
					}
					lib.videos.unshift(record);
					ui.create?.videoNode?.(record, true);
				}
				return record;
			};
		}

		// 对局进行中禁止提前回看本局未完局录像，避免联机窥牌。
		const origPlayVideo = game.playVideo;
		if (typeof origPlayVideo === "function") {
			game.playVideo = function (time) {
				if (game.activeOnlineReplayTimes?.has(time)) {
					notify("本局结束或退出房间后可播放或导出");
					return;
				}
				return origPlayVideo.apply(this, arguments);
			};
		}
	}

	if (needServerReplay) {
		injectSheet(replayButtonCss);
		game._onlineReplaySync ??= null;

		if (typeof game.canSyncOnlineReplay !== "function") {
			game.canSyncOnlineReplay = function () {
				return Boolean(
					_status.connectMode &&
					!game.online &&
					!globalThis.isNonameServer &&
					!_status.video &&
					_status.videoInited &&
					game.ws &&
					game.ws.readyState === 1
				);
			};
		}

		if (typeof game.buildVideoMeta !== "function") {
			game.buildVideoMeta = function () {
				const me = game.me || game.players?.[0] || game.dead?.[0];
				const rawName1 = me ? me.name1 || me.name || "caocao" : "caocao";
				const rawName2 = me?.name2;
				const { name1, name2 } = normalizeCharacterVideoNames(rawName1, rawName2);
				let videoName = [get.translation(name1) || "联机对局", get.translation(lib.config.mode) || lib.config.mode];
				if (game.getVideoName) {
					try {
						const generated = game.getVideoName();
						if (Array.isArray(generated) && generated.length >= 2) {
							videoName = [String(generated[0] ?? videoName[0]), String(generated[1] ?? videoName[1])];
						}
					} catch (error) {
						console.error("getVideoName failed:", error);
					}
				}
				const allPlayers = [...(game.players || []), ...(game.dead || [])];
				const players = allPlayers
					.map(p => (p?.nickname || p?.node?.nameol?.innerText || get.translation(p?.name) || "").trim())
					.filter(Boolean);
				return {
					name: videoName,
					mode: lib.config.mode,
					name1,
					...(name2 ? { name2 } : {}),
					players,
					time: getNowTimestamp(),
				};
			};
		}

		if (typeof game.sendOnlineReplayMessage !== "function") {
			game.sendOnlineReplayMessage = function (type, ...args) {
				if (!game.ws || game.ws.readyState !== 1) return false;
				try {
					game.ws.send(JSON.stringify(["server", type, ...args]));
					return true;
				} catch (error) {
					console.error("Failed to send online replay message:", type, error);
					return false;
				}
			};
		}

		if (typeof game.startOnlineReplaySync !== "function") {
			game.startOnlineReplaySync = function () {
				if (!game.canSyncOnlineReplay()) return;
				if (game._onlineReplaySync?.timer) {
					clearInterval(game._onlineReplaySync.timer);
				}
				const matchId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
				const meta = game.buildVideoMeta();
				const initialEvents = lib.video.slice(0);
				if (!game.sendOnlineReplayMessage("replayStart", matchId, meta, initialEvents)) {
					return;
				}
				game._onlineReplaySync = {
					matchId,
					sentCount: initialEvents.length,
					finished: false,
					timer: setInterval(() => {
						game.flushOnlineReplay();
					}, 5000),
				};
			};
		}

		if (typeof game.flushOnlineReplay !== "function") {
			game.flushOnlineReplay = function () {
				const sync = game._onlineReplaySync;
				if (!sync || sync.finished || !game.ws || game.ws.readyState !== 1) return;
				if (lib.video.length <= sync.sentCount) return;
				const chunk = lib.video.slice(sync.sentCount);
				if (game.sendOnlineReplayMessage("replayChunk", sync.matchId, chunk)) {
					sync.sentCount += chunk.length;
				}
			};
		}

		if (typeof game.finishOnlineReplay !== "function") {
			game.finishOnlineReplay = function (win) {
				const sync = game._onlineReplaySync;
				if (!sync || sync.finished) return;
				sync.finished = true;
				if (sync.timer) {
					clearInterval(sync.timer);
					sync.timer = null;
				}
				const finalEvents = lib.video.slice(sync.sentCount);
				const meta = game.buildVideoMeta();
				if (game.sendOnlineReplayMessage("replayFinish", sync.matchId, finalEvents, win === true, meta)) {
					sync.sentCount += finalEvents.length;
				}
			};
		}

		if (typeof game.playServerReplay !== "function") {
			game.playServerReplay = async function (record) {
				if (!record || !Array.isArray(record.video) || !record.mode) {
					notify("录像数据无效，无法播放");
					return;
				}
				if (!globalThis.indexedDB || globalThis.nodb || !lib.db) {
					notify("当前环境不支持本地录像播放");
					return;
				}
				const normalized = {
					...record,
					time: Number.isSafeInteger(Number(record.time)) && Number(record.time) > 0 ? Number(record.time) : Date.now(),
				};
				await new Promise((resolve, reject) => {
					const transaction = lib.db.transaction(["video"], "readwrite");
					transaction.oncomplete = resolve;
					transaction.onabort = () => reject(transaction.error ?? new Error("录像缓存已中止"));
					transaction.onerror = () => reject(transaction.error);
					transaction.objectStore("video").put(normalized);
				});
				game.playVideo(normalized.time, normalized.mode);
			};
		}

		if (ui?.click && typeof ui.click.connectReplays !== "function") {
			ui.click.connectReplays = function () {
				const button = this;
				const layer = ui.create.div(".poplayer", ui.window);
				const uiintro = ui.create.dialog("hidden", "notouchscroll");
				this.classList.add("active");
				if (lib.config.touchscreen) {
					lib.setScroll?.(uiintro.contentContainer);
				}
				const closeDialog = () => {
					button.classList.remove("active");
					uiintro.delete();
					layer.delete();
					delete _status.connectReplaysCallback;
				};
				layer.listen(function () {
					if (this.clicked) {
						this.clicked = false;
						return;
					}
					closeDialog();
				});
				uiintro.listen(() => {
					_status.clicked = true;
				});
				uiintro.style.zIndex = "21";
				uiintro.classList.add("popped");
				uiintro.classList.add("static");
				uiintro.classList.add("onlineevent");
				uiintro.style.width = "300px";
				uiintro.style.height = "380px";
				uiintro.style.left = "auto";
				uiintro.style.right = "20px";
				uiintro.style.top = "auto";
				uiintro.style.bottom = "75px";

				const formatTime = timestamp => {
					const date = new Date(timestamp);
					const minutes = date.getMinutes();
					return (
						date.getFullYear() +
						"." +
						(date.getMonth() + 1) +
						"." +
						date.getDate() +
						" " +
						date.getHours() +
						":" +
						(minutes < 10 ? "0" : "") +
						minutes
					);
				};

				uiintro.refresh = () => {
					uiintro.content.innerHTML = "";
					const list = Array.isArray(button.info) ? button.info : [];
					uiintro.addText("对局记录（点击即可播放）");
					if (!list.length) {
						uiintro.addText("暂无服务器对局录像");
						return;
					}
					for (const item of list) {
						const node = ui.create.div(
							".menubutton.videotext.onlineevent.pointerdiv",
							function () {
								const replay = this.info;
								if (!replay || !replay.id) return;
								if (_status.loadingServerReplayId) {
									notify("正在加载录像，请稍候");
									return;
								}
								_status.loadingServerReplayId = replay.id;
								notify("正在加载录像...");
								game.send("server", "getReplay", replay.id);
							},
							uiintro.content
						);
						node.info = item;
						const titleText =
							(Array.isArray(item.name) && item.name[0] ? item.name[0] : "联机对局") +
							(item.unfinished ? " · 未完局" : "");
						const modeText =
							Array.isArray(item.name) && item.name[1]
								? item.name[1]
								: get.translation(item.mode) || item.mode;
						ui.create.div(".title", titleText, node);
						ui.create.div("", modeText, node);
						ui.create.div("", "房主：" + (item.host || "无名玩家") + " · " + formatTime(item.time), node);
						if (Array.isArray(item.players) && item.players.length) {
							ui.create.div("", "玩家：" + item.players.join("、"), node);
						}
					}
				};

				uiintro.refresh();
				ui.window.appendChild(uiintro);
				_status.connectReplaysCallback = () => {
					if (uiintro.parentNode == ui.window) {
						uiintro.refresh();
					}
				};
				game.send("server", "getReplays");
			};
		}

		const ensureConnectReplaysButton = () => {
			if (ui.connectReplays || !ui.createRoomButton || typeof ui.create?.div !== "function") return;
			ui.connectReplays = ui.create.div(
				".forceopaque.menubutton.large.connectevents.pointerdiv.left3",
				"对局记录",
				ui.window,
				ui.click.connectReplays
			);
			ui.connectReplays.style.transform = "translateX(-325px)";
			ui.connectReplays.info = [];
			game.send("server", "getReplays");
		};

		const messages = lib.message?.client;
		if (messages) {
			const origRoomlist = messages.roomlist;
			messages.roomlist = function () {
				const result = origRoomlist?.apply(this, arguments);
				ensureConnectReplaysButton();
				return result;
			};

			// 从对局返回大厅时 roomlist 的 proceed 可能异步执行，updateevents 总在其后调用。
			const origUpdateEvents = messages.updateevents;
			messages.updateevents = function () {
				const result = origUpdateEvents?.apply(this, arguments);
				ensureConnectReplaysButton();
				return result;
			};

			const applyReplaysList = list => {
				if (Array.isArray(list) && ui.connectReplays) {
					ui.connectReplays.info = list;
					_status.connectReplaysCallback?.();
				}
			};
			messages.replayslist ??= applyReplaysList;
			messages.updatereplays ??= applyReplaysList;
			messages.replaydata ??= function (replayId, record) {
				if (_status.loadingServerReplayId && _status.loadingServerReplayId !== replayId) return;
				delete _status.loadingServerReplayId;
				if (!record) {
					notify("录像不存在或已过期");
					return;
				}
				game.playServerReplay(record).catch(error => {
					console.error("playServerReplay failed:", error);
					notify("录像加载失败");
				});
			};
		}

		const origClearConnect = game.clearConnect;
		if (typeof origClearConnect === "function") {
			game.clearConnect = function () {
				const result = origClearConnect.apply(this, arguments);
				ui.connectReplays?.remove();
				delete ui.connectReplays;
				return result;
			};
		}
	}

	let pendingOverWin = false;

	const origAddVideo = game.addVideo;
	if (typeof origAddVideo === "function") {
		game.addVideo = function (type) {
			const result = origAddVideo.apply(this, arguments);
			if (type === "init") {
				if (needServerReplay) game.startOnlineReplaySync();
				if (needMidGameSave) createSaveVideoButton();
			} else if (type === "over") {
				if (needServerReplay) game.finishOnlineReplay(pendingOverWin);
			} else if (needServerReplay && game._onlineReplaySync && !game._onlineReplaySync.finished) {
				if (type === "phaseChange" || lib.video.length - game._onlineReplaySync.sentCount >= 40) {
					game.flushOnlineReplay();
				}
			}
			return result;
		};
	}

	const origOver = game.over;
	if (typeof origOver === "function") {
		game.over = function (result) {
			const alreadyOver = Boolean(_status.over);
			if (!alreadyOver) {
				pendingOverWin = result === true || result === "战斗胜利";
				if (needMidGameSave) {
					ui.saveVideoButton?.remove();
					ui.saveVideoButton = undefined;
					game.activeOnlineReplayTimes?.clear();
				}
			}
			const ret = origOver.apply(this, arguments);
			if (!alreadyOver && needServerReplay) {
				game.finishOnlineReplay(pendingOverWin);
			}
			return ret;
		};
	}
}

/** 5. 房主讨论延时开关（联机局内一键切 999 秒 / 恢复计时）。 */
function installDiscussionTimer() {
	if (typeof game.toggleDiscussionTime === "function") return;

	let countDownOnEnd;

	const removeDiscussionButton = () => {
		ui.discussionTime?.remove();
		delete ui.discussionTime;
	};

	const syncDiscussionButton = () => {
		if (
			_status.connectMode &&
			(_status.gameStarted || lib.configOL?.gameStarted) &&
			!_status.over &&
			!game.observe &&
			(game.online ? game.onlinezhu : !globalThis.isNonameServer)
		) {
			ui.discussionTime ??= ui.create.system("讨论延时", game.toggleDiscussionTime);
			ui.discussionTime.textContent = lib.configOL?.discussionTime ? "恢复计时" : "讨论延时";
		}
	};

	game.getChooseTimeout = function () {
		return lib.configOL?.discussionTime ? 999 : parseInt(lib.configOL?.choose_timeout);
	};

	game.toggleDiscussionTime = function () {
		if (
			!_status.connectMode ||
			!lib.configOL ||
			_status.over ||
			game.observe ||
			!(_status.gameStarted || lib.configOL.gameStarted)
		) {
			return;
		}
		if (game.online) {
			if (game.onlinezhu) {
				game.send("toggleDiscussionTime");
			}
			return;
		}
		game.broadcastAll("discussionTime", !lib.configOL.discussionTime);
		const time = game.getChooseTimeout() * 1e3;
		if (lib.node?.torespondtimeout) {
			for (const id of Object.keys(lib.node.torespondtimeout)) {
				lib.playerOL?.[id]?.resetOnlineChoiceTimeout?.(time);
			}
		}
	};

	game.applyDiscussionTime = function (enabled) {
		if (!lib.configOL || Boolean(lib.configOL.discussionTime) === enabled) return;
		lib.configOL.discussionTime = enabled;
		const time = game.getChooseTimeout();
		if (_status.countDown) {
			game.countDown(time, countDownOnEnd);
		}
		// 切换消息已发给所有客户端，计时条只需在本机刷新。
		for (const player of [...(game.players || []), ...(game.dead || [])]) {
			if (player?.node?.timer) {
				player.showTimer(time * 1e3, false);
			}
		}
		if (ui.discussionTime) {
			ui.discussionTime.textContent = enabled ? "恢复计时" : "讨论延时";
		}
	};

	if (typeof game.countDown === "function") {
		game.countDown = function (time, onEnd) {
			if (_status.connectMode && lib.configOL?.discussionTime) {
				time = game.getChooseTimeout();
			}
			time = parseInt(time);
			if (!time || time <= 0) return;
			clearInterval(_status.countDown);
			countDownOnEnd = onEnd;
			let current = time;
			ui.timer.set(current, 1);
			_status.countDown = setInterval(() => {
				if (--current) {
					ui.timer.set(current, current / time);
				} else {
					ui.timer.set(0, 0);
					clearInterval(_status.countDown);
					delete _status.countDown;
					countDownOnEnd = undefined;
					if (onEnd) onEnd();
				}
			}, 1e3);
		};
	}

	const origStopCountChoose = game.stopCountChoose;
	if (typeof origStopCountChoose === "function") {
		game.stopCountChoose = function () {
			countDownOnEnd = undefined;
			return origStopCountChoose.apply(this, arguments);
		};
	}

	const origShowHistory = game.showHistory;
	if (typeof origShowHistory === "function") {
		game.showHistory = function () {
			const result = origShowHistory.apply(this, arguments);
			syncDiscussionButton();
			return result;
		};
	}

	const origOver = game.over;
	if (typeof origOver === "function") {
		game.over = function () {
			if (!_status.over) removeDiscussionButton();
			return origOver.apply(this, arguments);
		};
	}

	const origClearArena = game.clearArena;
	if (typeof origClearArena === "function") {
		game.clearArena = function () {
			removeDiscussionButton();
			return origClearArena.apply(this, arguments);
		};
	}

	const playerProto = lib.element?.Player?.prototype || lib.element?.player;
	if (playerProto) {
		playerProto.resetOnlineChoiceTimeout = function (time) {
			const timeouts = lib.node?.torespondtimeout;
			if (!timeouts) return;
			clearTimeout(timeouts[this.playerid]);
			if (!this.ws || this.ws.closed) {
				delete timeouts[this.playerid];
				return;
			}
			timeouts[this.playerid] = setTimeout(() => {
				this.unwait("ai");
				this.ws.ws.close();
			}, time + 5e3);
		};

		if (typeof playerProto.wait === "function") {
			playerProto.wait = function (callback) {
				if (lib.node) {
					if (typeof callback === "function") {
						callback._noname_waiting = true;
						lib.node.torespond[this.playerid] = callback;
					} else {
						lib.node.torespond[this.playerid] = "_noname_waiting";
					}
					const time = game.getChooseTimeout() * 1e3;
					if (this.ws && !this.ws.closed) {
						if (_status.event._global_timer || _status.event.getParent?.().skillHidden) {
							for (let i = 0; i < game.players.length; i++) {
								game.players[i].showTimer(time);
							}
							this._hide_all_timer = true;
						} else if (!_status.event._global_waiting && _status.noclearcountdown !== "direct") {
							this.showTimer(time);
						}
					}
					this.resetOnlineChoiceTimeout(time);
				}
			};
		}

		if (typeof playerProto.showTimer === "function") {
			playerProto.showTimer = function (time, broadcast = true) {
				if (lib.configOL && (!time || lib.configOL.discussionTime)) {
					time = game.getChooseTimeout() * 1e3;
				}
				if (broadcast && _status.connectMode && !game.online) {
					game.broadcast(
						function (player, time2) {
							player.showTimer(time2);
						},
						this,
						time
					);
				}
				if (this == game.me) return;
				if (this.node.timer) this.node.timer.remove();
				const timer = ui.create.div(".timerbar", this);
				this.node.timer = timer;
				ui.create.div(this.node.timer);
				const bar = ui.create.div(this.node.timer);
				ui.refresh(bar);
				bar.style.transitionDuration = time / 1e3 + "s";
				bar.style.transform = "scale(0,1)";
			};
		}
	}

	const serverMessages = lib.message?.server;
	if (serverMessages) {
		const origReinited = serverMessages.reinited;
		serverMessages.reinited = function () {
			const result = origReinited?.apply(this, arguments);
			this.send?.("discussionTime", Boolean(lib.configOL?.discussionTime));
			return result;
		};
		serverMessages.toggleDiscussionTime ??= function () {
			if (this.id === game.onlinezhu && !lib.node?.observing?.includes(this)) {
				game.toggleDiscussionTime();
			}
		};
	}

	const clientMessages = lib.message?.client;
	if (clientMessages) {
		clientMessages.discussionTime ??= function (enabled) {
			game.applyDiscussionTime(enabled);
		};
		const origReinit = clientMessages.reinit;
		if (typeof origReinit === "function") {
			clientMessages.reinit = function (config, state, state2, ip, observe, onreconnect, cardtag, postReconnect, isRoomOwner) {
				const result = origReinit.apply(this, arguments);
				if (isRoomOwner === true) {
					game.onlinezhu = true;
					syncDiscussionButton();
				}
				return result;
			};
		}
	}
}

/** 6. 房主在联机等待房间修改玩家昵称。 */
function installHostRenamePlayer() {
	const origTarget = ui?.click?.target;
	if (typeof origTarget !== "function" || origTarget.toString().includes("改昵称")) return;

	ui.click.target = function () {
		if (
			!_status.dragged &&
			!_status.clicked &&
			!ui.intro &&
			this?.classList?.contains("connect") &&
			!game.online &&
			this.playerid &&
			this.ws
		) {
			const client = this.ws;
			const isInRoom = () => _status.waitingForPlayer && this.ws === client && !client.closed;
			const popup = ui.create.div(".popup-container", ui.window, () => popup.remove());
			const container = ui.create.div(".prompt-container", popup);
			const dialog = ui.create.div(".menubg", ui.create.div(container), event => event.stopPropagation());
			ui.create.div("", "联机昵称", dialog);
			const input = ui.create.node("input", ui.create.div(dialog));
			input.value = this.node?.name?.textContent || this.nickname || "";
			input.maxLength = 12;
			const controls = ui.create.div(dialog);

			ui.create.div(".menubutton.large", "改昵称", controls, () => {
				if (!isInRoom()) {
					popup.remove();
					return;
				}
				const nickname = get.verticalStr(input.value).trim().slice(0, 12);
				if (!nickname || /[<>&]/.test(nickname) || get.is.banWords(nickname)) {
					(game.alert || alert)("昵称不能为空，也不能包含尖括号、&amp; 或屏蔽词");
					return;
				}
				client.nickname = nickname;
				this.initOL(nickname, this.avatar);
				client.send(function (name) {
					if (typeof name !== "string" || !name || typeof game === "undefined" || typeof game.saveConfig !== "function") {
						return;
					}
					game.saveConfig("connect_nickname", name);
					game.saveConfig("connect_nickname", name, "connect");
					const syncNicknameInput = root => {
						if (!root || typeof root.querySelectorAll !== "function") {
							return;
						}
						const configs = root.querySelectorAll(".config.switcher");
						for (let i = 0; i < configs.length; i++) {
							const node = configs[i];
							const label = node.firstChild && node.firstChild.textContent ? node.firstChild.textContent.trim() : "";
							if (label === "联机昵称") {
								const input = node.querySelector("[contenteditable]");
								if (input) {
									input.textContent = name;
								}
							}
						}
					};
					if (typeof document !== "undefined") {
						syncNicknameInput(document);
					}
					if (typeof ui !== "undefined" && ui.menuContainer && typeof ui.menuContainer.querySelectorAll === "function") {
						const modeNodes = ui.menuContainer.querySelectorAll(".left.pane .menubutton");
						for (let i = 0; i < modeNodes.length; i++) {
							if (modeNodes[i].mode === "connect" && modeNodes[i].link) {
								syncNicknameInput(modeNodes[i].link);
							}
						}
					}
				}, nickname);
				if (game.onlineroom) {
					const targetId = client.ws?.wsid || client.id;
					if (targetId) {
						game.send("server", "renameClient", targetId, nickname);
					}
				}
				game.updateWaiting();
				popup.remove();
			});

			ui.create.div(".menubutton.large", "踢出", controls, () => {
				popup.remove();
				if (isInRoom() && confirm("是否踢出" + this.nickname + "？")) {
					const onlineKey = client.onlineKey;
					if (onlineKey && confirm("是否永久踢出(加入黑名单)？")) {
						const banBlacklist = lib.config.banBlacklist === undefined ? [] : lib.config.banBlacklist;
						banBlacklist.push(onlineKey);
						game.saveConfig("banBlacklist", banBlacklist);
					}
					const id = get.id();
					client.send(function (id2) {
						if (game.ws) {
							game.ws.close();
							game.saveConfig("reconnect_info");
							game.saveConfig("banned_info", id2);
						}
					}, id);
					lib.node.banned.push(id);
				}
			});

			ui.create.div(".menubutton.large", "取消", controls, () => popup.remove());
			return;
		}
		return origTarget.apply(this, arguments);
	};
}

/** 7. 联机房间等待界面“时慕独家”水印。 */
function installWaitingWatermark() {
	const origConnectPlayers = ui?.create?.connectPlayers;
	if (typeof origConnectPlayers !== "function" || origConnectPlayers.toString().includes("connect-room-bar")) return;

	injectSheet(waitingWatermarkCss);
	ui.create.connectPlayers = function () {
		const result = origConnectPlayers.apply(this, arguments);
		ui.connectStartBar?.classList?.add("connect-room-bar");
		return result;
	};
}

/** 8. 主页、联机大厅与房间等待界面左下角版本角标。 */
function installVersionBadge() {
	if (lib.appVersion) return;

	lib.appVersion = APP_VERSION;
	if (typeof document !== "undefined" && document.documentElement) {
		document.documentElement.dataset.appVersion = APP_VERSION;
		document.documentElement.style.setProperty("--app-version", JSON.stringify(APP_VERSION));
	}
	injectSheet(versionBadgeCss);

	const origClearConnect = game.clearConnect;
	if (typeof origClearConnect === "function") {
		game.clearConnect = function () {
			if (ui.connectVersionBadge) {
				ui.connectVersionBadge.remove();
				delete ui.connectVersionBadge;
			}
			return origClearConnect.apply(this, arguments);
		};
	}

	const ensureConnectVersionBadge = () => {
		if (ui.connectVersionBadge || !(ui.createRoomButton || ui.roombase) || !ui.window || typeof ui.create?.div !== "function") return;
		ui.connectVersionBadge = ui.create.div(".app-version-badge", lib.appVersion, ui.window);
	};

	const clientMessages = lib.message?.client;
	const origRoomlist = clientMessages?.roomlist;
	if (typeof origRoomlist === "function") {
		clientMessages.roomlist = function () {
			const result = origRoomlist.apply(this, arguments);
			ensureConnectVersionBadge();
			return result;
		};
	}
	const origUpdateevents = clientMessages?.updateevents;
	if (typeof origUpdateevents === "function") {
		clientMessages.updateevents = function () {
			const result = origUpdateevents.apply(this, arguments);
			ensureConnectVersionBadge();
			return result;
		};
	}
}

export default {
	name: "云端建房",
	editable: false,
	connect: true,
	package: {
		nopack: true,
		intro: "为原生无名杀 App 同步服务端联机与规则功能：云端房间设置、联机对局录像同步与大厅回放、孟获再起修正、局内保存未完局、房主讨论延时、房主改昵称与等待界面水印。",
		version: "3.0.0",
	},

	precontent() {
		installCloudRoomSettings();
		installReplayFeatures();
		installDiscussionTimer();
		installHostRenamePlayer();
		installWaitingWatermark();
		installVersionBadge();
	},

	content() {
		// 武将包在 precontent 之后、content 之前加载，因此在 content 中修正武将技能。
		patchCharacterSkills();
	},
};
