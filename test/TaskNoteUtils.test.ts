// Run: npm test  (node --experimental-strip-types --test)
// Task notes: the whole note is the task, its properties live in the frontmatter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastModal, settle, src, startPlugin } from "./helpers/plugin.ts";

const { formatTaskNoteContent, updateFrontmatterInMarkdownFile } = src.taskNote;
const { handleTaskNoteBodyChange, handleTaskNoteStatusChange } = src.noteEvents;
const events = src.userEvents;

const PATH = "Projekte/Büro Umzug.md";
const BODY = "\n# Umzug\n\n- [ ] Kartons\n\t* [ ] klein\n- [ ] Kartons für Bücher\n\n---\nText with status: Todo\n";
const PROPERTIES = `title: Umzug
tags: [taskNote, büro]
status: Todo
aliases: [Relocation]
costs: 1200.5
due-date: 2026-12-31
start-date: 2026-12-01
scheduled-date: 2026-12-15
created-date: 2026-11-30
time: 10:00 - 11:00
reminder: 2026-12-31T09:00
priority: low
id: "12"
`;

const start = (properties = PROPERTIES, body = BODY) => startPlugin({ [PATH]: `---\n${properties}---\n${body}` });
type Started = Awaited<ReturnType<typeof start>>;
const note = (t: Started) => t.tasks()[0];
const frontmatter = (t: Started) => t.app.metadataCache.getFileCache(t.vault.getFileByPath(PATH)!).frontmatter;
const body = (t: Started) => t.text(PATH)!.replace(/^---\n[\s\S]*?\n---\n/, "");

test("changing one property leaves the other properties and the text alone", async () => {
	for (const [change, expected] of [
		[(p: any, task: any) => events.updateTaskItemPriority(p, task, task, 1), { priority: "highest" }],
		[(p: any, task: any) => events.updateTaskItemDate(p, task, task, "due", "2028-02-29"), { "due-date": "2028-02-29" }],
		[(p: any, task: any) => events.updateTaskItemDate(p, task, task, "startDate", "2027-01-01"), { "start-date": "2027-01-01" }],
		[(p: any, task: any) => events.updateTaskItemDate(p, task, task, "scheduledDate", "2027-01-01"), { "scheduled-date": "2027-01-01" }],
		[(p: any, task: any) => events.updateTaskItemReminder(p, task, task, "2027-01-01T08:00"), { reminder: "2027-01-01T08:00" }],
		[(p: any, task: any) => events.updateTaskItemTags(p, task, task, ["#taskNote", "#home"]), { tags: ["taskNote", "home"] }],
		[(p: any, task: any) => events.updateTaskItemStatus(p, task, task, "/"), { status: "In Progress" }],
		[handleTaskNoteStatusChange, { status: "Done", completion: "2026-12-24" }],
	] as const) {
		const t = await start();
		const before = frontmatter(t);
		change(t.plugin, note(t));
		await settle();
		assert.deepEqual(frontmatter(t), { ...before, ...expected });
		assert.equal(body(t), BODY);
		assert.deepEqual(t.errors, []);
	}
});

test("removing a value removes its property and nothing else", async () => {
	for (const [field, key] of [
		["due", "due-date"],
		["startDate", "start-date"],
		["scheduledDate", "scheduled-date"],
		["createdDate", "created-date"],
		["time", "time"],
		["reminder", "reminder"],
		["priority", "priority"],
	]) {
		const t = await start();
		const { [key]: removed, ...rest } = frontmatter(t);
		assert.ok(removed, key);
		await updateFrontmatterInMarkdownFile(t.plugin, { ...note(t), [field]: "" });
		assert.deepEqual(frontmatter(t), rest);
		assert.equal(body(t), BODY);
	}
});

test("reopening a task note removes the completion date", async () => {
	const t = await start();
	const before = frontmatter(t);
	for (const expected of [{ ...before, status: "Done", completion: "2026-12-24" }, before]) {
		await handleTaskNoteStatusChange(t.plugin, note(t));
		await settle();
		assert.deepEqual(frontmatter(t), expected);
	}
});

