// 用法：node tests/online-chat.test.mjs
// 验证 PC 联机房间聊天窗口的点击开关、防误关、输入法组合键、草稿保存与全局快捷键拦截逻辑。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rootUrl = new URL("../", import.meta.url);

function readRepoFile(relPath) {
	return readFileSync(fileURLToPath(new URL(relPath, rootUrl)), "utf8");
}

function extractMethodBody(source, signature) {
	const start = source.indexOf(signature);
	assert.notEqual(start, -1, `未找到方法定义: ${signature}`);
	const braceStart = source.indexOf("{", start);
	let depth = 0;
	for (let i = braceStart; i < source.length; i++) {
		const ch = source[i];
		if (ch === "{") depth++;
		else if (ch === "}") {
			depth--;
			if (depth === 0) {
				return source.slice(braceStart + 1, i);
			}
		}
	}
	throw new Error(`方法体花括号未闭合: ${signature}`);
}

class FakeHTMLElement {
	constructor(tag = "div", classText = "", html = "") {
		this.tagName = tag.toUpperCase();
		this.style = {};
		this.childNodes = [];
		this.parentNode = null;
		this.innerHTML = html;
		this.value = "";
		this.scrollTop = 0;
		this.scrollHeight = 120;
		this.offsetHeight = 120;
		this.isContentEditable = false;
		this._listeners = new Map();
		this._classes = new Set(
			String(classText || "")
				.split(".")
				.map(s => s.trim())
				.filter(Boolean)
		);
		this.classList = {
			add: (...names) => names.forEach(n => this._classes.add(n)),
			remove: (...names) => names.forEach(n => this._classes.delete(n)),
			contains: name => this._classes.has(name),
			toggle: name => {
				if (this._classes.has(name)) {
					this._classes.delete(name);
					return false;
				}
				this._classes.add(name);
				return true;
			},
		};
	}

	get firstChild() {
		return this.childNodes[0] || null;
	}

	appendChild(child) {
		child.parentNode = this;
		this.childNodes.push(child);
		return child;
	}

	contains(target) {
		if (!target) return false;
		if (target === this) return true;
		for (const child of this.childNodes) {
			if (child.contains && child.contains(target)) return true;
		}
		return false;
	}

	remove() {
		if (this.parentNode) {
			const idx = this.parentNode.childNodes.indexOf(this);
			if (idx !== -1) this.parentNode.childNodes.splice(idx, 1);
			this.parentNode = null;
		}
	}

	delete() {
		this.deleted = true;
		this.remove();
	}

	addEventListener(type, fn) {
		if (!this._listeners.has(type)) this._listeners.set(type, []);
		this._listeners.get(type).push(fn);
	}

	dispatch(type, event = {}) {
		const list = this._listeners.get(type) || [];
		for (const fn of list) {
			fn.call(this, event);
		}
	}

	listen(fn) {
		this.addEventListener("click", fn);
		return this;
	}

	focus() {
		this.focused = true;
	}

	click() {
		this.clicked = (this.clicked || 0) + 1;
	}
}

const createJs = readRepoFile("noname/ui/create/index.js");
const clickJs = readRepoFile("noname/ui/click/index.js");
const initJs = readRepoFile("noname/init/index.js");

const createChatBody = extractMethodBody(createJs, "  chat() {");
const clickChatBody = extractMethodBody(clickJs, "  chat() {");
const hoverPoppedBody = extractMethodBody(clickJs, "  hoverpopped(e) {");
const leaveHoverBody = extractMethodBody(clickJs, "  leavehoverpopped() {");
const setWindowListenerBody = extractMethodBody(initJs, "function setWindowListener() {");

