// Revamp: per-board folder filters (include / exclude).
// Kept free of runtime imports so it can be unit-tested with plain Node (see test/).

import type { BoardFolderFilter } from "../../interfaces/BoardConfigs";

const REGEX_ENTRY = /^\/(.*)\/([gimsuy]*)$/;

/** True if the entry is written as `/pattern/flags`. */
export function isRegexEntry(entry: string): boolean {
	return REGEX_ENTRY.test(entry.trim());
}

/**
 * Normalises a folder entry: backslashes to "/", no leading "./" or "/", exactly one trailing "/".
 * Regex entries are returned trimmed but otherwise untouched. Empty or root entries return "".
 */
export function normalizeFolderEntry(entry: string): string {
	const trimmed = (entry ?? "").trim();
	if (trimmed === "") return "";
	if (isRegexEntry(trimmed)) return trimmed;
	let path = trimmed.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
	path = path.replace(/^(\.\/)+/, "").replace(/^\/+/, "");
	path = path.replace(/\/+$/, "");
	if (path === "" || path === ".") return "";
	return path + "/";
}

/** Normalises and de-duplicates a list of entries, dropping empty ones. */
export function normalizeFolderList(entries: string[] | undefined): string[] {
	const result: string[] = [];
	for (const entry of entries ?? []) {
		const normalized = normalizeFolderEntry(entry);
		if (normalized !== "" && !result.includes(normalized)) result.push(normalized);
	}
	return result;
}

type Matcher = (filePath: string) => boolean;

function buildMatcher(entry: string): Matcher | null {
	const normalized = normalizeFolderEntry(entry);
	if (normalized === "") return null;
	const match = normalized.match(REGEX_ENTRY);
	if (match) {
		try {
			// "g"/"y" would make test() stateful; drop them.
			const regex = new RegExp(match[1], match[2].replace(/[gy]/g, ""));
			return (filePath) => regex.test(filePath);
		} catch {
			return null; // invalid pattern: ignore entry
		}
	}
	return (filePath) => filePath.startsWith(normalized);
}

function buildMatchers(entries: string[] | undefined): Matcher[] {
	return (entries ?? []).map(buildMatcher).filter((m): m is Matcher => m !== null);
}

/** True if the board has an active folder filter (custom mode with at least one entry). */
export function hasActiveFolderFilter(filter: BoardFolderFilter | undefined): boolean {
	if (!filter || filter.mode !== "custom") return false;
	return normalizeFolderList(filter.include).length > 0 || normalizeFolderList(filter.exclude).length > 0;
}

/**
 * Returns a predicate for file paths:
 * (include empty OR path under an include entry) AND path under no exclude entry.
 */
export function createFolderPredicate(filter: BoardFolderFilter | undefined): (filePath: string) => boolean {
	if (!hasActiveFolderFilter(filter)) return () => true;
	const include = buildMatchers(filter!.include);
	const exclude = buildMatchers(filter!.exclude);
	return (filePath: string) => {
		const path = (filePath ?? "").replace(/\\/g, "/");
		if (exclude.some((m) => m(path))) return false;
		if (include.length === 0) return true;
		return include.some((m) => m(path));
	};
}

/** Filters tasks (anything with a `filePath`) by the board's folder filter. */
export function filterTasksByBoardFolders<T extends { filePath: string }>(
	tasks: T[],
	filter: BoardFolderFilter | undefined,
): T[] {
	if (!hasActiveFolderFilter(filter)) return tasks;
	const predicate = createFolderPredicate(filter);
	return tasks.filter((task) => predicate(task.filePath));
}

/**
 * Rewrites folder entries after a folder was renamed or moved.
 * Returns a new list, or null if nothing changed. Regex entries are left alone.
 */
export function renameFolderEntries(entries: string[] | undefined, oldPath: string, newPath: string): string[] | null {
	const from = normalizeFolderEntry(oldPath);
	const to = normalizeFolderEntry(newPath);
	if (!entries || from === "" || to === "" || isRegexEntry(from)) return null;
	let changed = false;
	const result = entries.map((entry) => {
		const normalized = normalizeFolderEntry(entry);
		if (normalized !== "" && !isRegexEntry(normalized) && normalized.startsWith(from)) {
			changed = true;
			return to + normalized.slice(from.length);
		}
		return entry;
	});
	return changed ? result : null;
}
