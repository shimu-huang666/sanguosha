import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

export interface ReplayMeta {
	id: string;
	matchId: string;
	time: number;
	mode: string;
	name: [string, string];
	name1: string;
	name2?: string;
	host: string;
	players: string[];
	win: boolean;
	unfinished: boolean;
	eventCount: number;
}

export interface ReplayRecord {
	name: [string, string];
	mode: string;
	video: unknown[];
	win: boolean;
	unfinished: boolean;
	name1: string;
	name2?: string;
	time: number;
}

interface ActiveReplay {
	matchId: string;
	time: number;
	mode: string;
	name: [string, string];
	name1: string;
	name2?: string;
	host: string;
	players: string[];
	video: unknown[];
	approxBytes: number;
}

export interface ReplayStoreOptions {
	dir?: string;
	limit?: number;
}

const DEFAULT_REPLAY_LIMIT = 50;
const MAX_REPLAY_LIMIT = 10000;
const MAX_EVENTS_PER_MATCH = 50000;
const MAX_BYTES_PER_MATCH = 16 * 1024 * 1024;
const MAX_PLAYERS = 20;

function parseLimit(raw: unknown): number {
	const value = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
	if (!Number.isSafeInteger(value) || value < 1) {
		return DEFAULT_REPLAY_LIMIT;
	}
	return Math.min(value, MAX_REPLAY_LIMIT);
}

function sanitizeText(value: unknown, fallback: string, maxLength = 64): string {
	if (typeof value !== "string") return fallback;
	const trimmed = value.trim();
	return trimmed ? trimmed.slice(0, maxLength) : fallback;
}

function sanitizeIdPart(value: unknown): string {
	if (typeof value !== "string") return "";
	return value.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
}

function sanitizeNamePair(value: unknown, fallbackMode: string): [string, string] {
	if (Array.isArray(value) && value.length >= 2) {
		return [sanitizeText(value[0], "联机对局", 64), sanitizeText(value[1], fallbackMode, 80)];
	}
	return ["联机对局", fallbackMode];
}