function createEnv() {
	const sent = [];
	const localChats = [];
	const localSays = [];
	let closePoppedCount = 0;
	let hoverPoppedCalls = 0;
	let reloadCalls = 0;

	const ui = {
		window: Object.assign(new FakeHTMLElement("div"), {
			offsetHeight: 720,
			offsetWidth: 1024,
			querySelector: () => null,
		}),
		menuContainer: new FakeHTMLElement("div", "hidden"),
		system1: new FakeHTMLElement("div"),
		system2: new FakeHTMLElement("div"),
		auto: new FakeHTMLElement("div"),
		wuxie: new FakeHTMLElement("div"),
		currentpopped: null,
		chatButton: null,
		create: {
			div(classText = "", html = "", onclick) {
				const el = new FakeHTMLElement("div", classText, typeof html === "string" ? html : "");
				if (typeof onclick === "function") el.listen(onclick);
				return el;
			},
			system(label, onclick) {
				const el = new FakeHTMLElement("div", "", label);
				if (typeof onclick === "function") el.listen(onclick);
				return el;
			},
			dialog() {
				const dlg = new FakeHTMLElement("div", "dialog");
				dlg.content = new FakeHTMLElement("div", "content");
				dlg.content.scrollHeight = 280;
				dlg.content.offsetHeight = 280;
				dlg.contentContainer = new FakeHTMLElement("div", "content-container");
				dlg.contentContainer.appendChild(dlg.content);
				dlg.appendChild(dlg.contentContainer);
				dlg.add = item => {
					if (typeof item === "string") {
						const wrapper = new FakeHTMLElement("div", "caption");
						if (item.includes("<input")) {
							const input = new FakeHTMLElement("input");
							wrapper.appendChild(input);
						} else {
							wrapper.innerHTML = item;
						}
						dlg.content.appendChild(wrapper);
						return wrapper;
					}
					dlg.content.appendChild(item);
					return item;
				};
				return dlg;
			},
		},
		click: {
			pause() {},
			touchpop() {},
			shortcut() {},
			hoverpopped() {
				hoverPoppedCalls++;
				const uiintro = this._poppedfunc();
				ui.currentpopped = this;
				this._uiintro = uiintro;
				ui.window.appendChild(uiintro);
				if (uiintro._onopen) uiintro._onopen();
			},
		},
	};

	const lib = {
		config: { touchscreen: false },
		chatHistory: [],
		quickVoice: ["测试快捷语音"],
		assetURL: "",
		configprefix: "noname_",
		setScroll() {},
		setPopped() {
			throw new Error("chat() 不应再绑定默认 mouseenter 的 lib.setPopped");
		},
	};

	const get = {
		is: {
			phoneLayout: () => false,
			banWords: () => false,
		},
		translation: v => v,
	};

	const _status = {
		emotion_cache: {},
		dragged: false,
		chatValue: "",
		reloading: false,
	};

	const player = {
		playerid: "p1",
		chat(str) {
			localChats.push(str);
		},
		say(str) {
			localSays.push(str);
		},
		emotion() {},
	};

	const game = {
		me: player,
		online: false,
		onlineID: "p1",
		connectPlayers: [player],
		send(type, id, str) {
			sent.push({ type, id, str });
		},
		closePopped() {
			closePoppedCount++;
			if (ui.currentpopped) {
				if (ui.currentpopped._uiintro) {
					ui.currentpopped._uiintro.delete();
					delete ui.currentpopped._uiintro;
				}
				delete ui.currentpopped;
			}
		},
		reload() {
			reloadCalls++;
		},
	};

	ui.create.chat = new Function("ui", "lib", "game", createChatBody).bind(null, ui, lib, game);
	ui.click.chat = new Function("ui", "lib", "get", "game", "_status", clickChatBody).bind(
		null,
		ui,
		lib,
		get,
		game,
		_status
	);
	ui.click.leavehoverpopped = new Function("_status", `return function() {${leaveHoverBody}}`)(_status);

	const fakeWindow = {};
	const fakeDocument = { activeElement: null, querySelectorAll: () => [] };
	const realHoverPopped = new Function(
		"ui",
		"lib",
		"get",
		"game",
		"document",
		`return function(e) {${hoverPoppedBody}}`
	)(ui, lib, get, game, fakeDocument);
	const setupWindowListener = new Function(
		"window",
		"document",
		"HTMLElement",
		"ui",
		"lib",
		"game",
		"get$1",
		"_status",
		setWindowListenerBody
	);
	setupWindowListener(fakeWindow, fakeDocument, FakeHTMLElement, ui, lib, game, () => false, _status);

	return {
		ui,
		lib,
		game,
		_status,
		fakeWindow,
		fakeDocument,
		realHoverPopped,
		sent,
		localChats,
		localSays,
		getClosePoppedCount: () => closePoppedCount,
		getHoverPoppedCalls: () => hoverPoppedCalls,
		getReloadCalls: () => reloadCalls,
	};
}

