// Run: npm test  (node --experimental-strip-types --test)
// Which tasks a column shows and in which order. A task that fits no column is easily forgotten.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setNow, settle, src, startPlugin } from "./helpers/plugin.ts";

type Started = Awaited<ReturnType<typeof startPlugin>>;
const DEFAULT_BOARDS = src.DEFAULT_SETTINGS.data.boardConfigs;
const MANUAL = [{ criteria: "manualOrder", order: "asc", priority: 1 }];

/** The words after the checkbox of all tasks that a column shows. */
function shown(t: Started, column: any, boardIndex = 0): string[] {
	const { Pending, Completed } = t.plugin.vaultScanner.tasksCache;
	const all = { Pending: Object.values(Pending).flat(), Completed: Object.values(Completed).flat() };
	const tasks = src.columnSegregator.columnSegregator(t.plugin.settings, boardIndex, column, all);
	return tasks.map((task: any) => task.title.match(/\] (\w+)/)[1]);
}

test("the time based board sorts every date into one column, also around the clock changes", async () => {
	const days: [string, Record<string, string>][] = [
		["2026-12-31T23:59:59+01:00", { "2026-12-30": "Over Due", "2026-12-31": "Today", "2027-01-01": "Tomorrow", "2027-01-02": "Future" }],
		["2028-02-28T12:00:00+01:00", { "2028-02-27": "Over Due", "2028-02-28": "Today", "2028-02-29": "Tomorrow", "2028-03-01": "Future" }],
		["2026-03-28T00:00:00+01:00", { "2026-03-27": "Over Due", "2026-03-28": "Today", "2026-03-29": "Tomorrow", "2026-03-30": "Future" }],
		["2026-03-29T12:00:00+02:00", { "2026-03-28": "Over Due", "2026-03-29": "Today", "2026-03-30": "Tomorrow", "2026-03-31": "Future" }],
		["2026-10-25T00:30:00+02:00", { "2026-10-24": "Over Due", "2026-10-25": "Today", "2026-10-26": "Tomorrow", "2026-10-27": "Future" }],
		["2026-10-25T23:30:00+01:00", { "2026-10-24": "Over Due", "2026-10-25": "Today", "2026-10-26": "Tomorrow", "2026-10-27": "Future" }],
	];
	for (const [now, expected] of days) {
		setNow(now);
		const dates = Object.keys(expected);
		const t = await startPlugin({ "a.md": dates.map((date, index) => `- [ ] ${index} 📅 ${date}`).join("\n") + "\n- [ ] none\n- [x] done 📅 2026-12-31\n" });
		const columns = DEFAULT_BOARDS[0].columns.map((column: any) => [column.name, shown(t, column)]);
		assert.deepEqual(
			Object.fromEntries(columns),
			{ "Undated Tasks": ["none"], "Over Due": ["0"], Today: ["1"], Tomorrow: ["2"], Future: ["3"], Completed: ["done"] },
			now,
		);
	}
});

test("a dated column uses its own date and accepts its limits in any order", async () => {
	setNow("2026-12-24T10:15:30+01:00");
	const t = await startPlugin({ "a.md": "- [ ] A 📅 2026-12-23 🛫 2026-12-30\n- [ ] B ⏳ 2026-12-25\n- [ ] C 🛫 2026-12-24\n" });
	const dated = (dateType: string, from: number, to: number) => shown(t, { colType: "dated", datedBasedColumn: { dateType, from, to } });
	const undated = (dateType: string) => shown(t, { colType: "undated", datedBasedColumn: { dateType, from: 0, to: 0 } });
	assert.deepEqual([dated("due", -7, -1), dated("startDate", 0, 7), dated("scheduledDate", 1, 1)], [["A"], ["A", "C"], ["B"]]);
	assert.deepEqual(dated("startDate", 7, 0), ["A", "C"]);
	assert.deepEqual([undated("due"), undated("startDate"), undated("scheduledDate")], [["B", "C"], ["B"], ["A", "C"]]);
});

