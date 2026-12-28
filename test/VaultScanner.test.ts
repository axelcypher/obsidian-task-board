// Run: npm test  (node --experimental-strip-types --test)
// Reading: what the plugin takes from a note into its cache, and how the cache follows changes of the vault.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLUGIN_DIR, setNow, settle, src, startPlugin } from "./helpers/plugin.ts";
import { App } from "./helpers/obsidian.ts";

type Started = Awaited<ReturnType<typeof startPlugin>>;
const titles = (t: Started) => t.tasks().map((task) => task.title).sort();
const onDisk = (t: Started) => JSON.parse(t.text(`${PLUGIN_DIR}/tasks.json`)!);
const pick = (task: any, keys: string[]) => Object.fromEntries(keys.map((key) => [key, task[key]]));

test("every list marker counts, text that only looks like a task does not", async () => {
	const tasks = ["- [ ] dash", "* [ ] star", "+ [ ] plus", "1. [ ] number", "2) [ ] bracket", "\t- [ ] indented", "> - [ ] quoted", "> > - [ ] twice", "- [ ] ünï ✓"];
	const others = ["- [ ]", "- [ ]   ", "-[ ] no blank", "[ ] no marker", "- [] empty", "- [xx] two", "text - [ ] in the middle", "- [link](a.md)", "# - [ ] heading"];
	const t = await startPlugin({ "a.md": [...others, ...tasks, ""].join("\n\n") });
	assert.deepEqual(titles(t), [...tasks].sort());
});

test("the status symbol decides between open and completed; unknown symbols are left out with their sub-items", async () => {
	const t = await startPlugin({ "a.md": [" ", "<", "?", "/", "x", "X", "-", "R"].map((symbol) => `- [${symbol}] A\n\t- [ ] sub\n`).join("") });
	const symbols = (cache: any) => cache["a.md"].map((task: any) => task.status);
	assert.deepEqual(symbols(t.plugin.vaultScanner.tasksCache.Pending), [" ", "<", "?", "/"]);
	assert.deepEqual(symbols(t.plugin.vaultScanner.tasksCache.Completed), ["x", "X", "-"]);
	assert.deepEqual(new Set(t.tasks().map((task) => task.body.length)), new Set([1]));
});

const PROPERTIES = {
	createdDate: "2026-12-01",
	startDate: "2026-12-02",
	scheduledDate: "2026-12-03",
	due: "2028-02-29",
	completion: "2026-12-05",
	cancelledDate: "2026-12-06",
	time: "09:00-10:30",
	priority: 2,
	legacyId: "12",
	dependsOn: ["7", "8"],
};

test("properties are read in emoji, Dataview and @ form, in any order", async () => {
	const emoji = ["➕ 2026-12-01", "🛫 2026-12-02", "⏳ 2026-12-03", "📅 2028-02-29", "✅ 2026-12-05", "❌ 2026-12-06", "⏰ 09:00-10:30", "⏫", "🆔 12", "⛔ 7,8"];
	const lines = [
		emoji.join(" "),
		emoji.toReversed().join(" text "),
		emoji.map((property) => property.replace(" ", "")).join(" "),
		"[created:: 2026-12-01] [start:: 2026-12-02] [scheduled:: 2026-12-03] [due:: 2028-02-29] [completion:: 2026-12-05] [cancelled:: 2026-12-06] [time:: 09:00-10:30] [priority:: 2] [id:: 12] [dependsOn:: 7, 8]",
		"@created(2026-12-01) @start(2026-12-02) @scheduled(2026-12-03) @due(2028-02-29) @completion(2026-12-05) @cancelled(2026-12-06) @time(09:00-10:30) @priority(2) @id(12) @dependsOn(7, 8)",
	];
	for (const line of lines) {
		const t = await startPlugin({ "a.md": `- [ ] A ${line} #work\n` });
		assert.deepEqual(pick(t.tasks()[0], Object.keys(PROPERTIES)), PROPERTIES, line);
		assert.deepEqual(t.tasks()[0].tags, ["#work"], line);
	}
});