// 1. 点击“聊天”按钮可打开、再点可关闭、且阻止冒泡不误触 ui.window
{
	const env = createEnv();
	env.ui.create.chat();
	const btn = env.ui.chatButton;
	assert.ok(btn, "应创建 ui.chatButton");
	assert.equal(btn._poppedwidth, 220);
	assert.equal(btn._poppedfunc, env.ui.click.chat);
	assert.equal(btn._listeners.has("mouseenter"), false, "PC 聊天按钮不应绑定 mouseenter 导致点开即关");

	let stopped = false;
	btn.dispatch("click", { stopPropagation: () => { stopped = true; } });
	assert.equal(stopped, true, "点击聊天按钮应阻止冒泡到 ui.window");
	assert.equal(env.getHoverPoppedCalls(), 1);
	assert.ok(btn._uiintro, "第一次点击应打开聊天弹窗");

	const dialog = btn._uiintro;
	assert.equal(dialog.classList.contains("noleave"), true, "聊天弹窗应带 noleave 类防止鼠标移出关闭");

	// 模拟鼠标移出弹窗：由于带 noleave，不应删除弹窗
	env.ui.click.leavehoverpopped.call(dialog);
	assert.equal(dialog.deleted, undefined, "鼠标移出聊天弹窗不应销毁窗口");

	// 再次点击“聊天”按钮应关闭弹窗
	stopped = false;
	btn.dispatch("click", { stopPropagation: () => { stopped = true; } });
	assert.equal(stopped, true);
	assert.equal(env.getClosePoppedCount(), 1);
	assert.equal(btn._uiintro, undefined, "再次点击应立即关闭弹窗且无冷却锁");

	// 第三次点击应能立即重新打开
	btn.dispatch("click", { stopPropagation: () => {} });
	assert.equal(env.getHoverPoppedCalls(), 2);
	assert.ok(btn._uiintro);
}

