// Run: npm test  (node --experimental-strip-types --test)
// Write path of inline tasks: a note is scanned, one task is changed, and the whole file is compared.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DATA_JSON, clickNotice, lastModal, settle, src, startPlugin } from "./helpers/plugin.ts";
import { Modal } from "./helpers/obsidian.ts";

const { archiveTask, addTaskInNote, deleteTaskFromFile, updateTaskInFile } = src.taskLine;
const { handleCheckboxChange } = src.taskEvents;

/** Indentation settings of Obsidian and the string they stand for. */
const INDENTS: [string, Record<string, unknown>][] = [
	["\t", { useTab: true }],
	["  ", { useTab: false, tabSize: 2 }],
	["    ", { useTab: false, tabSize: 4 }],
];

const RICH_NOTE = `---
aliases: [Einkauf]
---
# Übung

A line with - [ ] in the middle
- [ ] Buy milk #home 📅 2026-12-31 [[Rezept für Brötchen|Recipe]] $1 $& \\1
	- [ ] oat, not cow
	- plain sub-item
- [ ] Buy bread
> [!todo] Callout
> - [ ] In a callout
> 	- [ ] Sub in a callout

> - [ ] In a quote

\`\`\`js
const list = "- [ ] not a task";
\`\`\`
* [ ] Star bullet
+ [ ] Plus bullet
1. [ ] Numbered
last line`;

test("a checkbox click changes one character of the note", async () => {
	for (const title of ["Buy milk", "Buy bread", "In a callout", "In a quote", "Star bullet", "Plus bullet", "Numbered"]) {
		const t = await startPlugin({ "Übung $1.md": RICH_NOTE });
		handleCheckboxChange(t.plugin, t.task(title));
		await settle();
		assert.equal(t.text("Übung $1.md"), RICH_NOTE.replace(`[ ] ${title}`, `[x] ${title}`));
		assert.deepEqual(t.errors, []);
	}
});

test("of identical tasks the clicked one changes", async () => {
	const block = "- [ ] Call Bob\n\t- [ ] about the invoice\n";
	for (const nth of [0, 1, 2]) {
		const blocks = [block, block, block];
		const t = await startPlugin({ "a.md": `# Calls\n${blocks.join("")}` });
		handleCheckboxChange(t.plugin, t.task("Call Bob", nth));
		await settle();
		blocks[nth] = block.replace("[ ] Call", "[x] Call");
		assert.equal(t.text("a.md"), `# Calls\n${blocks.join("")}`);
	}
});

test("sub-items stay with their task: tab, two and four spaces", async () => {
	for (const [indent, vaultConfig] of INDENTS) {
		const task = `- [ ] Parent\n${indent}- [ ] Child\n${indent}${indent}- [ ] Grandchild\n${indent}- plain\n`;
		const note = `intro\n${task}- [ ] Next\n`;
		const label = JSON.stringify(indent);

		let t = await startPlugin({ "a.md": note }, { vaultConfig });
		assert.equal(t.tasks().length, 2, label);
		handleCheckboxChange(t.plugin, t.task("Parent"));
		await settle();
		assert.equal(t.text("a.md"), note.replace("[ ] Parent", "[x] Parent"), label);

		t = await startPlugin({ "a.md": note }, { vaultConfig });
		await deleteTaskFromFile(t.plugin, t.task("Parent"));
		assert.equal(t.text("a.md"), "intro\n- [ ] Next\n", label);

		t = await startPlugin({ "a.md": note, "Archive.md": "" }, { vaultConfig, configure: (s) => (s.archivedTasksFilePath = "Archive.md") });
		await archiveTask(t.plugin, t.task("Parent"));
		assert.equal(t.text("a.md"), "intro\n- [ ] Next\n", label);
		assert.ok(t.text("Archive.md")!.includes(`\n${task}`), label);
	}
});

test("deleting a task leaves its neighbours alone", async () => {
	const note = "intro\n- [ ] One\n\nbetween\n- [x] Two\n\t- sub\nafter\n\n- [ ] Three\n";
	for (const [title, block] of [
		["One", "- [ ] One\n"],
		["Two", "- [x] Two\n\t- sub\n"],
		["Three", "- [ ] Three\n"],
	]) {
		const t = await startPlugin({ "a.md": note });
		assert.equal(await deleteTaskFromFile(t.plugin, t.task(title)), true);
		assert.equal(t.text("a.md"), note.replace(block, ""), title);
	}
});