test("a task without properties has empty ones", async () => {
	const t = await startPlugin({ "a.md": "- [ ] Mail to alice@example.test about C# and 50% (due soon) [due] 2026-12-31\n" });
	const task = t.tasks()[0];
	const empty = Object.fromEntries(Object.keys(PROPERTIES).map((key) => [key, ""]));
	assert.deepEqual(pick(task, Object.keys(PROPERTIES)), { ...empty, priority: 0, dependsOn: [] });
	assert.deepEqual([task.tags, task.body, task.reminder], [[], [], ""]);
});

test("tags may be nested and contain umlauts; colours, headings in links and C# are no tags", async () => {
	const t = await startPlugin({ "a.md": '- [ ] #büro A #work/home, <mark style="background: #fff">red</mark> [[Note#Part]] https://example.test/#top C# #a-b_c\n' });
	assert.deepEqual(t.tasks()[0].tags.sort(), ["#a-b_c", "#büro", "#work/home"]);
});

test("the sub-items of a task end at a blank line and at the next line that is not indented", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n\t- [ ] sub\n\t\ttext\n\n\t- [ ] after blank\n- [ ] B\n\t- sub\nend\n> - [ ] C\n> \t- sub\n> text\n" });
	assert.deepEqual(Object.fromEntries(t.tasks().map((task) => [task.title, task.body])), {
		"- [ ] A": ["\t- [ ] sub", "\t\ttext"],
		"\t- [ ] after blank": [],
		"- [ ] B": ["\t- sub"],
		"> - [ ] C": ["> \t- sub"],
	});
});

test("the name of a daily note is the date of its tasks, unless they have one", async () => {
	for (const [universalDate, key] of [["due", "due"], ["startDate", "startDate"], ["scheduledDate", "scheduledDate"]]) {
		const configure = (s: any) => Object.assign(s, { dailyNotesPluginComp: true, universalDate });
		const t = await startPlugin({ "Daily/2026-12-24.md": "- [ ] A\n- [ ] B 📅 2026-12-31 🛫 2026-12-31 ⏳ 2026-12-31\n", "Plan.md": "- [ ] C\n" }, { configure });
		assert.deepEqual(["A", "B", "C"].map((title) => t.task(title)[key]), ["2026-12-24", "2026-12-31", ""], universalDate);
	}
});

test("a task note is read from its frontmatter, its open and completed sub-tasks from the text", async () => {
	const t = await startPlugin({
		"Plan.md": '---\ntitle: Plan Nr. 7\ntags:\n  - "taskNote"\n  - büro\nstatus: In Progress\npriority: high\ndue-date: 2026-12-31\nid: "12"\n---\n# List\n- [ ] one\n\t* [x] two\n- text\n',
		"No status.md": "---\ntags: taskNote\n---\n",
		"Done.md": "---\ntags: [taskNote]\nstatus: Done\n---\n",
		"No task.md": "---\ntags: [task, note]\n---\n",
	});
	assert.deepEqual(pick(t.task("Plan Nr. 7"), ["status", "priority", "due", "legacyId", "body"]), {
		status: "/",
		priority: 2,
		due: "2026-12-31",
		legacyId: "12",
		body: ["- [ ] one", "\t* [x] two"],
	});
	assert.deepEqual(t.task("Plan").tags.map((tag: string) => tag.replace("#", "")), ["taskNote", "büro"]);
	assert.equal(t.task("No status").status, " ");
	const paths = (cache: any) => Object.values<any>(cache).flat().map((task) => task.filePath).sort();
	assert.deepEqual(paths(t.plugin.vaultScanner.tasksCache.Pending), ["No status.md", "Plan.md"]);
	assert.deepEqual(paths(t.plugin.vaultScanner.tasksCache.Completed), ["Done.md"]);
});