// 2. 草稿含特殊字符不破坏输入框，oninput 实时保存，IME 组合输入回车不误发送，Escape 可关闭
{
	const env = createEnv();
	env._status.chatValue = '含"引号"和<标签>草稿';
	env.ui.create.chat();
	env.ui.chatButton.dispatch("click", { stopPropagation: () => {} });

	const dialog = env.ui.chatButton._uiintro;
	const input = dialog.content.childNodes.find(n => n.firstChild?.tagName === "INPUT").firstChild;
	assert.equal(input.value, '含"引号"和<标签>草稿', "应通过 DOM 属性安全还原含特殊字符的草稿");
	assert.equal(input.style.userSelect, "text", "输入框应允许鼠标选字");

	// mousedown 阻止冒泡，避免触发全局拖牌
	let mdStopped = false;
	input.onmousedown({ stopPropagation: () => { mdStopped = true; } });
	assert.equal(mdStopped, true);

	// oninput 实时保存草稿（无需 blur）
	input.value = "正在打字";
	input.oninput();
	assert.equal(env._status.chatValue, "正在打字");

	// 中文输入法组合期间按 Enter 不得发送，按 Escape 也不得误关聊天窗
	input.dispatch("compositionstart");
	let kdStopped = false;
	input.onkeydown({ key: "Enter", isComposing: false, keyCode: 13, stopPropagation: () => { kdStopped = true; } });
	assert.equal(kdStopped, true);
	assert.equal(env.localChats.length, 0, "compositionstart 期间按 Enter 不应发送");
	input.onkeydown({ key: "Escape", isComposing: false, keyCode: 27, stopPropagation: () => {} });
	assert.ok(env.ui.chatButton._uiintro, "compositionstart 期间按 Escape 只应取消拼音，不应关闭聊天窗");
	input.dispatch("compositionend");

	input.onkeydown({ key: "Enter", isComposing: true, keyCode: 229, stopPropagation: () => {} });
	assert.equal(env.localChats.length, 0, "isComposing/keyCode 229 时按 Enter 不应发送");
	input.onkeydown({ key: "Escape", isComposing: true, keyCode: 229, stopPropagation: () => {} });
	assert.ok(env.ui.chatButton._uiintro, "isComposing/keyCode 229 时按 Escape 不应关闭聊天窗");

	// 纯空格不得发送
	input.value = "   ";
	input.onkeydown({ key: "Enter", isComposing: false, keyCode: 13, stopPropagation: () => {} });
	assert.equal(env.localChats.length, 0, "纯空格消息不应发送");

	// 房主正常发送
	input.value = "房主测试消息";
	input.onkeydown({ key: "Enter", isComposing: false, keyCode: 13, stopPropagation: () => {} });
	assert.deepEqual(env.localChats, ["房主测试消息"]);
	assert.equal(input.value, "");
	assert.equal(env._status.chatValue, "");

	// 房客正常发送
	env.game.online = true;
	input.value = "房客测试消息";
	input.onkeydown({ key: "Enter", isComposing: false, keyCode: 13, stopPropagation: () => {} });
	assert.deepEqual(env.sent, [{ type: "chat", id: "p1", str: "房客测试消息" }]);

	// Escape 关闭聊天弹窗
	input.onkeydown({ key: "Escape", isComposing: false, keyCode: 27, stopPropagation: () => {} });
	assert.equal(env.ui.chatButton._uiintro, undefined, "输入框内按 Escape 应关闭聊天弹窗");
}

// 3. 全局 window.onkeydown：聊天窗打开时不误触托管/关窗，Escape 可关窗，F5 仍可刷新，关窗后恢复快捷键
{
	const env = createEnv();
	env.ui.create.chat();
	env.ui.chatButton.dispatch("click", { stopPropagation: () => {} });

	const nonInputTarget = new FakeHTMLElement("div");
	env.fakeWindow.onkeydown({ key: "a", target: nonInputTarget, ctrlKey: false, metaKey: false });
	assert.equal(env.ui.auto.clicked || 0, 0, "聊天窗打开时按 a 不应触发托管");
	assert.ok(env.ui.chatButton._uiintro, "聊天窗打开时按普通键不应关闭聊天窗");

	// 焦点在任意 input 时直接放行
	const anyInput = new FakeHTMLElement("input");
	env.fakeWindow.onkeydown({ key: "a", target: anyInput, ctrlKey: false, metaKey: false });
	assert.equal(env.ui.auto.clicked || 0, 0);

	// 聊天窗打开时按 F5 仍允许刷新
	env.fakeWindow.onkeydown({ key: "F5", target: nonInputTarget, ctrlKey: false, metaKey: false, shiftKey: false });
	assert.equal(env.getReloadCalls(), 1, "聊天窗打开时按 F5 仍应触发刷新");

	// 重新打开后按 Escape 关闭聊天窗
	env.ui.chatButton.dispatch("click", { stopPropagation: () => {} });
	assert.ok(env.ui.chatButton._uiintro);
	env.fakeWindow.onkeydown({ key: "Escape", target: nonInputTarget, ctrlKey: false, metaKey: false });
	assert.equal(env.ui.chatButton._uiintro, undefined, "聊天窗打开时按 Escape 应关闭聊天窗");

	// 聊天窗关闭后按 a 恢复正常托管快捷键
	env.fakeWindow.onkeydown({ key: "a", target: nonInputTarget, ctrlKey: false, metaKey: false });
	assert.equal(env.ui.auto.clicked, 1, "聊天窗关闭后按 a 应恢复触发托管");
}