test("the tag based board shows every open task, with the tags of the note if wanted", async () => {
	const notes = {
		"a.md": "- [ ] A\n- [ ] B #important\n- [ ] C #WIP #other\n- [ ] D #other\n- [ ] E #important/now\n- [x] F #wip\n",
		"b.md": "---\ntags: [review]\n---\n- [ ] G\n",
	};
	const t = await startPlugin(notes, { configure: (s) => (s.showFrontmatterTagsOnCards = true) });
	const columns = DEFAULT_BOARDS[1].columns.map((column: any) => [column.name, shown(t, column, 1).sort()]);
	assert.deepEqual(Object.fromEntries(columns), {
		Backlogs: ["A"],
		"All other tags": ["D", "E"],
		Important: ["B"],
		WIP: ["C"],
		"In Review": ["G"],
		Completed: ["F"],
	});
});

test("columns by status, priority, path and for all open tasks", async () => {
	const t = await startPlugin({ "Work/a.md": "- [ ] A ⏫\n- [/] B\n- [x] C ⏫\n", "b.md": "- [ ] D\n" });
	const sorted = (column: any) => shown(t, column).sort();
	assert.deepEqual(sorted({ colType: "taskStatus", taskStatus: "/" }), ["B"]);
	assert.deepEqual(sorted({ colType: "taskStatus", taskStatus: "x" }), ["C"]);
	assert.deepEqual(sorted({ colType: "taskPriority", taskPriority: 2 }), ["A"]);
	assert.deepEqual(sorted({ colType: "taskPriority", taskPriority: 0 }), ["B", "D"]);
	assert.deepEqual(sorted({ colType: "pathFiltered", filePaths: "Work/" }), ["A", "B"]);
	assert.deepEqual(sorted({ colType: "pathFiltered", filePaths: "a.md, b.md" }), ["D"]);
	assert.deepEqual(sorted({ colType: "allPending" }), ["A", "B", "D"]);
});

test("the completed column cuts after sorting, so the latest tasks are shown", async () => {
	const t = await startPlugin({ "a.md": ["2026-12-01", "2026-12-24", "2025-12-31", "2026-12-23"].map((date, i) => `- [x] ${i} ✅ ${date}\n`).join("") });
	const sortCriteria = [{ criteria: "completedDate", order: "desc", priority: 1 }];
	assert.deepEqual(shown(t, { colType: "completed", limit: 2, sortCriteria }), ["1", "3"]);
});

test("column filters are applied on top of the column type", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A #home\n- [ ] B #work\n- [x] C #home\n" });
	const filters = { rootCondition: "all", filterGroups: [{ id: "g", groupCondition: "all", filters: [{ id: "f", property: "tags", condition: "contains", value: "home" }] }] };
	assert.deepEqual(shown(t, { colType: "allPending", filters }), ["A"]);
});

test("sorting: dates, priorities and times, missing values last", async () => {
	const t = await startPlugin({
		"a.md": "- [ ] none\n- [ ] A 📅 2027-01-01 🔽 ⏰ 14:00-15:00\n- [ ] B 📅 2026-12-31 🔺 ⏰ 08:30-09:00\n- [ ] C 📅 2026-02-28 🔼 ⏰ 10:00-11:00\n",
	}, { configure: (s) => (s.defaultStartTime = "") });
	const by = (criteria: string, order: string) => shown(t, { colType: "allPending", sortCriteria: [{ criteria, order, priority: 1 }] });
	assert.deepEqual(by("dueDate", "asc"), ["C", "B", "A", "none"]);
	assert.deepEqual(by("dueDate", "desc").filter((title) => title !== "none"), ["A", "B", "C"]);
	assert.deepEqual(by("priority", "desc"), ["B", "C", "A", "none"]);
	assert.deepEqual(by("priority", "asc"), ["A", "C", "B", "none"]);
	assert.deepEqual(by("time", "asc"), ["B", "C", "A", "none"]);
	assert.deepEqual(by("lineNumber", "desc"), ["C", "B", "A", "none"]);
});

test("the second criterion decides where the first is equal", async () => {
	const t = await startPlugin({ "a.md": "- [ ] A 📅 2026-12-31 🔽\n- [ ] B 📅 2026-12-24 🔽\n- [ ] C 📅 2026-12-31 🔺\n" });
	const sortCriteria = [
		{ criteria: "priority", order: "desc", priority: 2 },
		{ criteria: "dueDate", order: "asc", priority: 1 },
	];
	assert.deepEqual(shown(t, { colType: "allPending", sortCriteria }), ["B", "C", "A"]);
});

