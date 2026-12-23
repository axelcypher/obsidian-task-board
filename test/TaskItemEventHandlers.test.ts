// Run: npm test  (node --experimental-strip-types --test)
// Checkbox, sub-items, delete dialog and recurring tasks, down to the text in the note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastModal, settle, src, startPlugin } from "./helpers/plugin.ts";
import { App } from "./helpers/obsidian.ts";

const { createNewInlineTask, handleCheckboxChange, handleDeleteTask, handleSubTasksChange } = src.taskEvents;

test("the checkbox walks through the configured statuses", async () => {
	const t = await startPlugin(
		{ "a.md": "intro\n- [ ] A\n- [?] Unknown next\n" },
		{
			configure: (s) => {
				s.customStatuses = [
					{ symbol: " ", name: "Todo", type: "TODO", nextStatusSymbol: "/" },
					{ symbol: "/", name: "Doing", type: "IN_PROGRESS", nextStatusSymbol: "x" },
					{ symbol: "x", name: "Done", type: "DONE", nextStatusSymbol: " " },
					{ symbol: "?", name: "Review", type: "IN_PROGRESS", nextStatusSymbol: "missing" },
				];
			},
		},
	);
	for (const status of ["/", "x", " "]) {
		handleCheckboxChange(t.plugin, t.task("A"));
		await settle();
		assert.equal(t.text("a.md"), `intro\n- [${status}] A\n- [?] Unknown next\n`);
	}
	handleCheckboxChange(t.plugin, t.task("Unknown"));
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [ ] A\n- [x] Unknown next\n");
});

test("ticking a sub-item leaves the task and the other sub-items alone", async () => {
	for (const marker of ["-", "*", "1."]) {
		const note = `intro\n- [ ] Parent\n\t${marker} [ ] one\n\t\t${marker} [ ] two\n\t- text [ ]\n- [ ] Next\n`;
		const t = await startPlugin({ "a.md": note });
		const task = t.task("Parent");
		handleSubTasksChange(t.plugin, task, { ...task, body: task.body.map((line: string) => line.replace("[ ] two", "[x] two")) });
		await settle();
		assert.equal(t.text("a.md"), note.replace("[ ] two", "[x] two"));
	}
});

test("the delete dialog only acts on the answer", async () => {
	const note = "intro\n- [ ] A\n- [ ] B\n";
	const t = await startPlugin({ "a.md": note });
	handleDeleteTask(t.plugin, t.task("A"), false);
	await settle();
	assert.equal(t.text("a.md"), note);
	lastModal().onConfirm();
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [ ] B\n");

	handleDeleteTask(t.plugin, t.task("B"), false);
	lastModal().onArchive();
	await settle();
	assert.equal(t.text("a.md"), "intro\n%%- [ ] B%%\n");
	assert.deepEqual(t.tasks(), []);
});

test("a new task appears on the board", async () => {
	const t = await startPlugin({ "a.md": "- [ ] Template\n" });
	await createNewInlineTask(t.plugin, { ...t.task("Template"), title: "- [ ] New 📅 2026-12-31", body: ["\t- [ ] Sub"] });
	await settle();
	assert.equal(t.text("a.md"), "- [ ] Template\n\n\n- [ ] New 📅 2026-12-31\n\t- [ ] Sub");
	assert.equal(t.task("New").due, "2026-12-31");
});

// --- recurring tasks: the next occurrence comes from the Tasks plugin, only its insertion is tested here ---

const RENT = "- [ ] Pay rent 🔁 every month 📅 2026-12-31";
const NEXT = "- [ ] Pay rent 🔁 every month 📅 2027-01-31";
const DONE = "- [x] Pay rent 🔁 every month 📅 2026-12-31 ✅ 2026-12-24";

/** An app in which the Tasks plugin answers every toggle with `output`. */
function withTasksPlugin(output: string | (() => string)) {
	const app = new App();
	const calls: string[][] = [];
	const executeToggleTaskDoneCommand = (line: string, path: string) => {
		calls.push([line, path]);
		return typeof output === "string" ? output : output();
	};
	app.plugins.plugins["obsidian-tasks-plugin"] = { apiV1: { executeToggleTaskDoneCommand } };
	return { app, calls };
}

test("a recurring task is replaced by its next and its completed occurrence", async () => {
	const { app, calls } = withTasksPlugin(`${NEXT}\n${DONE}`);
	const t = await startPlugin({ "a.md": `intro\n${RENT}\n- [ ] Other\n` }, { app });
	handleCheckboxChange(t.plugin, t.task("rent"));
	await settle();
	assert.equal(t.text("a.md"), `intro\n${NEXT}\n${DONE}\n- [ ] Other\n`);
	assert.deepEqual(calls, [[RENT, "a.md"]]);
	assert.equal(t.task("rent").due, "2027-01-31");
});

test("a single line from the Tasks plugin replaces the task and keeps its sub-items", async () => {
	// The recurrence has ended, or completed occurrences are deleted (🏁 delete).
	for (const line of [DONE, NEXT]) {
		const t = await startPlugin({ "a.md": `intro\n${RENT}\n\t- [ ] Transfer\n- [ ] Other\n` }, withTasksPlugin(line));
		handleCheckboxChange(t.plugin, t.task("rent"));
		await settle();
		assert.equal(t.text("a.md"), `intro\n${line}\n\t- [ ] Transfer\n- [ ] Other\n`);
	}
});

test("the next occurrence of a recurring task keeps the sub-items", { todo: "BUG TB-16: an assignment instead of a comparison skips the branch that copies them" }, async () => {
	const t = await startPlugin({ "a.md": `intro\n${RENT}\n\t- [ ] Transfer\n- [ ] Other\n` }, withTasksPlugin(`${NEXT}\n${DONE}`));
	handleCheckboxChange(t.plugin, t.task("rent"));
	await settle();
	assert.equal(t.text("a.md"), `intro\n${NEXT}\n\t- [ ] Transfer\n${DONE}\n\t- [ ] Transfer\n- [ ] Other\n`);
});

test("a recurring task stays untouched if the Tasks plugin is missing or fails", async () => {
	const note = `intro\n${RENT}\n\t- [ ] Transfer\n`;
	const failing = withTasksPlugin(() => {
		throw new Error("no such command");
	});
	for (const app of [undefined, failing.app]) {
		const t = await startPlugin({ "a.md": note }, { app });
		handleCheckboxChange(t.plugin, t.task("rent"));
		await settle();
		assert.equal(t.text("a.md"), note);
		assert.notEqual(t.errors.length, 0);
	}
});