// 4. 矮视口下弹窗高度限制与溢出滚动
{
	const env = createEnv();
	env.ui.window.offsetHeight = 300;
	env.ui.create.chat();
	env.ui.chatButton.dispatch("click", { stopPropagation: () => {} });
	const dialog = env.ui.chatButton._uiintro;
	assert.equal(dialog.style.height, "240px", "弹窗高度应受窗口高度限制");
	assert.equal(dialog.contentContainer.style.overflowY, "auto", "内容超出限制高度时应开启纵向滚动");
}

// 5. 输入框聚焦期间，悬停相邻系统按钮不顶掉聊天窗；失焦后恢复正常切换
{
	const env = createEnv();
	env.ui.create.chat();
	env.ui.chatButton.dispatch("click", { stopPropagation: () => {} });
	const chatDialog = env.ui.chatButton._uiintro;
	const input = chatDialog.content.childNodes.find(n => n.firstChild?.tagName === "INPUT").firstChild;

	const otherBtn = new FakeHTMLElement("div", "", "公共区域");
	otherBtn.parentNode = Object.assign(new FakeHTMLElement("div"), { offsetLeft: 0 });
	otherBtn.offsetLeft = 700;
	otherBtn.offsetWidth = 60;
	otherBtn._poppedwidth = 220;
	otherBtn._poppedfunc = () => env.ui.create.dialog("hidden");

	// 聊天输入框聚焦时，相邻按钮 mouseenter 不得顶掉聊天窗
	env.fakeDocument.activeElement = input;
	env.realHoverPopped.call(otherBtn, { type: "mouseenter" });
	assert.equal(env.ui.currentpopped, env.ui.chatButton, "输入中悬停相邻按钮不应替换当前聊天窗");
	assert.equal(otherBtn._uiintro, undefined, "输入中悬停相邻按钮不应打开其他弹窗");

	// 聊天输入框失焦后，悬停相邻按钮应正常切换
	env.fakeDocument.activeElement = new FakeHTMLElement("body");
	env.realHoverPopped.call(otherBtn, { type: "mouseenter" });
	assert.equal(env.ui.currentpopped, otherBtn, "失焦后悬停相邻按钮应可正常切换弹窗");
	assert.ok(otherBtn._uiintro);
	assert.equal(env.ui.chatButton._uiintro, undefined);
}

// 6. 校验 src/noname 源码与运行版同步包含关键修复
{
	const srcCreate = readRepoFile("src/noname/ui/create/index.js");
	const srcClick = readRepoFile("src/noname/ui/click/index.js");
	const srcInit = readRepoFile("src/noname/init/index.ts");
	assert.match(srcCreate, /if \(this\._uiintro\)[\s\S]*game\.closePopped\(\)/);
	assert.match(srcClick, /uiintro\.classList\.add\("noleave"\)/);
	assert.match(srcClick, /if \(isComposing \|\| e\.isComposing \|\| e\.keyCode === 229\)[\s\S]*if \(e\.key == "Escape"\)/);
	assert.match(srcClick, /hoverpopped\(e\)[\s\S]*e\.type === "mouseenter"[\s\S]*ui\.chatButton\._uiintro\.contains\(document\.activeElement\)/);
	assert.match(srcInit, /ui\.chatButton && ui\.currentpopped === ui\.chatButton && ui\.chatButton\._uiintro/);
}

console.log("ALL_ONLINE_CHAT_TESTS_PASSED");
