// Run: npm test  (node --experimental-strip-types --test)
// Which notes and tasks are scanned at all: a task that is filtered out by mistake is missing on every board.
import { test } from "node:test";
import assert from "node:assert/strict";
import { src, startPlugin } from "./helpers/plugin.ts";

const ONLY = 1;
const NOT = 2;

/** Scans the notes with one or more scan filters and returns the titles of the tasks found, sorted. */
async function scanned(notes: Record<string, string>, filters: Record<string, { values: string[]; polarity: number }>) {
	const t = await startPlugin(notes, { configure: (s) => Object.assign(s.scanFilters, filters) });
	return t.tasks().map((task) => task.title.replace("- [ ] ", "")).sort();
}

const FOLDERS = { "root.md": "- [ ] root", "Work/a.md": "- [ ] work", "Work/Sub/b.md": "- [ ] sub", "Workshop/c.md": "- [ ] shop" };

test("a folder filter covers sub-folders, but no folder that only starts with the same name", async () => {
	assert.deepEqual(await scanned(FOLDERS, { folders: { values: ["Work"], polarity: ONLY } }), ["sub", "work"]);
	assert.deepEqual(await scanned(FOLDERS, { folders: { values: ["Work"], polarity: NOT } }), ["root", "shop"]);
	assert.deepEqual(await scanned(FOLDERS, { folders: { values: ["/^work\\/s/i"], polarity: ONLY } }), ["sub"]);
	assert.deepEqual(await scanned(FOLDERS, { folders: { values: [], polarity: ONLY } }), ["root", "shop", "sub", "work"]);
});

test("the folders offered by the filter dialog work as filter", { todo: "BUG TB-31: they end with a slash, which matches no folder: excluded folders are scanned all the same" }, async () => {
	const t = await startPlugin(FOLDERS);
	const work = src.suggestions.getFolderSuggestions(t.app).find((folder: string) => folder.startsWith("Work/"));
	assert.deepEqual(await scanned(FOLDERS, { folders: { values: [work], polarity: NOT } }), ["root", "shop"]);
	assert.deepEqual(await scanned(FOLDERS, { folders: { values: [work], polarity: ONLY } }), ["sub", "work"]);
});

test("a file filter takes full paths and regular expressions", async () => {
	assert.deepEqual(await scanned(FOLDERS, { files: { values: ["Work/a.md"], polarity: ONLY } }), ["work"]);
	assert.deepEqual(await scanned(FOLDERS, { files: { values: ["Work/a.md"], polarity: NOT } }), ["root", "shop", "sub"]);
	assert.deepEqual(await scanned(FOLDERS, { files: { values: ["a.md"], polarity: NOT } }), ["root", "shop", "sub", "work"]);
	assert.deepEqual(await scanned(FOLDERS, { files: { values: ["/\\/[bc]\\.md$/"], polarity: NOT } }), ["root", "work"]);
});

test("a named file overrules the folder it is in", async () => {
	const folders = { values: ["Work"], polarity: NOT };
	assert.deepEqual(await scanned(FOLDERS, { folders, files: { values: ["Work/a.md"], polarity: ONLY } }), ["work"]);
	assert.deepEqual(await scanned(FOLDERS, { folders: { ...folders, polarity: ONLY }, files: { values: ["Work/a.md"], polarity: NOT } }), ["sub"]);
});

test("an invalid regular expression matches nothing and does not stop the scan", async () => {
	for (const type of ["files", "folders"]) {
		assert.deepEqual(await scanned(FOLDERS, { [type]: { values: ["/(/"], polarity: NOT } }), ["root", "shop", "sub", "work"], type);
	}
});