test("an own date format works in dated columns", async () => {
	setNow("2026-12-24T10:15:30+01:00");
	const t = await startPlugin({ "a.md": "- [ ] A 📅 25/12/2026\n- [ ] B 📅 01/02/2027\n" }, { configure: (s) => (s.dateFormat = "dd/MM/yyyy") });
	const between = (from: number, to: number) => shown(t, { colType: "dated", datedBasedColumn: { dateType: "due", from, to } });
	assert.deepEqual([between(1, 1), between(38, 40)], [["A"], ["B"]]);
});

const FOREIGN_DATES = "- [ ] A 📅 31/12/2026\n- [ ] B 📅 05/03/2026\n- [ ] C 📅 04/05/2026\n";

test("an own date format works in column filters", async () => {
	const t = await startPlugin({ "a.md": FOREIGN_DATES }, { configure: (s) => (s.dateFormat = "dd/MM/yyyy") });
	const filters = { rootCondition: "all", filterGroups: [{ id: "g", groupCondition: "all", filters: [{ id: "f", property: "due", condition: "before", value: "2026-04-01" }] }] };
	assert.deepEqual(shown(t, { colType: "allPending", filters }), ["B"]);
});

test("an own date format works for sorting", async () => {
	const t = await startPlugin({ "a.md": FOREIGN_DATES }, { configure: (s) => (s.dateFormat = "dd/MM/yyyy") });
	assert.deepEqual(shown(t, { colType: "allPending", sortCriteria: [{ criteria: "dueDate", order: "asc", priority: 1 }] }), ["B", "C", "A"]);
});

/** A board with one manually sorted column; `ids` is its stored order. */
async function manualColumn(notes: Record<string, string>, titles: string[]) {
	const t = await startPlugin(notes);
	const board = t.plugin.settings.data.boardConfigs[0];
	board.columns = [{ index: 1, colType: "allPending", sortCriteria: MANUAL, tasksIdManualOrder: titles.map((title) => t.task(title).id) }];
	return { t, column: board.columns[0] };
}

test("the manual order is kept and new tasks come first", async () => {
	const { t, column } = await manualColumn({ "a.md": "- [ ] A\n- [ ] B\n- [ ] C\n" }, ["C", "A"]);
	assert.deepEqual(shown(t, column), ["B", "C", "A"]);
	assert.deepEqual(shown(t, column), ["B", "C", "A"]);
});

test("a task that is gone does not hide the next one", async () => {
	const { t, column } = await manualColumn({ "a.md": "- [ ] A\n", "b.md": "- [ ] B\n" }, ["A", "B"]);
	await t.vault.modify(t.vault.getFileByPath("a.md")!, "- [ ] A changed\n");
	t.app.workspaceHandlers.get("active-leaf-change")!();
	await settle();
	assert.deepEqual(shown(t, column).sort(), ["A", "B"]);
});

test("moving a card changes no other column of the default boards", async () => {
	for (const [boardIndex, { columns }] of DEFAULT_BOARDS.entries()) {
		for (const [position, column] of columns.entries()) {
			const t = await startPlugin({ "a.md": "- [ ] A\n" });
			const names = () => t.plugin.settings.data.boardConfigs[boardIndex].columns.map((entry: any) => entry.name);
			const before = names();
			const target = { ...t.plugin.settings.data.boardConfigs[boardIndex].columns[position], sortCriteria: MANUAL };
			src.dragDrop.handleTasksOrderChange(t.plugin, { task: t.task("A"), currentBoardIndex: boardIndex }, target, 0);
			assert.deepEqual(names(), before, column.name);
		}
	}
});

test("boards that already contain the doubled column number keep all columns", async () => {
	const t = await startPlugin({ "a.md": "- [x] A\n" });
	const board = t.plugin.settings.data.boardConfigs[2];
	const review = board.columns.find((entry: any) => entry.name === "In Review");
	const completed = board.columns.find((entry: any) => entry.name === "Completed");
	completed.index = review.index;
	src.dragDrop.handleTasksOrderChange(t.plugin, { task: t.task("A"), currentBoardIndex: 2 }, { ...completed, sortCriteria: MANUAL }, 0);
	assert.deepEqual(board.columns.map((entry: any) => entry.name), ["Backlogs", "Ready to start", "In Progress", "In Review", "Completed", "Cancelled"]);
	assert.deepEqual(shown(t, board.columns[4], 2), ["A"]);
	assert.equal(review.tasksIdManualOrder, undefined);
});
