// Runs the real plugin in plain Node: bundles it with the repo's esbuild (the sources import "obsidian",
// "main" and "src/..." and use enums and TSX, which Node cannot load directly) and evaluates the bundle
// the way Obsidian loads main.js, but with the in-memory fake from ./obsidian.ts.
import { build } from "esbuild";
import { builtinModules, createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { mock } from "node:test";
import vm from "node:vm";
import { App, Element, Modal, Notice, obsidian } from "./obsidian.ts";

process.env.TZ = "Europe/Berlin";

/** Thursday, 24 December 2026, 10:15:30 in Berlin. Tests that need another day call `setNow`. */
export const NOW = "2026-12-24T10:15:30+01:00";
mock.timers.enable({ apis: ["Date"], now: new Date(NOW) });
export const setNow = (iso: string) => mock.timers.setTime(Date.parse(iso));

const root = fileURLToPath(new URL("../../", import.meta.url));

const { outputFiles } = await build({
	stdin: {
		resolveDir: root,
		loader: "ts",
		contents: `
			export { default as TaskBoard } from "./main";
			export { DEFAULT_SETTINGS } from "src/interfaces/GlobalSettings";
			export { bugReporterManagerInsatance as bugReporter } from "src/managers/BugReporter";
			export { dragDropTasksManagerInsatance as dragDrop } from "src/managers/DragDropTasksManager";
			export * as scanner from "src/managers/VaultScanner";
			export { default as TaskItem } from "src/components/KanbanView/TaskItem";
			export { default as TaskItemV2 } from "src/components/KanbanView/TaskItemV2";
			export { default as jsxRuntime } from "react/jsx-runtime";
			export { createElement } from "react";
			export { renderToStaticMarkup } from "react-dom/server";
			export { eventEmitter } from "src/services/EventEmitter";
			export * as suggestions from "src/services/MultiSuggest";
			export * as openModals from "src/services/OpenModals";
			export * as tasksPluginBridge from "src/services/tasks-plugin/helpers";
			export * as settingSynchronizer from "src/settings/SettingSynchronizer";
			export { handleUpdateBoards } from "src/utils/BoardOperations";
			export * as dates from "src/utils/DateTimeCalculations";
			export * as json from "src/utils/JsonFileOperations";
			export * as taskIds from "src/utils/TaskItemUtils";
			export * as userEvents from "src/utils/UserTaskEvents";
			export * as boardFilterer from "src/utils/algorithms/BoardFilterer";
			export * as columnSegregator from "src/utils/algorithms/ColumnSegregator";
			export * as columnSorting from "src/utils/algorithms/ColumnSortingAlgorithm";
			export * as scanFilterer from "src/utils/algorithms/ScanningFilterer";
			export * as formatter from "src/utils/taskLine/TaskContentFormatter";
			export * as taskEvents from "src/utils/taskLine/TaskItemEventHandlers";
			export * as taskLine from "src/utils/taskLine/TaskLineUtils";
			export * as frontmatter from "src/utils/taskNote/FrontmatterOperations";
			export * as noteEvents from "src/utils/taskNote/TaskNoteEventHandlers";
			export * as taskNote from "src/utils/taskNote/TaskNoteUtils";
		`,
	},
	bundle: true,
	write: false,
	format: "cjs",
	target: "es2022",
	charset: "utf8",
	loader: { ".js": "jsx", ".ts": "tsx" },
	external: [
		"obsidian",
		"electron",
		"@codemirror/*",
		"@lezer/*",
		...builtinModules.flatMap((name) => [name, `node:${name}`]),
	],
	logLevel: "error",
});

// The plugin's waits (`sleep`, `setTimeout`) run without delay, see `settle`.
let timers: { run: () => void; due: number }[] = [];
const storage = new Map<string, string>();
const globals = {
	console: Object.assign(Object.create(console), { info() {}, log() {} }), // i18next prints an advert
	require: (id: string) => (id === "obsidian" ? obsidian : createRequire(import.meta.url)(id)),
	module: { exports: {} as any },
	sleep: async () => {},
	setTimeout: (run: () => void, delay = 0) => {
		const timer = { run, due: delay };
		timers.push(timer);
		return timer;
	},
	clearTimeout: (timer: unknown) => {
		timers = timers.filter((entry) => entry !== timer);
	},
	createFragment: (callback: (el: Element) => void) => {
		const fragment = new Element();
		callback(fragment);
		return fragment;
	},
	localStorage: {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value),
	},
};

