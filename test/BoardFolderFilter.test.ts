// Run: npm test  (node --experimental-strip-types --test)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
	createFolderPredicate,
	filterTasksByBoardFolders,
	hasActiveFolderFilter,
	normalizeFolderEntry,
	normalizeFolderList,
	renameFolderEntries,
} from "../src/utils/algorithms/BoardFolderFilter.ts";

const custom = (include: string[], exclude: string[] = []) => ({ mode: "custom" as const, include, exclude });

test("normalizeFolderEntry", () => {
	assert.equal(normalizeFolderEntry("homelab-docs"), "homelab-docs/");
	assert.equal(normalizeFolderEntry(" homelab-docs// "), "homelab-docs/");
	assert.equal(normalizeFolderEntry("./a\\b"), "a/b/");
	assert.equal(normalizeFolderEntry("/"), "");
	assert.equal(normalizeFolderEntry(""), "");
	assert.equal(normalizeFolderEntry("/_archive/i"), "/_archive/i");
	assert.deepEqual(normalizeFolderList(["a", "a/", "", "b"]), ["a/", "b/"]);
});

test("inherit or empty custom filter keeps everything", () => {
	const tasks = [{ filePath: "x/1.md" }, { filePath: "y/2.md" }];
	assert.equal(filterTasksByBoardFolders(tasks, undefined), tasks);
	assert.equal(filterTasksByBoardFolders(tasks, { mode: "inherit", include: ["x/"], exclude: [] }), tasks);
	assert.equal(filterTasksByBoardFolders(tasks, custom([], [])), tasks);
	assert.equal(hasActiveFolderFilter(custom([" "], [])), false);
});

test("include restricts, exclude wins", () => {
	const p = createFolderPredicate(custom(["homelab-docs/"], ["homelab-docs/_archive/"]));
	assert.equal(p("homelab-docs/docs/apps/a.md"), true);
	assert.equal(p("homelab-docs/_archive/apps/jenkins.md"), false);
	assert.equal(p("Ideen/x.md"), false);
	// prefix must match whole folder names
	assert.equal(p("homelab-docs-old/x.md"), false);
	// exclude wins even over a more specific include
	const q = createFolderPredicate(custom(["a/b/"], ["a/"]));
	assert.equal(q("a/b/c.md"), false);
});

test("exclude only", () => {
	const p = createFolderPredicate(custom([], ["The Veil", "Ideen/"]));
	assert.equal(p("homelab-docs/a.md"), true);
	assert.equal(p("The Veil/x.md"), false);
	assert.equal(p("Ideen/y.md"), false);
});

test("regex entries", () => {
	const p = createFolderPredicate(custom(["/^homelab-docs\\//"], ["/_archive\\//i"]));
	assert.equal(p("homelab-docs/a.md"), true);
	assert.equal(p("homelab-docs/_ARCHIVE/a.md"), false);
	// invalid regex entries are ignored
	const q = createFolderPredicate(custom(["/[unclosed/"], []));
	assert.equal(q("anything.md"), true);
});

test("renameFolderEntries", () => {
	assert.deepEqual(renameFolderEntries(["a/b/", "a/bc/", "x/", "/a\\/b/"], "a/b", "z/b"), ["z/b/", "a/bc/", "x/", "/a\\/b/"]);
	assert.deepEqual(renameFolderEntries(["a/b/c/"], "a/b/", "q/"), ["q/c/"]);
	assert.equal(renameFolderEntries(["x/"], "a/", "b/"), null);
});
