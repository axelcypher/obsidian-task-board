// Run: npm test  (node --experimental-strip-types --test)
// Start of the plugin, its settings file, and the changes of this fork in main.ts: own plugin folder and
// board folder filters that follow a renamed folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DATA_JSON, PLUGIN_DIR, settle, src, startPlugin } from "./helpers/plugin.ts";
import { App } from "./helpers/obsidian.ts";

type Started = Awaited<ReturnType<typeof startPlugin>>;
const stored = (t: Started) => JSON.parse(t.text(DATA_JSON)!);

test("the first start creates settings with the default boards", async () => {
	const app = new App();
	app.vault.data.set(DATA_JSON, "{}");
	const t = await startPlugin({}, { app });
	assert.deepEqual(stored(t).data.boardConfigs.map((board: any) => board.name), ["Time Based Workflow", "Tag Based Workflow", "Status Based Workflow"]);
	assert.deepEqual(t.errors, []);
});

test("own settings survive a restart", async () => {
	const app = new App();
	const first = await startPlugin({}, { app, configure: (s) => Object.assign(s, { defaultStartTime: "07:00", archivedTasksFilePath: "Büro/Archiv.md" }) });
	const board = first.plugin.settings.data.boardConfigs[1];
	Object.assign(board, { name: "Mein Board", folderFilter: { mode: "custom", include: ["Büro/"], exclude: ["/Alt/i"] } });
	await first.plugin.saveSettings();
	const second = await startPlugin({}, { app });
	assert.deepEqual(second.plugin.settings, first.plugin.settings);
	assert.deepEqual([second.settings.defaultStartTime, second.settings.archivedTasksFilePath], ["07:00", "Büro/Archiv.md"]);
	const { name, folderFilter } = second.plugin.settings.data.boardConfigs[1];
	assert.deepEqual({ name, folderFilter }, { name: "Mein Board", folderFilter: { mode: "custom", include: ["Büro/"], exclude: ["/Alt/i"] } });
});

test("a broken settings file stops the start and is not overwritten", async () => {
	for (const broken of ['{"version": "1.10.13", "data": {"boardConfigs": [', ""]) {
		const app = new App();
		await assert.rejects(startPlugin({}, { app, data: broken }));
		assert.equal(app.vault.data.get(DATA_JSON), broken);
	}
});

test("the task cache lies in the folder of this plugin, a broken one is rebuilt", async () => {
	const app = new App();
	const cache = `${PLUGIN_DIR}/tasks.json`;
	app.vault.data.set(cache, '{"Pending": {"a.md"');
	const t = await startPlugin({ "a.md": "- [ ] A\n" }, { app });
	assert.equal(JSON.parse(t.text(cache)!).Pending["a.md"][0].title, "- [ ] A");
	assert.deepEqual([...app.vault.data.keys()].filter((path) => path.startsWith(".obsidian/")).sort(), [DATA_JSON, cache].sort());
});

test("saving the boards keeps all other settings and redraws the board", async () => {
	const t = await startPlugin({}, { configure: (s) => (s.defaultStartTime = "07:00") });
	const before = stored(t);
	const boards = structuredClone(before.data.boardConfigs).reverse();
	let redrawn = 0;
	const count = () => void redrawn++;
	src.eventEmitter.on("REFRESH_BOARD", count);
	await src.handleUpdateBoards(t.plugin, boards, () => {});
	src.eventEmitter.off("REFRESH_BOARD", count);
	assert.deepEqual(stored(t), { ...before, data: { ...before.data, boardConfigs: boards } });
	assert.equal(redrawn, 1);
});

test("board folder filters follow a renamed or moved folder", async () => {
	const t = await startPlugin({ "Work/Büro/a.md": "", "Workshop/b.md": "", "Alt/c.md": "" });
	const filter = (index: number) => stored(t).data.boardConfigs[index].folderFilter;
	const [first, second] = t.plugin.settings.data.boardConfigs;
	first.folderFilter = { mode: "custom", include: ["Work/", "Workshop/"], exclude: ["Work/Büro/", "/^Work\\//"] };
	second.folderFilter = { mode: "inherit", include: ["Alt/"], exclude: [] };
	await t.plugin.saveSettings();

	await t.vault.rename(t.vault.getAbstractFileByPath("Work")!, "Alt/Arbeit 2026");
	await settle();
	assert.deepEqual(filter(0), { mode: "custom", include: ["Alt/Arbeit 2026/", "Workshop/"], exclude: ["Alt/Arbeit 2026/Büro/", "/^Work\\//"] });
	assert.deepEqual(filter(1), { mode: "inherit", include: ["Alt/"], exclude: [] });
});

test("a renamed folder that no board uses does not touch the settings", async () => {
	const t = await startPlugin({ "Work/a.md": "", "Other/b.md": "" });
	t.plugin.settings.data.boardConfigs[0].folderFilter = { mode: "custom", include: ["Other/"], exclude: [] };
	await t.plugin.saveSettings();
	const written: string[] = [];
	t.vault.failOn = (op, path) => {
		if (op === "write") written.push(path);
		return false;
	};
	await t.vault.rename(t.vault.getAbstractFileByPath("Work")!, "Work 2");
	await settle();
	assert.deepEqual(stored(t).data.boardConfigs[0].folderFilter.include, ["Other/"]);
	assert.ok(!written.includes(DATA_JSON), String(written));
});
