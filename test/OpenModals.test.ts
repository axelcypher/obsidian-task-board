// Run: npm test  (node --experimental-strip-types --test)
// What the "add" and "edit" dialogs do with the entered task once it is saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastModal, settle, src, startPlugin } from "./helpers/plugin.ts";

const { openAddNewTaskModal, openAddNewTaskNoteModal, openEditTaskModal, openEditTaskNoteModal } = src.openModals;

const NOTE = "---\ntitle: Plan\ntags: [taskNote]\n---\nTyped text\n";
const newNote = { title: "Plan", filePath: "Notizen/Neu/Plan.md", tags: ["#taskNote"], body: [] };

test("the edit dialog replaces the task with its sub-items", async () => {
	const t = await startPlugin({ "a.md": "intro\n- [ ] Old\n\t- [ ] Sub\n- [ ] Next\n" });
	const old = t.task("Old");
	openEditTaskModal(t.plugin, old);
	lastModal().saveTask({ ...old, title: "- [ ] New 📅 2026-12-31", body: ["\t- [ ] Sub", "\t- [ ] Second"], filePath: "ignored.md" }, "");
	await settle();
	assert.equal(t.text("a.md"), "intro\n- [ ] New 📅 2026-12-31\n\t- [ ] Sub\n\t- [ ] Second\n- [ ] Next\n");
	assert.equal(t.task("New").due, "2026-12-31");
});

test("the add dialog appends the task to the chosen note", async () => {
	const t = await startPlugin({ "a.md": "- [ ] Template\n", "Inbox.md": "old\n" });
	openAddNewTaskModal(t.app, t.plugin, t.vault.getFileByPath("Inbox.md"));
	await lastModal().saveTask({ ...t.task("Template"), title: "- [ ] New", filePath: "Inbox.md" }, "");
	await settle();
	assert.equal(t.text("Inbox.md"), "old\n\n\n- [ ] New");
	assert.equal(t.task("New").filePath, "Inbox.md");
});

test("a new task note is stored in its folder and appears on the board", async () => {
	const t = await startPlugin();
	openAddNewTaskNoteModal(t.app, t.plugin);
	await lastModal().saveTask(newNote, "", NOTE);
	await settle();
	assert.equal(t.text("Notizen/Neu/Plan.md"), NOTE);
	assert.equal(t.task("Plan").filePath, "Notizen/Neu/Plan.md");
});

test("a new task note with a name already taken loses neither note", { todo: "BUG TB-8: an empty file is created, the entered text is gone" }, async () => {
	const t = await startPlugin({ "Notizen/Neu/Plan.md": "existing note\n" });
	openAddNewTaskNoteModal(t.app, t.plugin);
	await lastModal().saveTask(newNote, "", NOTE);
	await settle();
	assert.equal(t.text("Notizen/Neu/Plan.md"), "existing note\n");
	assert.ok([...t.vault.data.values()].includes(NOTE), "the entered text is in no file");
});

test("the edit dialog of a task note stores the edited text", async () => {
	const t = await startPlugin({ "Plan.md": NOTE });
	openEditTaskNoteModal(t.plugin, t.task("Plan"));
	await lastModal().saveTask(t.task("Plan"), "", NOTE.replace("Typed", "Edited"));
	await settle();
	assert.equal(t.text("Plan.md"), NOTE.replace("Typed", "Edited"));
});