vm.runInThisContext(`(function (${Object.keys(globals).join(", ")}) {${outputFiles[0].text}\n})`, { filename: "main.js" })(
	...Object.values(globals),
);

// Only defined after loading: React and Sortable would otherwise take Node for a browser.
Object.assign(globalThis, {
	window: {},
	document: {
		body: { classList: { add() {}, remove() {} } },
		getElementById: () => null,
		querySelectorAll: () => [],
	},
});
// Obsidian adds this to the string prototype.
Object.defineProperty(String.prototype, "contains", { value: String.prototype.includes });

/** Everything exported by the bundle entry above. */
export const src = globals.module.exports;

/** Lets everything the plugin started in the background finish. */
export async function settle() {
	for (;;) {
		await new Promise((resolve) => setImmediate(resolve));
		if (timers.length === 0) return;
		const due = timers.sort((a, b) => a.due - b.due);
		timers = [];
		for (const timer of due) timer.run();
	}
}

export const PLUGIN_DIR = ".obsidian/plugins/axlc-task-board-revamped";
export const DATA_JSON = `${PLUGIN_DIR}/data.json`;

/**
 * Starts the plugin in a vault with the given notes and scans them.
 * `configure` may change the default global settings; `data` replaces data.json altogether.
 */
export async function startPlugin(
	notes: Record<string, string> = {},
	options: { configure?: (settings: any) => void; data?: string; app?: App; vaultConfig?: Record<string, unknown> } = {},
) {
	const app = options.app ?? new App();
	const vault = app.vault;
	Object.assign(vault.config, options.vaultConfig);
	for (const [path, text] of Object.entries(notes)) {
		const folder = path.split("/").slice(0, -1).join("/");
		if (folder !== "" && !vault.index.has(folder)) await vault.createFolder(folder);
		await vault.create(path, text);
	}

	if (options.data !== undefined) {
		vault.data.set(DATA_JSON, options.data);
	} else if (!vault.data.has(DATA_JSON)) {
		const settings = structuredClone(src.DEFAULT_SETTINGS);
		settings.version = "1.10.13";
		options.configure?.(settings.data.globalSettings);
		vault.data.set(DATA_JSON, JSON.stringify(settings));
	}

	const errors: string[] = [];
	Notice.shown = [];
	Modal.opened = [];
	storage.clear();
	src.bugReporter.alreadyShownBugsIDs = [];
	src.bugReporter.appendBugReport = async (id: number, message: string, content: string) => {
		if (!content.startsWith("No need to worry")) errors.push(`${id}: ${message} ${content}`);
	};

	const plugin = new src.TaskBoard(app, { id: "axlc-task-board-revamped", dir: PLUGIN_DIR });
	await plugin.onload();
	await settle();
	if (Object.keys(notes).length > 0) {
		const files = vault.getFiles().filter((file) => src.scanner.fileTypeAllowedForScanning(plugin.settings.data.globalSettings, file));
		await plugin.vaultScanner.refreshTasksFromFiles(files, false);
		await settle();
	}

	const tasks = (): any[] =>
		[plugin.vaultScanner.tasksCache.Pending, plugin.vaultScanner.tasksCache.Completed].flatMap((cache) =>
			Object.values(cache).flat(),
		);

	return {
		app,
		vault,
		plugin,
		/** Reports the plugin sent to its bug reporter, as "<id>: <message> <details>". */
		errors,
		settings: plugin.settings.data.globalSettings,
		tasks,
		/** The cached task whose line contains `text`; with several matches the `nth` one in file order. */
		task(text: string, nth = 0) {
			const matches = tasks()
				.filter((task) => task.title.includes(text))
				.sort((a, b) => a.taskLocation.startLine - b.taskLocation.startLine);
			if (!matches[nth]) throw new Error(`no task "${text}" in the cache: ${JSON.stringify(tasks())}`);
			return matches[nth];
		},
		text: (path: string) => vault.data.get(path),
	};
}

/** Clicks a button in one of the notices the plugin has shown. */
export function clickNotice(label: string) {
	const button = Notice.shown
		.flatMap((notice) => (notice.message instanceof Element ? notice.message.all() : []))
		.findLast((el) => el.onclick && el.text === label);
	if (!button) throw new Error(`no notice with a button "${label}"`);
	button.onclick!();
}

/** The modal opened last; its callbacks (`onConfirm`, `onArchive`, `onSelect`, `saveTask`) stand for its buttons. */
export const lastModal = () => Modal.opened.at(-1) as any;