function sanitizePlayers(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const out: string[] = [];
	for (const item of value) {
		if (out.length >= MAX_PLAYERS) break;
		const name = sanitizeText(item, "", 24);
		if (name) out.push(name);
	}
	return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isReplayMeta(value: unknown): value is ReplayMeta {
	if (!isRecord(value)) return false;
	return (
		typeof value.id === "string" &&
		typeof value.matchId === "string" &&
		typeof value.time === "number" &&
		Number.isSafeInteger(value.time) &&
		typeof value.mode === "string" &&
		Array.isArray(value.name) &&
		value.name.length === 2 &&
		typeof value.name[0] === "string" &&
		typeof value.name[1] === "string" &&
		typeof value.name1 === "string" &&
		typeof value.host === "string" &&
		Array.isArray(value.players) &&
		typeof value.win === "boolean" &&
		typeof value.unfinished === "boolean"
	);
}

function estimateEventBytes(event: unknown): number {
	try {
		return Buffer.byteLength(JSON.stringify(event) ?? "");
	} catch {
		return 0;
	}
}

export function openReplays(options: ReplayStoreOptions = {}) {
	const dir = resolve(options.dir || process.env.NONAME_REPLAY_DIR || "replays");
	const limit = parseLimit(options.limit ?? process.env.NONAME_REPLAY_LIMIT);
	const indexFile = join(dir, "index.json");

	let index: ReplayMeta[] = [];
	const activeByOwner = new Map<string, ActiveReplay>();

	const ensureDir = () => {
		if (!existsSync(dir)) {
			mkdirSync(dir, { recursive: true });
		}
	};

	const replayFilePath = (id: string) => join(dir, `${id}.json.gz`);

	const saveIndex = () => {
		ensureDir();
		const data = JSON.stringify(index);
		writeFileSync(indexFile + ".tmp", data, { mode: 0o600 });
		renameSync(indexFile + ".tmp", indexFile);
	};

	const removeReplayFile = (id: string) => {
		const file = replayFilePath(id);
		try {
			if (existsSync(file)) {
				unlinkSync(file);
			}
		} catch (error) {
			console.error("Unable to delete expired replay file:", file, error);
		}
	};

	const loadIndex = () => {
		try {
			if (!existsSync(indexFile)) return;
			const raw = readFileSync(indexFile, "utf8");
			const parsed: unknown = JSON.parse(raw);
			if (!Array.isArray(parsed)) return;
			index = parsed
				.filter(isReplayMeta)
				.filter(item => existsSync(replayFilePath(item.id)))
				.sort((a, b) => b.time - a.time);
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

	const nextUniqueTime = (preferred: unknown): number => {
		let time = typeof preferred === "number" && Number.isSafeInteger(preferred) && preferred > 0 ? preferred : Date.now();
		const used = new Set(index.map(item => item.time));
		while (used.has(time)) {
			time++;
		}
		return time;
	};

	const appendValidEvents = (active: ActiveReplay, events: unknown) => {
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

	const persistActive = (ownerKey: string, unfinished: boolean, win: boolean, metaPatch?: unknown): ReplayMeta | null => {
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
				active.name2 = sanitizeText(metaPatch.name2, "", 64) || undefined;
			}
			if (metaPatch.players) {
				const players = sanitizePlayers(metaPatch.players);
				if (players.length) active.players = players;
			}
		}

		const time = nextUniqueTime(active.time);
		const safeMatchId = sanitizeIdPart(active.matchId) || "match";
		const id = `${time}_${safeMatchId}`;
		const record: ReplayRecord = {
			name: active.name,
			mode: active.mode,
			video: active.video,
			win: win === true,
			unfinished,
			name1: active.name1,
			...(active.name2 ? { name2: active.name2 } : {}),
			time,
		};

		const meta: ReplayMeta = {
			id,
			matchId: active.matchId,
			time,
			mode: active.mode,
			name: active.name,
			name1: active.name1,
			...(active.name2 ? { name2: active.name2 } : {}),
			host: active.host,
			players: active.players,
			win: win === true,
			unfinished,
			eventCount: active.video.length,
		};

		try {
			ensureDir();
			const compressed = gzipSync(Buffer.from(JSON.stringify(record), "utf8"));
			const file = replayFilePath(id);
			writeFileSync(file + ".tmp", compressed, { mode: 0o600 });
			renameSync(file + ".tmp", file);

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

		list(): ReplayMeta[] {
			return index.slice();
		},

		get(id: unknown): ReplayRecord | null {
			if (typeof id !== "string") return null;
			const entry = index.find(item => item.id === id);
			if (!entry) return null;
			try {
				const compressed = readFileSync(replayFilePath(entry.id));
				const parsed: unknown = JSON.parse(gunzipSync(compressed).toString("utf8"));
				return isRecord(parsed) && Array.isArray(parsed.video) ? (parsed as unknown as ReplayRecord) : null;
			} catch (error) {
				console.error("Unable to read replay file:", entry.id, error);
				return null;
			}
		},

		startMatch(ownerKey: string, matchId: unknown, rawMeta: unknown, initialEvents: unknown, hostNickname: string): ReplayMeta | null {
			const cleanMatchId = sanitizeIdPart(matchId);
			if (!cleanMatchId) return null;

			let finalizedPrevious: ReplayMeta | null = null;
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
			const active: ActiveReplay = {
				matchId: cleanMatchId,
				time: typeof metaObj.time === "number" && Number.isSafeInteger(metaObj.time) && metaObj.time > 0 ? metaObj.time : Date.now(),
				mode,
				name: sanitizeNamePair(metaObj.name, mode),
				name1: sanitizeText(metaObj.name1, "caocao", 64),
				name2: sanitizeText(metaObj.name2, "", 64) || undefined,
				host: sanitizeText(hostNickname, "无名玩家", 24),
				players: sanitizePlayers(metaObj.players),
				video: [],
				approxBytes: 0,
			};
			appendValidEvents(active, initialEvents);
			activeByOwner.set(ownerKey, active);
			return finalizedPrevious;
		},

		appendEvents(ownerKey: string, matchId: unknown, events: unknown): boolean {
			const cleanMatchId = sanitizeIdPart(matchId);
			const active = activeByOwner.get(ownerKey);
			if (!active || !cleanMatchId || active.matchId !== cleanMatchId) {
				return false;
			}
			appendValidEvents(active, events);
			return true;
		},

		finishMatch(ownerKey: string, matchId: unknown, finalEvents: unknown, win: unknown, metaPatch?: unknown): ReplayMeta | null {
			const cleanMatchId = sanitizeIdPart(matchId);
			const active = activeByOwner.get(ownerKey);
			if (!active || !cleanMatchId || active.matchId !== cleanMatchId) {
				return null;
			}
			appendValidEvents(active, finalEvents);
			return persistActive(ownerKey, false, win === true, metaPatch);
		},

		finalizeOwnerMatch(ownerKey: string): ReplayMeta | null {
			return persistActive(ownerKey, true, false);
		},
	};
}