test("deleting a nested task takes its sub-items along", async () => {
	const t = await startPlugin({ "a.md": "- Project\n\t- [ ] Task\n\t\t- [ ] Sub\n\t- [ ] Next\n" });
	await deleteTaskFromFile(t.plugin, t.task("Task"));
	assert.equal(t.text("a.md"), "- Project\n\t- [ ] Next\n");
});

test("changing a task in the first line adds nothing to the note", async () => {
	const t = await startPlugin({ "a.md": "- [ ] One\n- [ ] Two\n" });
	handleCheckboxChange(t.plugin, t.task("One"));
	await settle();
	assert.equal(t.text("a.md"), "- [x] One\n- [ ] Two\n");
});

test("a task in the first line is removed completely, an empty first line stays", async () => {
	for (const [note, title, after] of [
		["- [ ] One\n\t- sub\n- [ ] Two\n", "One", "- [ ] Two\n"],
		["- [ ] One\n\ntext", "One", "\ntext\n"],
		["- [ ] One\n", "One", ""],
		["\n- [ ] One\ntext\n", "One", "\ntext\n"],
	]) {
		const t = await startPlugin({ "a.md": note });
		await deleteTaskFromFile(t.plugin, t.task(title));
		assert.equal(t.text("a.md"), after, JSON.stringify(note));
	}
	const t = await startPlugin({ "a.md": "\n- [ ] One\n" });
	handleCheckboxChange(t.plugin, t.task("One"));
	await settle();
	assert.equal(t.text("a.md"), "\n- [x] One\n");
});

test("Windows line endings of the other lines survive", async () => {
	const t = await startPlugin({ "a.md": "intro\r\n- [ ] One\r\n\t- [ ] Sub\r\n- [ ] Two\r\nend\r\n" });
	handleCheckboxChange(t.plugin, t.task("One"));
	await settle();
	const lines = t.text("a.md")!.split("\n");
	assert.deepEqual(
		lines.map((line) => line.trimEnd()),
		["intro", "- [x] One", "\t- [ ] Sub", "- [ ] Two", "end", ""],
	);
	assert.deepEqual([lines[0], lines[3], lines[4]], ["intro\r", "- [ ] Two\r", "end\r"]);
});

test("a last line without line break is changed completely", async () => {
	for (const last of ["- [ ] Last", "- [ ] Last\n\t- [ ] Sub"]) {
		const t = await startPlugin({ "a.md": `intro\n${last}` });
		handleCheckboxChange(t.plugin, t.task("Last"));
		await settle();
		assert.equal(t.text("a.md")!.trimEnd(), `intro\n${last.replace("[ ] Last", "[x] Last")}`);
	}
});

// --- the note changed since the last scan -----------------------------------------------------------

const other = (t: { vault: any }, text: string) => t.vault.modify(t.vault.getFileByPath("a.md"), text);

test("a task that has moved is not mistaken for the one now in its place", async () => {
	for (const note of [
		"- [ ] New first task\nintro\n- [ ] Buy milk\n- [ ] Other\n", // position now holds a different task
		"intro\nplain text\n- [ ] Buy milk\n- [ ] Other\n", // ... plain text
		"intro\n", // ... nothing at all
	]) {
		for (const act of [handleCheckboxChange, deleteTaskFromFile]) {
			const t = await startPlugin({ "a.md": "intro\n- [ ] Buy milk\n- [ ] Other\n" });
			const task = t.task("Other");
			await other(t, note);
			await act(t.plugin, task);
			await settle();
			assert.equal(t.text("a.md"), note);
		}
	}
});

test("a sub-item added since the last scan survives", async () => {
	for (const [title, rest] of [
		["Parent", "- [x] Parent\n\t- [ ] Old\n\t- [ ] New\n"],
		["Single", "- [x] Single\n\t- [ ] New\n"],
	]) {
		const note = rest.replace("[x]", "[ ]");
		const t = await startPlugin({ "a.md": `intro\n${note.replace("\t- [ ] New\n", "")}` });
		const task = t.task(title);
		await other(t, `intro\n${note}`);
		handleCheckboxChange(t.plugin, task);
		await settle();
		assert.equal(t.text("a.md"), `intro\n${rest}`);
	}
});

test("a note deleted since the last scan is not created again", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] Buy milk\n" });
	const task = t.task("Buy milk");
	await t.vault.trash(t.vault.getFileByPath("a.md")!, true);
	handleCheckboxChange(t.plugin, task);
	await settle();
	assert.equal(t.text("a.md"), undefined);
	assert.match(t.errors[0], /^76: /);
});

