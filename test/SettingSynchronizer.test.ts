// Run: npm test  (node --experimental-strip-types --test)
// Settings of older versions and imported settings: nothing the user configured may be lost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DATA_JSON, src, startPlugin } from "./helpers/plugin.ts";

type Started = Awaited<ReturnType<typeof startPlugin>>;
const stored = (t: Started) => JSON.parse(t.text(DATA_JSON)!);
const WAITING = { symbol: "w", name: "Waiting", type: "ON_HOLD", nextStatusSymbol: "x", availableAsCommand: false };
const FOLDER_FILTER = { mode: "custom", include: ["Büro/"], exclude: ["/Alt/i"] };

/** Settings as version 1.9.9 stored them, with some values of the user; `change` may alter them further. */
function oldSettings(change: (data: any) => void = () => {}): string {
	const settings = structuredClone(src.DEFAULT_SETTINGS);
	settings.version = "1.9.9";
	const { globalSettings, boardConfigs } = settings.data;
	Object.assign(globalSettings, { defaultStartTime: "07:00", archivedTasksFilePath: "Büro/Archiv.md", autoAddUniqueID: true, uniqueIdCounter: 42 });
	globalSettings.scanFilters.folders = { polarity: 2, values: ["Private"] };
	Object.assign(boardConfigs[1], { name: "Mein Board", folderFilter: FOLDER_FILTER });
	change(settings.data);
	return JSON.stringify(settings);
}

test("an update adds missing settings and keeps all others", async () => {
	const data = oldSettings(({ globalSettings }) => {
		delete globalSettings.safeGuardFeature;
		delete globalSettings.scanFilters.tags;
		delete globalSettings.mapView;
	});
	const t = await startPlugin({}, { data });
	const { globalSettings, boardConfigs } = stored(t).data;
	const expected = JSON.parse(oldSettings()).data;
	assert.deepEqual(globalSettings, expected.globalSettings);
	const withoutIds = (boards: any[]) => boards.map((board) => ({ ...board, columns: board.columns.map((column: any) => ({ ...column, id: 0 })) }));
	assert.deepEqual(withoutIds(boardConfigs), withoutIds(expected.boardConfigs));
	const ids = boardConfigs.flatMap((board: any) => board.columns.map((column: any) => column.id));
	assert.equal(new Set(ids).size, ids.length);
	assert.notEqual(stored(t).version, "1.9.9");
	assert.deepEqual(t.errors, []);
});

test("settings renamed in older versions are taken over", async () => {
	const data = oldSettings(({ globalSettings, boardConfigs }) => {
		globalSettings.scanFilters.frontMatter = { polarity: 1, values: ['["stage": draft]'] };
		delete globalSettings.scanFilters.frontmatter;
		Object.assign(boardConfigs[0], { filters: ["#home", "#work"], filterPolarity: "1" });
	});
	const t = await startPlugin({ "a.md": "---\nstage: draft\n---\n- [ ] A #home\n- [ ] B #other\n" }, { data });
	const { globalSettings, boardConfigs } = t.plugin.settings.data;
	assert.deepEqual(globalSettings.scanFilters.frontmatter, { polarity: 1, values: ['["stage": draft]'] });
	const shown = src.boardFilterer.advancedFilterer(t.tasks(), boardConfigs[0].boardFilter);
	assert.deepEqual(shown.map((task: any) => task.title), ["- [ ] A #home"]);
});

test("own statuses survive an update", { todo: "BUG TB-22: every update replaces them by the default ones" }, async () => {
	const t = await startPlugin({}, { data: oldSettings(({ globalSettings }) => globalSettings.customStatuses.push(WAITING)) });
	assert.deepEqual(stored(t).data.globalSettings.customStatuses.at(-1), WAITING);
});

test("the limits of dated columns from before 1.5.0 are taken over", { todo: "BUG TB-35: they are reset to 0, so every such column shows only today" }, async () => {
	const data = oldSettings(({ boardConfigs }) => {
		for (const column of boardConfigs[0].columns.filter((entry: any) => entry.datedBasedColumn)) {
			column.range = { tag: "", rangedata: { from: column.datedBasedColumn.from, to: column.datedBasedColumn.to } };
			delete column.datedBasedColumn;
		}
	});
	const t = await startPlugin({}, { data });
	const limits = (boards: any[]) => boards[0].columns.map((column: any) => [column.datedBasedColumn?.from, column.datedBasedColumn?.to]);
	assert.deepEqual(limits(stored(t).data.boardConfigs), limits(JSON.parse(oldSettings()).data.boardConfigs));
});

/** Runs the import; the file dialog returns a file with `content`, or nothing if it was cancelled. */
async function importFile(t: Started, content?: string) {
	(globalThis as any).document.createElement = () => {
		const input: any = {
			files: content === undefined ? [] : [{ text: async () => content }],
			addEventListener: (_event: string, callback: () => void) => (input.change = callback),
			click: () => input.change(),
		};
		return input;
	};
	return src.settingSynchronizer.importConfigurations(t.plugin);
}

test("imported settings replace the current ones", async () => {
	const t = await startPlugin();
	assert.equal(await importFile(t, oldSettings()), true);
	const { globalSettings, boardConfigs } = stored(t).data;
	assert.deepEqual([globalSettings.defaultStartTime, globalSettings.uniqueIdCounter], ["07:00", 42]);
	assert.deepEqual([boardConfigs[1].name, boardConfigs[1].folderFilter], ["Mein Board", FOLDER_FILTER]);
});

test("a cancelled import or a broken file changes nothing, only the broken file is an error", async () => {
	for (const [content, errors] of [
		[undefined, 0],
		["", 0],
		['{"version": "1.10.13", "data"', 1],
		["no json", 1],
	] as const) {
		const t = await startPlugin({}, { data: oldSettings() });
		const before = t.text(DATA_JSON);
		assert.equal(await importFile(t, content), false);
		assert.equal(t.text(DATA_JSON), before);
		assert.equal(t.plugin.settings.data.boardConfigs[1].name, "Mein Board");
		assert.equal(t.errors.length, errors, String(t.errors));
	}
});

test("a JSON file without settings changes nothing", { todo: "BUG TB-23: every JSON file is accepted, the boards are replaced by the default ones" }, async () => {
	for (const content of ["{}", "[1, 2]", "5", '{"name": "something else"}']) {
		const t = await startPlugin({}, { data: oldSettings() });
		await importFile(t, content);
		assert.equal(stored(t).data?.boardConfigs[1].name, "Mein Board", content);
	}
});