test("tag filters know wildcards and look at every tag of the task", async () => {
	const notes = { "a.md": "- [ ] plain\n- [ ] one #work\n- [ ] two #home #work/office\n- [ ] three #homework\n- [ ] four #Work" };
	const tags = (values: string[], polarity: number) => scanned(notes, { tags: { values, polarity } });
	assert.deepEqual(await tags(["#work"], ONLY), ["four #Work", "one #work"]);
	assert.deepEqual(await tags(["#work"], NOT), ["plain", "three #homework", "two #home #work/office"]);
	assert.deepEqual(await tags(["#work/*"], ONLY), ["two #home #work/office"]);
	assert.deepEqual(await tags(["*work"], ONLY), ["three #homework"]);
});

const PROPERTIES = {
	"a.md": "---\nstage: draft\ntopics: [x, y]\n---\n- [ ] draft",
	"b.md": "---\nstage: final\ntopics: [z]\n---\n- [ ] final",
};

test("a frontmatter filter compares texts and lists", async () => {
	const frontmatter = (value: string, polarity: number) => scanned(PROPERTIES, { frontmatter: { values: [value], polarity } });
	assert.deepEqual(await frontmatter('["stage": draft]', ONLY), ["draft"]);
	assert.deepEqual(await frontmatter('["stage": draft]', NOT), ["final"]);
	assert.deepEqual(await frontmatter('["topics": y]', ONLY), ["draft"]);
	assert.deepEqual(await frontmatter('["other": draft]', NOT), ["draft", "final"]);
	assert.deepEqual(await frontmatter('["stage": dra]', NOT), ["draft", "final"]);
});

test("the properties offered by the filter dialog work as filter", { todo: "BUG TB-30: numbers and checkboxes are compared with a text and never match" }, async () => {
	const notes = { "a.md": "---\nhidden: true\n---\n- [ ] A", "b.md": "---\nyear: 2026\n---\n- [ ] B" };
	const [hidden, year] = src.suggestions.getYAMLPropertySuggestions((await startPlugin(notes)).app);
	assert.deepEqual(await scanned(notes, { frontmatter: { values: [hidden], polarity: NOT } }), ["B"]);
	assert.deepEqual(await scanned(notes, { frontmatter: { values: [year], polarity: ONLY } }), ["B"]);
});

test("two filter values of the same property both count", { todo: "BUG TB-30: only the first value of a property is looked at" }, async () => {
	const values = ['["stage": draft]', '["stage": final]'];
	assert.deepEqual(await scanned(PROPERTIES, { frontmatter: { values, polarity: NOT } }), []);
});

test("\"Only scan this\" leaves out notes without frontmatter", { todo: "BUG TB-30: a note without frontmatter passes every frontmatter filter" }, async () => {
	const notes = { ...PROPERTIES, "c.md": "- [ ] none" };
	assert.deepEqual(await scanned(notes, { frontmatter: { values: ['["stage": draft]'], polarity: ONLY } }), ["draft"]);
});

test("only notes are scanned, but not the archive", async () => {
	const t = await startPlugin(
		{ "a.md": "", "Archive.md": "", "Old/b.md": "", "image.png": "", "Board.canvas": "" },
		{ configure: (s) => Object.assign(s, { archivedTasksFilePath: "archive.md", archivedTBNotesFolderPath: "Old" }) },
	);
	const allowed = t.vault.getFiles().filter((file) => src.scanner.fileTypeAllowedForScanning(t.settings, file));
	assert.deepEqual(allowed.map((file) => file.path), ["a.md"]);
});

test("a folder named like the archive folder is still scanned", { todo: "BUG TB-41: paths are compared by their beginning, so \"Archive 2025\" counts as part of \"Archive\"" }, async () => {
	const t = await startPlugin(
		{ "Archive/a.md": "- [ ] archived", "Archive 2025/b.md": "- [ ] open", "Archive.md": "- [ ] open too" },
		{ configure: (s) => (s.archivedTBNotesFolderPath = "Archive") },
	);
	assert.deepEqual(t.tasks().map((task) => task.filePath).sort(), ["Archive 2025/b.md", "Archive.md"]);
});