/** The task text has been edited in the note since the last scan, then its checkbox is clicked on the board. */
async function conflict() {
	const t = await startPlugin({ "a.md": "intro\n- [ ] Buy milk\n- [ ] Other\n" });
	const task = t.task("Buy milk");
	await other(t, "intro\n- [ ] Buy oats\n- [ ] Other\n");
	handleCheckboxChange(t.plugin, task);
	await settle();
	return t;
}

test("an edited task is only overwritten after asking", async () => {
	let t = await conflict();
	assert.equal(t.text("a.md"), "intro\n- [ ] Buy oats\n- [ ] Other\n");
	clickNotice("Show conflicts");
	lastModal().onSelect("new"); // the version in the note
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [ ] Buy oats\n- [ ] Other\n");

	t = await conflict();
	clickNotice("Show conflicts");
	lastModal().onSelect("old"); // the version from the board
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [x] Buy milk\n- [ ] Other\n");
});

test("what is written while the conflict question is open survives the answer", async () => {
	const t = await conflict();
	await other(t, "intro\n- [ ] Buy oats\n- [ ] Other\n\nWritten while the notice was open\n");
	clickNotice("Show conflicts");
	lastModal().onSelect("old");
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [x] Buy milk\n- [ ] Other\n\nWritten while the notice was open\n");
});

test("a task changed again while the conflict question is open is asked about again", async () => {
	const t = await conflict();
	await other(t, "intro\n- [ ] Buy rice\n- [ ] Other\n");
	for (const expected of ["intro\n- [ ] Buy rice\n- [ ] Other\n", "intro\n- [x] Buy milk\n- [ ] Other\n"]) {
		clickNotice("Show conflicts");
		lastModal().onSelect("old");
		await settle();
		assert.equal(t.text("a.md"), expected);
	}
});

test("a task that has moved while the conflict question is open is not overwritten", async () => {
	const t = await conflict();
	const note = "intro\nplain text\n- [ ] Buy oats\n- [ ] Other\n";
	await other(t, note);
	clickNotice("Show conflicts");
	lastModal().onSelect("old");
	await settle();
	assert.equal(t.text("a.md"), note);
	assert.match(t.errors[0], /^62: /);
});

test("text appended to the task since the last scan is not torn off", async () => {
	for (const act of [handleCheckboxChange, deleteTaskFromFile]) {
		const t = await startPlugin({ "a.md": "intro\n- [ ] Buy milk\n- [ ] Other\n" });
		const task = t.task("Buy milk");
		await other(t, "intro\n- [ ] Buy milk and eggs\n- [ ] Other\n");
		await act(t.plugin, task);
		await settle();
		// Either the plugin asks first or it treats the line as a whole.
		assert.ok(
			[
				"intro\n- [ ] Buy milk and eggs\n- [ ] Other\n",
				"intro\n- [x] Buy milk and eggs\n- [ ] Other\n",
				"intro\n- [x] Buy milk\n- [ ] Other\n",
				"intro\n- [ ] Other\n",
			].includes(t.text("a.md")!),
			JSON.stringify(t.text("a.md")),
		);
	}
});

test("a task shortened since the last scan does not damage the next line", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] Buy milk  \n- [ ] Other\n" });
	const task = t.task("Buy milk");
	await other(t, "intro\n- [ ] Buy milk\n- [ ] Other\n"); // only the trailing blanks are gone
	handleCheckboxChange(t.plugin, task);
	await settle();
	assert.equal(t.text("a.md")!.split("\n")[2], "- [ ] Other");
});

test("without the safeguard an edited task is overwritten, but never a line that is no task", async () => {
	for (const [note, after] of [
		["intro\n- [ ] Buy oats\n- [ ] Other\n", "intro\n- [x] Buy milk\n- [ ] Other\n"],
		["intro\nplain text\n- [ ] Other\n", "intro\nplain text\n- [ ] Other\n"],
	]) {
		const t = await startPlugin({ "a.md": "intro\n- [ ] Buy milk\n- [ ] Other\n" }, { configure: (s) => (s.safeGuardFeature = false) });
		const task = t.task("Buy milk");
		await other(t, note);
		handleCheckboxChange(t.plugin, task);
		await settle();
		assert.equal(t.text("a.md"), after);
	}
});

// --- repeated and simultaneous changes --------------------------------------------------------------