test("a note with a similar tag is no task note", async () => {
	const t = await startPlugin({ "a.md": "---\ntags: [taskNotes]\n---\n- [ ] A\n" });
	assert.deepEqual(titles(t), ["- [ ] A"]);
});

test("a changed note replaces its own tasks only, in memory and in tasks.json", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n- [x] B\n", "b.md": "- [ ] C\n" });
	const file = t.vault.getFileByPath("a.md")!;
	const rescan = async (text: string) => {
		await t.vault.modify(file, text);
		t.app.workspaceHandlers.get("active-leaf-change")!();
		await settle();
		assert.deepEqual(onDisk(t).Pending, JSON.parse(JSON.stringify(t.plugin.vaultScanner.tasksCache.Pending)));
		return titles(t);
	};
	assert.deepEqual(await rescan("- [x] A\n- [ ] D\n"), ["- [ ] C", "- [ ] D", "- [x] A"]);
	assert.deepEqual(await rescan("no tasks\n"), ["- [ ] C"]);
	assert.deepEqual(await rescan("- [ ] A\n"), ["- [ ] A", "- [ ] C"]);
});

test("a note that cannot be read keeps its tasks", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n", "b.md": "- [ ] B\n" });
	t.vault.failOn = (op, path) => op === "read" && path === "a.md";
	assert.equal(await t.plugin.vaultScanner.refreshTasksFromFiles(t.vault.getFiles(), false), true);
	assert.deepEqual(titles(t), ["- [ ] A", "- [ ] B"]);
});

test("renamed and moved notes keep their tasks", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n- [x] B\n", "c.md": "- [ ] C\n", "Büro/x.md": "", "Büro 2/d.md": "- [ ] D\n" });
	const paths = () => ["A", "B", "C", "D"].map((title) => t.task(title).filePath);
	await t.vault.rename(t.vault.getFileByPath("a.md")!, "Büro/Notiz 1.md");
	await settle();
	await t.vault.rename(t.vault.getFileByPath("c.md")!, "c 2.md");
	await settle();
	assert.deepEqual(paths(), ["Büro/Notiz 1.md", "Büro/Notiz 1.md", "c 2.md", "Büro 2/d.md"]);
	await t.vault.rename(t.vault.getAbstractFileByPath("Büro")!, "Alt");
	await settle();
	assert.deepEqual(paths(), ["Alt/Notiz 1.md", "Alt/Notiz 1.md", "c 2.md", "Büro 2/d.md"]);
	const entries = Object.entries<any[]>(onDisk(t).Pending).filter(([, tasks]) => tasks.length > 0);
	assert.deepEqual(entries.map(([path]) => path).sort(), ["Alt/Notiz 1.md", "Büro 2/d.md", "c 2.md"]);
});

test("a note moved into the archive folder leaves the board", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n", "Archive/x.md": "" }, { configure: (s) => (s.archivedTBNotesFolderPath = "Archive") });
	await t.vault.rename(t.vault.getFileByPath("a.md")!, "Archive/a.md");
	await settle();
	assert.deepEqual(titles(t), []);
});

test("a note moved into a folder named like the archive folder keeps its card", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n", "Archive 2025/x.md": "" }, { configure: (s) => (s.archivedTBNotesFolderPath = "Archive") });
	await t.vault.rename(t.vault.getFileByPath("a.md")!, "Archive 2025/a.md");
	await settle();
	assert.equal(t.task("A").filePath, "Archive 2025/a.md");
});

test("deleted notes leave the board, new ones appear", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n", "b.md": "- [ ] B\n" });
	await t.vault.trash(t.vault.getFileByPath("a.md")!, true);
	await t.vault.create("c.md", "- [ ] C\n");
	await settle();
	assert.deepEqual(titles(t), ["- [ ] B", "- [ ] C"]);
});

