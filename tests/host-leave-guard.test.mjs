// 用法：node tests/host-leave-guard.test.mjs
// 验证联机房主防误刷新、防误关页、移动端防下拉刷新与退出二次确认逻辑。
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

const initJs = readRepoFile("noname/init/index.js");
const clickJs = readRepoFile("noname/ui/click/index.js");
const libraryJs = readRepoFile("noname/library/index.js");
const createJs = readRepoFile("noname/ui/create/index.js");
const layoutCss = readRepoFile("layout/default/layout.css");

const setWindowListenerBody = extractMethodBody(initJs, "function setWindowListener() {");
const exitMethodBody = extractMethodBody(clickJs, "  exit() {");

class FakeHTMLElement {
	constructor(tag = "div") {
		this.tagName = tag.toUpperCase();
		this.isContentEditable = false;
	}
}

function createWindowEnv({ menuHidden = false, confirmExit = false, confirmResult = true } = {}) {
	const fakeWindow = {};
	const fakeDocument = {
		querySelectorAll: () => [],
	};
	const ui = {
		menuContainer: {
			classList: {
				contains: name => name === "hidden" && menuHidden,
			},
		},
		window: {
			querySelector: () => null,
		},
	};
	const lib = {
		configprefix: "noname_0_",
	};
	let reloadCalls = 0;
	const game = {
		onlineroom: false,
		closePopped() {},
		reload() {
			reloadCalls++;
		},
	};
	const _status = {
		over: false,
		reloading: false,
	};
	const confirmPrompts = [];
	const confirmFn = msg => {
		confirmPrompts.push(msg);
		return confirmResult;
	};
	const storage = new Map([
		["noname_inited", "1"],
		["noname_0_key", "abc"],
	]);
	const fakeLocalStorage = {
		getItem: k => storage.get(k) ?? null,
		clear: () => storage.clear(),
		setItem: (k, v) => storage.set(k, v),
	};
	const fakeIndexedDB = {
		deleteDatabase() {},
	};

	const setupWindowListener = new Function(
		"window",
		"document",
		"HTMLElement",
		"ui",
		"lib",
		"game",
		"get$1",
		"_status",
		"confirm",
		"localStorage",
		"indexedDB",
		setWindowListenerBody
	);
	setupWindowListener(
		fakeWindow,
		fakeDocument,
		FakeHTMLElement,
		ui,
		lib,
		game,
		key => (key === "confirm_exit" ? confirmExit : false),
		_status,
		confirmFn,
		fakeLocalStorage,
		fakeIndexedDB
	);

	return {
		fakeWindow,
		game,
		_status,
		confirmPrompts,
		getReloadCalls: () => reloadCalls,
	};
}

function createExitEnv({ confirmResult = true } = {}) {
	const saveConfigCalls = [];
	let reloadCalls = 0;
	const confirmPrompts = [];
	const game = {
		servermode: false,
		onlineroom: false,
		roomId: "room-1",
		saveConfig(key, value, _sync, cb) {
			saveConfigCalls.push([key, value]);
			if (typeof cb === "function") cb();
		},
		reload() {
			reloadCalls++;
		},
	};
	const lib = {
		config: {
			reconnect_info: ["wss://example/ws", "1"],
		},
	};
	const ui = {
		exit: { stay: false },
	};
	const _status = {
		over: false,
		roomtimeout: false,
	};
	const confirmFn = msg => {
		confirmPrompts.push(msg);
		return confirmResult;
	};
	const exitFn = new Function("game", "lib", "ui", "_status", "confirm", exitMethodBody);
	return {
		runExit: () => exitFn(game, lib, ui, _status, confirmFn),
		game,
		_status,
		confirmPrompts,
		saveConfigCalls,
		getReloadCalls: () => reloadCalls,
	};
}

