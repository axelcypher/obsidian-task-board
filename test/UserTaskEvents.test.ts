// Run: npm test  (node --experimental-strip-types --test)
// The entries of a card's context menu, applied to a note and compared with the whole file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { settle, src, startPlugin } from "./helpers/plugin.ts";
import { App } from "./helpers/obsidian.ts";

const { updateTaskItemDate, updateTaskItemPriority, updateTaskItemReminder, updateTaskItemStatus, updateTaskItemTags } = src.userEvents;

type Change = (plugin: any, task: any) => unknown;
const MENU: [Change, string][] = [
	[(plugin, task) => updateTaskItemStatus(plugin, task, task, "/"), "- [/] Call Bob #a"],
	[(plugin, task) => updateTaskItemPriority(plugin, task, task, 2), "- [ ] Call Bob #a ⏫"],
	[(plugin, task) => updateTaskItemDate(plugin, task, task, "due", "2028-02-29"), "- [ ] Call Bob #a 📅 2028-02-29"],
	[(plugin, task) => updateTaskItemDate(plugin, task, task, "startDate", "2026-12-31"), "- [ ] Call Bob #a 🛫 2026-12-31"],
	[(plugin, task) => updateTaskItemDate(plugin, task, task, "scheduledDate", "2027-01-01"), "- [ ] Call Bob #a ⏳ 2027-01-01"],
	[(plugin, task) => updateTaskItemTags(plugin, task, task, ["#a", "#b"]), "- [ ] Call Bob #a #b"],
	[(plugin, task) => updateTaskItemReminder(plugin, task, task, "2026-10-25T02:30"), "- [ ] Call Bob #a (@2026-10-25 02:30)"],
];

test("every menu entry changes the chosen one of several identical tasks", async () => {
	const block = "- [ ] Call Bob #a\n\t- [ ] Sub\n";
	for (const [change, expected] of MENU) {
		const t = await startPlugin({ "a.md": `intro\n${block}${block}${block}end\n` }, { configure: (s) => (s.notificationService = "reminderPlugin") });
		change(t.plugin, t.task("Call Bob", 1));
		await settle();
		assert.equal(t.text("a.md"), `intro\n${block}${block.replace("- [ ] Call Bob #a", expected)}${block}end\n`);
		assert.deepEqual(t.errors, []);
	}
});

test("the board shows the new values after a change", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] A\n" });
	for (const change of [
		(task: any) => updateTaskItemDate(t.plugin, task, task, "due", "2026-12-31"),
		(task: any) => updateTaskItemPriority(t.plugin, task, task, 1),
		(task: any) => updateTaskItemStatus(t.plugin, task, task, "/"),
	]) {
		change(t.task("A"));
		await settle();
	}
	const task = t.task("A");
	assert.deepEqual([task.due, task.priority, task.status], ["2026-12-31", 1, "/"]);
	updateTaskItemDate(t.plugin, task, task, "due", "");
	await settle();
	assert.equal(t.task("A").due, "");
	assert.equal(t.text("a.md")!.replace(/ +/g, " "), "intro\n- [/] A 🔺\n");
});

test("a status chosen in the menu sets and removes the completion date", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] A\n" }, { configure: (s) => (s.autoAddCompletedDate = true) });
	for (const [status, line] of [
		["x", "- [x] A ✅ 2026-12-24T10:15:30"],
		[" ", "- [ ] A"],
	]) {
		await updateTaskItemStatus(t.plugin, t.task("A"), t.task("A"), status);
		await settle();
		assert.equal(t.text("a.md")!.split("\n")[1].trimEnd(), line);
	}
});

test("a reminder written by the plugin is shown again", async () => {
	for (const notificationService of ["reminderPlugin", "obsiApp"]) {
		const t = await startPlugin({ "a.md": "intro\n- [ ] A 📅 2026-12-31\n" }, { configure: (s) => (s.notificationService = notificationService) });
		updateTaskItemReminder(t.plugin, t.task("A"), t.task("A"), "2026-12-31T09:00");
		await settle();
		assert.equal(t.task("A").reminder.replace(" ", "T"), "2026-12-31T09:00", t.text("a.md"));
	}
});

test("a task bound to its sub-items and dependencies cannot be completed before them", async () => {
	const start = (note: string) => startPlugin({ "a.md": note }, { configure: (s) => (s.boundTaskCompletionToChildTasks = true) });
	for (const [note, allowed] of [
		["intro\n- [ ] A\n\t- [ ] open\n\t- [x] done\n", false],
		["intro\n- [ ] A\n\t- [x] done\n\t- text\n", true],
		["intro\n- [ ] A ⛔ 7\n- [ ] B 🆔 7\n", false],
		["intro\n- [ ] A ⛔ 7\n- [x] B 🆔 7\n", true],
		["intro\n- [ ] A ⛔ 7, 8\n- [x] B 🆔 7\n", false], // 8 is not in the vault
	] as const) {
		const t = await start(note);
		await updateTaskItemStatus(t.plugin, t.task("A"), t.task("A"), "x");
		await settle();
		assert.equal(t.text("a.md"), allowed ? note.replace("- [ ] A", "- [x] A") : note);
	}
});

test("a recurring task is not completed without its next occurrence", async () => {
	const note = "intro\n- [ ] Pay rent 🔁 every month 📅 2026-12-31\n";
	const t = await startPlugin({ "a.md": note });
	await updateTaskItemStatus(t.plugin, t.task("rent"), t.task("rent"), "x");
	await settle();
	assert.equal(t.text("a.md"), note); // as with a click on the checkbox when the Tasks plugin is missing
});

test("completing a recurring task in the menu creates its next occurrence", async () => {
	const app = new App();
	const executeToggleTaskDoneCommand = (line: string) => `${line.replace("2026-12-31", "2027-01-31")}\n${line.replace("[ ]", "[x]")}`;
	app.plugins.plugins["obsidian-tasks-plugin"] = { apiV1: { executeToggleTaskDoneCommand } };
	const rent = "- [ ] Pay rent 🔁 every month 📅 2026-12-31";
	const t = await startPlugin({ "a.md": `intro\n${rent}\n` }, { app });
	await updateTaskItemStatus(t.plugin, t.task("rent"), t.task("rent"), "x");
	await settle();
	assert.equal(t.text("a.md"), `intro\n${rent.replace("2026-12-31", "2027-01-31")}\n${rent.replace("[ ]", "[x]")}\n`);
});