test("clicking the same card twice changes the task once", async () => {
	for (const pause of [settle, async () => {}]) {
		const t = await startPlugin({ "a.md": "intro\n- [ ] One\n- [ ] Two\n" });
		const card = t.task("One");
		handleCheckboxChange(t.plugin, card);
		await pause();
		handleCheckboxChange(t.plugin, card);
		await settle();
		assert.equal(t.text("a.md"), "intro\n- [x] One\n- [ ] Two\n");
	}
});

test("two tasks of one note changed right after each other are both changed", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] One\n- [ ] Two\n" });
	handleCheckboxChange(t.plugin, t.task("One"));
	handleCheckboxChange(t.plugin, t.task("Two"));
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [x] One\n- [x] Two\n");
});

test("tasks deleted right after each other take no other line along", async () => {
	const note = "intro\n- [ ] One\n\t- sub\n- [ ] Two\n- [ ] Three\n- [ ] Four\n";
	for (const safeGuardFeature of [true, false]) {
		for (const order of [["One", "Two"], ["Two", "One"], ["One", "One"], ["One", "Two", "One"]]) {
			const t = await startPlugin({ "a.md": note }, { configure: (s) => (s.safeGuardFeature = safeGuardFeature) });
			await Promise.all(order.map((title) => t.task(title)).map((task) => deleteTaskFromFile(t.plugin, task)));
			const left = order.includes("Two") ? "" : "- [ ] Two\n";
			assert.equal(t.text("a.md"), `intro\n${left}- [ ] Three\n- [ ] Four\n`, `${order} ${safeGuardFeature}`);
			assert.deepEqual(t.errors, []);
		}
	}
});

test("a task deleted while it is being changed does not cost the next one", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] One\n- [ ] Two\n" }, { configure: (s) => (s.safeGuardFeature = false) });
	const task = t.task("One");
	await Promise.all([deleteTaskFromFile(t.plugin, task), updateTaskInFile(t.plugin, { ...task, status: "x" }, task)]);
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [ ] Two\n");
	assert.match(t.errors[0], /^62: /);
});

test("a change that could not be written does not move the next one", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] One\n- [ ] Two\n" }, { configure: (s) => (s.safeGuardFeature = false) });
	const tasks = [t.task("One"), t.task("Two")];
	let writes = 0;
	t.vault.failOn = (op) => op === "modify" && ++writes === 1;
	await Promise.all(tasks.map((task) => deleteTaskFromFile(t.plugin, task)));
	assert.equal(t.text("a.md"), "intro\n- [ ] One\n");
});

test("a note that cannot be read or written stays as it is and the error is reported", async () => {
	const note = "intro\n- [ ] One\n\t- [ ] Sub\n";
	for (const [broken, id] of [
		["read", "76"],
		["modify", "77"],
	]) {
		for (const act of [handleCheckboxChange, deleteTaskFromFile, archiveTask]) {
			const t = await startPlugin({ "a.md": note });
			const task = t.task("One");
			t.vault.failOn = (op) => op === broken;
			await act(t.plugin, task);
			await settle();
			assert.equal(t.text("a.md"), note);
			assert.ok(t.errors.some((error) => error.startsWith(`${id}: `)), JSON.stringify(t.errors));
		}
	}
});

// --- archiving --------------------------------------------------------------------------------------

const archiveTo = (path: string) => ({ configure: (s: any) => (s.archivedTasksFilePath = path) });

test("archiving moves the task to the top of the archive file", async () => {
	const t = await startPlugin(
		{ "a.md": "intro\n- [ ] Done $& deal\n\t- [ ] Sub\n- [ ] Other\n", "Archive.md": "> Archived earlier\n- [x] Old\n" },
		archiveTo("Archive.md"),
	);
	await archiveTask(t.plugin, t.task("Done"));
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [ ] Other\n");
	assert.match(t.text("Archive.md")!, /^> Archived at .+\n- \[ \] Done \$& deal\n\t- \[ \] Sub\n\n> Archived earlier\n- \[x\] Old\n$/);
	assert.deepEqual(t.tasks().map((task) => task.title), ["- [ ] Other"]);
	assert.deepEqual(t.errors, []);
});

test("tasks archived right after each other all reach the archive", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] One\n- [ ] Two\n- [ ] Three\n", "Archive.md": "old\n" }, archiveTo("Archive.md"));
	await Promise.all([t.task("One"), t.task("Two")].map((task) => archiveTask(t.plugin, task)));
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [ ] Three\n");
	for (const text of ["- [ ] One\n", "- [ ] Two\n", "old\n"]) assert.ok(t.text("Archive.md")!.includes(text), text);
});