// 1. window.onbeforeunload 拦截条件
{
	const env = createWindowEnv({ confirmExit: false });
	env.game.onlineroom = true;
	env._status.over = false;
	env._status.reloading = false;

	const makeUnloadEvent = () => {
		let prevented = false;
		return {
			returnValue: undefined,
			preventDefault() {
				prevented = true;
			},
			isPrevented: () => prevented,
		};
	};

	// 活跃房主应被拦截
	const evtHost = makeUnloadEvent();
	env.fakeWindow.onbeforeunload(evtHost);
	assert.equal(evtHost.isPrevented(), true, "活跃房主关闭/刷新页时应调用 preventDefault");
	assert.equal(evtHost.returnValue, "", "活跃房主关闭/刷新页时应设置 returnValue");

	// 对局结束后不再拦截
	env._status.over = true;
	const evtOver = makeUnloadEvent();
	env.fakeWindow.onbeforeunload(evtOver);
	assert.equal(evtOver.isPrevented(), false, "对局结束后不应拦截离开");

	// 非房主且未开启 confirm_exit 时不拦截
	env._status.over = false;
	env.game.onlineroom = false;
	const evtGuest = makeUnloadEvent();
	env.fakeWindow.onbeforeunload(evtGuest);
	assert.equal(evtGuest.isPrevented(), false, "非房主且未开启 confirm_exit 不应拦截");

	// 程序主动 reload 时不拦截（即便仍是活跃房主）
	env.game.onlineroom = true;
	env._status.reloading = true;
	const evtReloading = makeUnloadEvent();
	env.fakeWindow.onbeforeunload(evtReloading);
	assert.equal(evtReloading.isPrevented(), false, "程序主动 reload 时不应拦截");

	// 非房主但开启 confirm_exit 时仍正常拦截
	const envConfirm = createWindowEnv({ confirmExit: true });
	const evtConfirm = makeUnloadEvent();
	envConfirm.fakeWindow.onbeforeunload(evtConfirm);
	assert.equal(evtConfirm.isPrevented(), true, "开启 confirm_exit 时非房主仍应拦截");
}

// 2. window.onkeydown（F5 / Ctrl+R / Shift+F5）在菜单打开与关闭两条分支的行为
for (const menuHidden of [false, true]) {
	const nonInputTarget = new FakeHTMLElement("div");

	// 活跃房主取消确认 -> 阻止默认刷新且不 reload
	{
		const env = createWindowEnv({ menuHidden, confirmResult: false });
		env.game.onlineroom = true;
		let prevented = 0;
		env.fakeWindow.onkeydown({
			key: "F5",
			ctrlKey: false,
			metaKey: false,
			shiftKey: false,
			target: nonInputTarget,
			preventDefault() {
				prevented++;
			},
		});
		assert.equal(prevented, 1, `menuHidden=${menuHidden} 时按 F5 应阻止默认行为`);
		assert.equal(env.confirmPrompts.length, 1, `menuHidden=${menuHidden} 时活跃房主应弹出确认`);
		assert.equal(env.getReloadCalls(), 0, `menuHidden=${menuHidden} 时取消确认不应 reload`);

		// Ctrl+R 同样拦截
		env.fakeWindow.onkeydown({
			key: "r",
			ctrlKey: true,
			metaKey: false,
			shiftKey: false,
			target: nonInputTarget,
			preventDefault() {
				prevented++;
			},
		});
		assert.equal(prevented, 2, `menuHidden=${menuHidden} 时 Ctrl+R 应阻止默认行为`);
		assert.equal(env.confirmPrompts.length, 2);
		assert.equal(env.getReloadCalls(), 0);

		// Shift+F5 取消确认 -> 也不重置不 reload
		env.fakeWindow.onkeydown({
			key: "F5",
			ctrlKey: false,
			metaKey: false,
			shiftKey: true,
			target: nonInputTarget,
			preventDefault() {
				prevented++;
			},
		});
		assert.equal(prevented, 3);
		assert.match(env.confirmPrompts[2], /房主.*重置/);
		assert.equal(env.getReloadCalls(), 0);
	}

	// 活跃房主确认刷新 -> 允许 reload
	{
		const env = createWindowEnv({ menuHidden, confirmResult: true });
		env.game.onlineroom = true;
		let prevented = 0;
		env.fakeWindow.onkeydown({
			key: "F5",
			ctrlKey: false,
			metaKey: false,
			shiftKey: false,
			target: nonInputTarget,
			preventDefault() {
				prevented++;
			},
		});
		assert.equal(prevented, 1);
		assert.equal(env.confirmPrompts.length, 1);
		assert.equal(env.getReloadCalls(), 1, `menuHidden=${menuHidden} 时确认后应 reload`);
	}

	// 非房主或已结束对局 -> 不弹窗直接 reload；且无 preventDefault 的模拟事件不报错
	{
		const env = createWindowEnv({ menuHidden, confirmResult: false });
		env.game.onlineroom = false;
		env.fakeWindow.onkeydown({
			key: "F5",
			ctrlKey: false,
			metaKey: false,
			shiftKey: false,
			target: nonInputTarget,
		});
		assert.equal(env.confirmPrompts.length, 0, "非房主按 F5 不应弹出房主确认");
		assert.equal(env.getReloadCalls(), 1);

		env.game.onlineroom = true;
		env._status.over = true;
		env.fakeWindow.onkeydown({
			key: "F5",
			ctrlKey: false,
			metaKey: false,
			shiftKey: false,
			target: nonInputTarget,
		});
		assert.equal(env.confirmPrompts.length, 0, "对局结束后按 F5 不应弹出房主确认");
		assert.equal(env.getReloadCalls(), 2);
	}
}