test("dependencies of a task note survive other changes", async () => {
	const t = await start(`${PROPERTIES}depends-on: ["7", "8"]\n`);
	events.updateTaskItemPriority(t.plugin, note(t), note(t), 1);
	await settle();
	assert.deepEqual(frontmatter(t)["depends-on"], ["7", "8"]);
	assert.deepEqual(note(t).dependsOn, ["7", "8"]);
});

test("a single dependency entered by hand survives as well", async () => {
	for (const value of ["7", '"7"', "[7]"]) {
		const t = await start(`${PROPERTIES}depends-on: ${value}\n`);
		events.updateTaskItemPriority(t.plugin, note(t), note(t), 1);
		await settle();
		assert.deepEqual(frontmatter(t)["depends-on"], ["7"]);
	}
});

test("the completion date is the day the task was done", async () => {
	const t = await start("title: Umzug\ntags: [taskNote]\nstatus: Done\ncompletion: 2026-12-01\n");
	events.updateTaskItemPriority(t.plugin, note(t), note(t), 1);
	await settle();
	assert.equal(frontmatter(t).completion, "2026-12-01");
});

test("status and title the plugin does not understand are kept", async () => {
	const t = await start("title: 2026\ntags: [taskNote]\nstatus: Waiting\n");
	events.updateTaskItemPriority(t.plugin, note(t), note(t), 1);
	await settle();
	assert.deepEqual([frontmatter(t).title, frontmatter(t).status], [2026, "Waiting"]);
});

test("values that could not be read are kept, but can be replaced", async () => {
	const t = await start("title: Umzug\ntags: [taskNote]\nstatus: Todo\npriority: 3\ndue-date: 2026\nid: 12\n");
	assert.equal(note(t).id, "12");
	events.updateTaskItemDate(t.plugin, note(t), note(t), "startDate", "2027-01-01");
	await settle();
	assert.deepEqual([frontmatter(t).priority, frontmatter(t)["due-date"], frontmatter(t).id], [3, 2026, 12]);
	events.updateTaskItemPriority(t.plugin, note(t), note(t), 1);
	await settle();
	assert.equal(frontmatter(t).priority, "highest");
	const waiting = await start("title: Umzug\ntags: [taskNote]\nstatus: Waiting\n");
	events.updateTaskItemStatus(waiting.plugin, note(waiting), note(waiting), "/");
	await settle();
	assert.equal(frontmatter(waiting).status, "In Progress");
});

test("a note that cannot be written stays as it is", async () => {
	const t = await start();
	const before = t.text(PATH);
	t.vault.failOn = (op) => op === "modify";
	await handleTaskNoteStatusChange(t.plugin, note(t));
	await handleTaskNoteBodyChange(t.plugin, note(t), { ...note(t), body: ["- [x] Kartons"] });
	await assert.rejects(updateFrontmatterInMarkdownFile(t.plugin, { ...note(t), due: "2027-01-01" }));
	await settle();
	assert.equal(t.text(PATH), before);
	for (const id of ["153", "77", "158"]) assert.ok(t.errors.some((error) => error.startsWith(`${id}: `)), id);
});

// --- sub-items in the text ---------------------------------------------------------------------------

/** Ticks one sub-item the way a card does: the new body differs from the cached one in this line. */
async function tick(t: Started, index: number) {
	const task = note(t);
	await handleTaskNoteBodyChange(t.plugin, task, {
		...task,
		body: task.body.map((line: string, i: number) => (i === index ? line.replace("[ ]", "[x]") : line)),
	});
	await settle();
}

test("ticking a sub-item changes this line only", async () => {
	for (const [index, line] of ["- [ ] Kartons\n", "* [ ] klein", "- [ ] Kartons für Bücher"].entries()) {
		const t = await start();
		await tick(t, index);
		assert.equal(body(t), BODY.replace(line, line.replace("[ ]", "[x]")));
		assert.ok(t.text(PATH)!.includes(PROPERTIES));
	}
});

