// Run: npm test  (node --experimental-strip-types --test)
// The advanced filter of boards and columns, with the operators and values its dialog offers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { src, startPlugin } from "./helpers/plugin.ts";

type Rule = [property: string, condition: string, value?: string | number];
const group = (groupCondition: string, ...rules: Rule[]) => ({
	id: groupCondition,
	groupCondition,
	filters: rules.map(([property, condition, value], id) => ({ id: String(id), property, condition, value })),
});

/** First word of every task that passes the filter, sorted alphabetically. */
function passing(tasks: any[], rootCondition: string, ...filterGroups: ReturnType<typeof group>[]) {
	const result = src.boardFilterer.advancedFilterer(tasks, { rootCondition, filterGroups });
	return result.map((task: any) => task.title.match(/\] (\w+)/)[1]).sort();
}

const notes = {
	"Büro/Plan.md": [
		"- [ ] early #home #Work/Office ⏫ 📅 2026-12-23 🆔 7",
		"- [/] today #work 🔼 📅 2026-12-24 ⛔ 7\n\t- [ ] Call Bob",
		"- [x] later 📅 2027-01-01 ✅ 2026-12-24T10:15:30",
		"- [ ] none ⏰ 09:00-10:00",
	].join("\n"),
	"inbox.md": "---\ntags: [shared]\n---\n- [ ] other",
};
const { tasks } = await startPlugin(notes, { configure: (s) => (s.showFrontmatterTagsOnCards = true) });
const only = (...rule: Rule) => passing(tasks(), "all", group("all", rule));

test("text conditions ignore upper and lower case and look into the sub-items", () => {
	assert.deepEqual(only("content", "contains", "call bob"), ["today"]);
	assert.deepEqual(only("content", "doesNotContain", "2026"), ["none", "other"]);
	assert.deepEqual(only("filePath", "is", "inbox.md"), ["other"]);
	assert.deepEqual(only("filePath", "isNot", "Büro/Plan.md"), ["other"]);
	assert.deepEqual(only("folderPath", "is", "Büro/"), ["early", "later", "none", "today"]);
	assert.deepEqual(only("folderPath", "startsWith", "bü"), ["early", "later", "none", "today"]);
	assert.deepEqual(only("filePath", "endsWith", "/PLAN.md"), ["early", "later", "none", "today"]);
});

test("tag conditions: exact tag or part of it, including the tags of the note", () => {
	assert.deepEqual(only("tags", "hasTag", "#Work"), ["today"]);
	assert.deepEqual(only("tags", "doesNotHaveTag", "#work"), ["early", "later", "none", "other"]);
	assert.deepEqual(only("tags", "contains", "work"), ["early", "today"]);
	assert.deepEqual(only("tags", "doesNotContain", "#work"), ["later", "none", "other"]);
	assert.deepEqual(only("tags", "contains", "shared"), ["other"]);
	assert.deepEqual(only("tags", "isEmpty"), ["later", "none"]);
});

test("status and priority conditions", () => {
	assert.deepEqual(only("status", "is", " "), ["early", "none", "other"]);
	assert.deepEqual(only("status", "isNot", " "), ["later", "today"]);
	assert.deepEqual(only("priority", "is", 2), ["early"]);
	assert.deepEqual(only("priority", ">", 2), ["today"]);
	assert.deepEqual(only("priority", "<=", 2), ["early", "later", "none", "other"]);
	assert.deepEqual(only("priority", "is", 0), ["later", "none", "other"]);
});

test("date conditions", () => {
	assert.deepEqual(only("due", "before", "2026-12-24"), ["early"]);
	assert.deepEqual(only("due", "is", "2026-12-24"), ["today"]);
	assert.deepEqual(only("due", "after", "2026-12-24"), ["later"]);
	assert.deepEqual(only("due", "isEmpty"), ["none", "other"]);
	assert.deepEqual(only("due", "isNotEmpty"), ["early", "later", "today"]);
});

test("tasks without a date are neither before nor after one", { todo: "BUG TB-26: a missing date counts as equal, so \"on or before\" shows undated tasks" }, () => {
	assert.deepEqual(only("due", "onOrBefore", "2026-12-24"), ["early", "today"]);
	assert.deepEqual(only("due", "onOrAfter", "2026-12-24"), ["later", "today"]);
});

test("\"is not empty\" works for lists", { todo: "BUG TB-26: an empty list counts as not empty" }, () => {
	assert.deepEqual(only("tags", "isNotEmpty"), ["early", "other", "today"]);
	assert.deepEqual(only("dependencies", "isNotEmpty"), ["today"]);
});

test("the id can be filtered", { todo: "BUG TB-26: the dialog offers the property, the filter does not know it" }, () => {
	assert.deepEqual(only("id", "is", "7"), ["early"]);
});

test("the start time can be compared", { todo: "BUG TB-26: times are parsed as dates, so \"before\" never matches" }, () => {
	assert.deepEqual(only("startTime", "before", "12:00"), ["none"]);
});

test("a completion date with time belongs to its day", { todo: "BUG TB-26: the filter value is midnight, so the day itself is missing" }, () => {
	assert.deepEqual(only("completedDate", "is", "2026-12-24"), ["later"]);
});

test("groups and the filter as a whole can require all, any or none", () => {
	const home: Rule = ["tags", "contains", "home"];
	const work: Rule = ["tags", "contains", "work"];
	const open: Rule = ["status", "is", " "];
	const inGroup = (condition: string) => passing(tasks(), "all", group(condition, home, open));
	assert.deepEqual([inGroup("all"), inGroup("any"), inGroup("none")], [["early"], ["early", "none", "other"], ["later", "today"]]);
	const groups = (condition: string) => passing(tasks(), condition, group("all", work), group("any", open));
	assert.deepEqual([groups("all"), groups("any"), groups("none")], [["early"], ["early", "none", "other", "today"], ["later"]]);
});

test("a filter without rules hides nothing", () => {
	const all = ["early", "later", "none", "other", "today"];
	assert.deepEqual(passing(tasks(), "any"), all);
	assert.deepEqual(passing(tasks(), "all", group("all")), all);
	assert.equal(src.boardFilterer.advancedFilterer(tasks(), undefined).length, 5);
});