// 3. ui.click.exit 二次确认
{
	const envCancel = createExitEnv({ confirmResult: false });
	envCancel.game.onlineroom = true;
	envCancel.runExit();
	assert.equal(envCancel.confirmPrompts.length, 1, "活跃房主点退出房间应弹出确认");
	assert.equal(envCancel.saveConfigCalls.length, 0, "取消退出时不应清配置");
	assert.equal(envCancel.getReloadCalls(), 0, "取消退出时不应 reload");

	const envAccept = createExitEnv({ confirmResult: true });
	envAccept.game.onlineroom = true;
	envAccept.runExit();
	assert.equal(envAccept.confirmPrompts.length, 1);
	assert.equal(envAccept.getReloadCalls(), 1, "确认退出后应执行 reload");

	const envGuest = createExitEnv({ confirmResult: false });
	envGuest.game.onlineroom = false;
	envGuest.runExit();
	assert.equal(envGuest.confirmPrompts.length, 0, "非房主退出不应触发房主确认");
	assert.equal(envGuest.getReloadCalls(), 1);

	const envOver = createExitEnv({ confirmResult: false });
	envOver.game.onlineroom = true;
	envOver._status.over = true;
	envOver.runExit();
	assert.equal(envOver.confirmPrompts.length, 0, "对局结束后房主退出不再二次弹窗");
	assert.equal(envOver.getReloadCalls(), 1);
}

// 4. layout/default/layout.css 禁止移动端下拉刷新与回弹
{
	const htmlBlock = extractMethodBody(layoutCss, "html {");
	const bodyBlock = extractMethodBody(layoutCss, "body {");
	assert.match(htmlBlock, /overscroll-behavior:\s*none;/, "html 样式应包含 overscroll-behavior: none;");
	assert.match(bodyBlock, /overscroll-behavior:\s*none;/, "body 样式应包含 overscroll-behavior: none;");
}

// 5. 运行版与 src/noname 源码同步包含关键防护
{
	const srcInit = readRepoFile("src/noname/init/index.ts");
	const srcLibrary = readRepoFile("src/noname/library/index.js");
	const srcClick = readRepoFile("src/noname/ui/click/index.js");
	const srcCreate = readRepoFile("src/noname/ui/create/index.js");

	for (const [label, content] of [
		["noname/init/index.js", initJs],
		["src/noname/init/index.ts", srcInit],
	]) {
		assert.match(content, /confirmHostLeave/, `${label} 应包含 confirmHostLeave`);
		assert.match(content, /\|\| \(game\.onlineroom && !_status\.over\)/, `${label} 的 beforeunload 应覆盖活跃房主`);
	}

	for (const [label, content] of [
		["noname/library/index.js", libraryJs],
		["src/noname/library/index.js", srcLibrary],
	]) {
		assert.match(content, /ui\.exitroom = ui\.create\.system\([\s\S]*?你是当前房间的房主，退出将解散房间/, `${label} 等待室退出按钮应包含房主确认`);
	}

	for (const [label, content] of [
		["noname/ui/click/index.js", clickJs],
		["src/noname/ui/click/index.js", srcClick],
	]) {
		assert.match(content, /exit\(\)\s*\{[\s\S]*?你是当前房间的房主，退出将解散房间/, `${label} exit() 应包含房主确认`);
	}

	for (const [label, content] of [
		["noname/ui/create/index.js", createJs],
		["src/noname/ui/create/index.js", srcCreate],
	]) {
		assert.match(content, /confirmHostAction\([\s\S]*?confirmHostReplay/, `${label} 应包含 confirmHostAction / confirmHostReplay`);
		assert.match(content, /confirmHostAction\("退出",\s*game\.exit\)/, `${label} 快捷菜单退出应包含房主确认`);
	}
}

console.log("ALL_HOST_LEAVE_GUARD_TESTS_PASSED");