test("a missing archive file is created together with its folders", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] Done\n" }, archiveTo("Meta/Alte Aufgaben/Archiv.md"));
	await archiveTask(t.plugin, t.task("Done"));
	assert.equal(t.text("a.md"), "intro\n");
	assert.match(t.text("Meta/Alte Aufgaben/Archiv.md")!, /^> Archived at .+\n- \[ \] Done\n/);
});

test("a task is only removed once it is in the archive", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] Done\n", "Archive.md": "old\n" }, archiveTo("Archive.md"));
	const task = t.task("Done");
	t.vault.failOn = (op, path) => op === "modify" && path === "Archive.md";
	await archiveTask(t.plugin, task);
	await settle();
	assert.equal(t.text("Archive.md"), "old\n");
	assert.equal(t.text("a.md"), "intro\n- [ ] Done\n");
});

test("an archive file that cannot be read keeps its content", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] Done\n", "Archive.md": "> Archived earlier\n- [x] Old\n" }, archiveTo("Archive.md"));
	const task = t.task("Done");
	t.vault.failOn = (op, path) => op === "read" && path === "Archive.md";
	await archiveTask(t.plugin, task);
	await settle();
	assert.ok(t.text("Archive.md")!.includes("- [x] Old"), JSON.stringify(t.text("Archive.md")));
});

test("without an archive file the task is commented out in place", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] Done\n- [ ] Other\n" });
	await archiveTask(t.plugin, t.task("Done"));
	await settle();
	assert.equal(t.text("a.md"), "intro\n%%- [ ] Done%%\n- [ ] Other\n");
	assert.deepEqual(t.tasks().map((task) => task.title), ["- [ ] Other"]);
});

test("a commented out task leaves the board together with its sub-items", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] Done\n\t- [ ] Sub\n- [ ] Other\n" });
	await archiveTask(t.plugin, t.task("Done"));
	await settle();
	assert.equal(t.text("a.md"), "intro\n%%- [ ] Done\n\t- [ ] Sub%%\n- [ ] Other\n");
	assert.deepEqual(t.tasks().map((task) => task.title), ["- [ ] Other"]);
});

// --- new tasks --------------------------------------------------------------------------------------

const newTask = (t: { task: (text: string) => any }, filePath: string) => ({ ...t.task("Template"), title: "- [ ] New", body: ["\t- [ ] Sub"], filePath });

test("a new task goes to the end of the note or below the cursor", async () => {
	const note = "- [ ] Template\n\nend";
	let t = await startPlugin({ "a.md": note });
	await addTaskInNote(t.plugin, newTask(t, "a.md"), false);
	assert.equal(t.text("a.md"), `${note}\n\n- [ ] New\n\t- [ ] Sub`);

	t = await startPlugin({ "a.md": note });
	await addTaskInNote(t.plugin, newTask(t, "a.md"), true, { line: 1, ch: 0 });
	assert.equal(t.text("a.md"), "- [ ] Template\n- [ ] New\n\t- [ ] Sub\n\nend");
});

test("a new task creates the note and the folder it belongs to", async () => {
	const t = await startPlugin({ "a.md": "- [ ] Template\n" });
	await addTaskInNote(t.plugin, newTask(t, "Inbox/2026 Dezember/Aufgaben"), false);
	assert.equal(t.text("Inbox/2026 Dezember/Aufgaben.md")!.trim(), "- [ ] New\n\t- [ ] Sub");
	assert.deepEqual(t.errors, []);
});

test("a new task never replaces a note that cannot be read", async () => {
	const t = await startPlugin({ "a.md": "- [ ] Template\n", "b.md": "important\n" });
	t.vault.failOn = (op) => op === "read";
	await addTaskInNote(t.plugin, newTask(t, "b.md"), false);
	assert.equal(t.text("b.md"), "important\n");
	assert.match(t.errors[0], /^76: /);
});

// --- unique ids -------------------------------------------------------------------------------------

test("a changed task gets one unique id, and used ids are remembered", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] One\n- [ ] Two\n" }, { configure: (s) => ((s.autoAddUniqueID = true), (s.uniqueIdCounter = 41)) });
	for (const title of ["One", "Two", "One"]) {
		handleCheckboxChange(t.plugin, t.task(title));
		await settle();
	}
	assert.deepEqual(
		t.text("a.md")!.split("\n").map((line) => line.trimEnd()),
		["intro", "- [ ] One 🆔 42", "- [x] Two 🆔 43", ""],
	);
	assert.equal(JSON.parse(t.text(DATA_JSON)!).data.globalSettings.uniqueIdCounter, 43);
	assert.equal(Modal.opened.length, 0);
});