test("of two identical sub-items the ticked one changes", async () => {
	for (const index of [0, 1]) {
		const t = await start(PROPERTIES, "## A\n- [ ] Call\n## B\n- [ ] Call\n");
		await tick(t, index);
		assert.equal(body(t), index === 0 ? "## A\n- [x] Call\n## B\n- [ ] Call\n" : "## A\n- [ ] Call\n## B\n- [x] Call\n");
	}
});

test("a change without a difference leaves the note alone", async () => {
	const t = await start();
	const before = t.text(PATH);
	await handleTaskNoteBodyChange(t.plugin, note(t), { ...note(t) });
	await settle();
	assert.equal(t.text(PATH), before);
});

// --- content of the edit dialog ----------------------------------------------------------------------

test("saving the edit dialog keeps text and own properties", async () => {
	const t = await start();
	const { newContent } = formatTaskNoteContent(t.plugin, { ...note(t), due: "2027-01-31" }, t.text(PATH));
	const before = frontmatter(t);
	await t.vault.modify(t.vault.getFileByPath(PATH)!, newContent);
	assert.deepEqual(frontmatter(t), { ...before, "due-date": "2027-01-31" });
	assert.equal(body(t), BODY);
});

test("the frontmatter is recognised with Windows line endings and at the end of the file", async () => {
	const t = await start("title: Umzug\ntags: [taskNote]\nstatus: Todo\n");
	for (const content of ["---\r\ntitle: Umzug\r\ncosts: 5\r\n---\r\nText\r\n", "---\ntitle: Umzug\ncosts: 5\n---"]) {
		const { newContent } = formatTaskNoteContent(t.plugin, note(t), content);
		assert.equal(newContent.match(/^title:/gm).length, 1, newContent);
		assert.match(newContent, /^costs: 5\r?$/m);
	}
});

// --- deleting and archiving ----------------------------------------------------------------------------

test("deleting a task note moves exactly this note to the trash", async () => {
	const t = await startPlugin({ "a.md": "---\ntitle: A\ntags: [taskNote]\n---\ntext\n", "b.md": "---\ntitle: B\ntags: [taskNote]\n---\n" });
	src.taskEvents.handleDeleteTask(t.plugin, t.task("A"), true);
	lastModal().onConfirm();
	await settle();
	assert.deepEqual([...t.vault.trashed], [["a.md", "---\ntitle: A\ntags: [taskNote]\n---\ntext\n"]]);
	assert.deepEqual(t.tasks().map((task) => task.title), ["B"]);
});

test("archived task notes never replace each other and leave the board", async () => {
	const text = (title: string) => `---\ntitle: ${title}\ntags: [taskNote]\n---\ntext\n`;
	const t = await startPlugin({ "A/Plan.md": text("one"), "B/Plan.md": text("two") });
	for (const title of ["one", "two"]) {
		src.taskEvents.handleDeleteTask(t.plugin, t.task(title), true);
		lastModal().onArchive();
		await settle();
	}
	const archived = t.vault.getFiles().map((file) => file.path);
	assert.equal(archived.length, 2);
	assert.ok(archived.every((path) => path.startsWith("Meta/Task_Board/Archived_Task_Notes/Plan")), String(archived));
	assert.deepEqual(archived.map((path) => t.text(path)), [text("one"), text("two")]);
	assert.deepEqual(t.tasks(), []);
});

test("only the exact tag makes a task note", async () => {
	const { isTaskNotePresentInTags } = src.taskNote;
	assert.equal(isTaskNotePresentInTags("taskNote", ["#home", "#TaskNote"]), true);
	assert.equal(isTaskNotePresentInTags("#taskNote", ["taskNote"]), true);
	assert.equal(isTaskNotePresentInTags("", ["#home", ""]), false);
	const t = await startPlugin({ "a.md": "important\n- [ ] Tidy up #taskNotes\n" });
	const task = t.task("Tidy up");
	src.taskEvents.handleDeleteTask(t.plugin, task, isTaskNotePresentInTags(t.settings.taskNoteIdentifierTag, task.tags));
	lastModal().onConfirm();
	await settle();
	assert.equal(t.text("a.md"), "important\n");
});