test("the second deleted note leaves the board as well", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n", "b.md": "- [ ] B\n" });
	for (const path of ["a.md", "b.md"]) {
		await t.vault.trash(t.vault.getFileByPath(path)!, true);
		await settle();
	}
	assert.deepEqual(titles(t), []);
});

test("the second new note appears on the board as well", async () => {
	const t = await startPlugin();
	for (const path of ["a.md", "b.md"]) {
		await t.vault.create(path, `- [ ] in ${path}\n`);
		await settle();
	}
	assert.deepEqual(titles(t), ["- [ ] in a.md", "- [ ] in b.md"]);
});

/** Lets a sync client change the vault while Obsidian is closed, then starts the plugin again. */
async function restartAfter(change: (vault: App["vault"]) => Promise<unknown>) {
	setNow("2026-12-24T10:15:30+01:00"); // an earlier test may have moved the clock on
	const app = new App();
	await startPlugin({ "a.md": "- [ ] A\n", "b.md": "- [ ] B\n" }, { app });
	app.vault.handlers.clear();
	setNow("2026-12-25T09:00:00+01:00");
	await change(app.vault);
	setNow("2026-12-25T10:00:00+01:00");
	return startPlugin({}, { app });
}

test("changes made while Obsidian was closed are found at the next start", async () => {
	const t = await restartAfter(async (vault) => {
		await vault.modify(vault.getFileByPath("a.md")!, "- [ ] A changed\n");
		await vault.trash(vault.getFileByPath("b.md")!, true);
	});
	assert.deepEqual(titles(t), ["- [ ] A changed"]);
	assert.equal(onDisk(t).Pending["a.md"][0].title, "- [ ] A changed");
});

test("a changed task is saved even if the last scanned note has none", async () => {
	const t = await restartAfter(async (vault) => {
		await vault.modify(vault.getFileByPath("a.md")!, "- [ ] A changed\n");
		await vault.create("new.md", "text\n");
	});
	assert.equal(onDisk(t).Pending["a.md"][0].title, "- [ ] A changed");
});

test("a note changed during a scan is scanned afterwards", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n", "b.md": "- [ ] B\n" });
	await t.vault.modify(t.vault.getFileByPath("a.md")!, "- [ ] A changed\n");
	t.vault.failOn = (op, path) => {
		if (op !== "read" || path !== "a.md") return false;
		t.vault.failOn = () => false;
		void t.vault.modify(t.vault.getFileByPath("b.md")!, "- [ ] B changed\n");
		return false;
	};
	for (const _ of ["scan", "next scan"]) {
		t.app.workspaceHandlers.get("active-leaf-change")!();
		await settle();
	}
	assert.deepEqual(titles(t), ["- [ ] A changed", "- [ ] B changed"]);
});

test("a note changed again during its own scan is scanned once more", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A\n", "b.md": "- [ ] B\n" });
	await t.vault.modify(t.vault.getFileByPath("a.md")!, "- [ ] A changed\n");
	await t.vault.modify(t.vault.getFileByPath("b.md")!, "- [ ] B changed\n");
	t.vault.failOn = (op, path) => {
		if (op !== "read" || path !== "b.md") return false;
		t.vault.failOn = () => false;
		void t.vault.modify(t.vault.getFileByPath("a.md")!, "- [ ] A changed again\n"); // a.md has been read already
		return false;
	};
	for (const _ of ["scan", "next scan"]) {
		t.app.workspaceHandlers.get("active-leaf-change")!();
		await settle();
	}
	assert.deepEqual(titles(t), ["- [ ] A changed again", "- [ ] B changed"]);
});

test("a stray %% hides no tasks", async () => {
	const t = await startPlugin({ "a.md": "intro\n%%- [ ] Open\n\t- [ ] Sub\n\n%% note\n- [ ] One\n%%- [ ] Archived\n\t- [ ] Sub%%\n- [ ] Two\n" });
	assert.deepEqual(t.tasks().map((task: any) => task.title.trim()), ["- [ ] Sub", "- [ ] One", "- [ ] Two"]);
});
