// Run: npm test  (node --experimental-strip-types --test)
// Dropping a card on another column changes the task in its note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DATA_JSON, lastModal, setNow, settle, src, startPlugin, NOW } from "./helpers/plugin.ts";

const { dragDrop } = src;

const column = (index: number, colType: string, more = {}) => ({ id: index, index, active: true, colType, name: `${colType} ${index}`, ...more });
const dated = (index: number, from: number, to = from, dateType = "due") => column(index, "dated", { datedBasedColumn: { dateType, from, to } });
const tag = (index: number, coltag: string) => column(index, "namedTag", { coltag });

type Started = Awaited<ReturnType<typeof startPlugin>>;

/** Drags the card with "A" from one column to another, with swimlanes if given. */
async function drop(t: Started, source: object, target: object, swimlanes: [object?, object?] = []) {
	dragDrop.setCurrentDragData({ task: t.task("A"), sourceColumnData: source, currentBoardIndex: 0, swimlaneData: swimlanes[0] });
	dragDrop.handleDropEvent({ preventDefault() {} }, target, { classList: { remove() {} } }, swimlanes[1]);
	await settle();
}

const NOTE = "intro\n- [ ] A #a 📅 2026-12-24\n\t- [ ] Sub\n- [ ] Other #a\n";
const line = (text: string) => NOTE.replace("- [ ] A #a 📅 2026-12-24", text);

test("the dropped task takes over the property of the column, the rest of the note stays", async () => {
	for (const [source, target, expected] of [
		[dated(1, 0), dated(2, 1), "- [ ] A #a 📅 2026-12-25"],
		[dated(1, 0), dated(2, -1), "- [ ] A #a 📅 2026-12-23"],
		[tag(1, "a"), dated(2, 8, 8, "startDate"), "- [ ] A #a 📅 2026-12-24 🛫 2027-01-01"],
		[tag(1, "a"), tag(2, "b"), "- [ ] A 📅 2026-12-24 #b"],
		[dated(1, 0), tag(2, "#b"), "- [ ] A #a 📅 2026-12-24 #b"],
		[dated(1, 0), column(2, "taskPriority", { taskPriority: 1 }), "- [ ] A #a 📅 2026-12-24 🔺"],
		[dated(1, 0), column(2, "taskStatus", { taskStatus: "/" }), "- [/] A #a 📅 2026-12-24"],
		[dated(1, 0), column(2, "completed"), "- [x] A #a 📅 2026-12-24"],
	] as const) {
		const t = await startPlugin({ "a.md": NOTE });
		await drop(t, source, target);
		assert.equal(t.text("a.md"), line(expected), `${source.name} to ${target.name}`);
		assert.deepEqual(t.errors, []);
	}
});

test("a completed task dropped on an open column is reopened", async () => {
	for (const [target, expected] of [
		[dated(2, 1), "- [ ] A 📅 2026-12-25"],
		[tag(2, "b"), "- [ ] A #b"],
		[column(2, "taskPriority", { taskPriority: 1 }), "- [ ] A 🔺"],
		[column(2, "taskStatus", { taskStatus: "/" }), "- [/] A"],
	] as const) {
		const t = await startPlugin({ "a.md": "intro\n- [x] A ✅ 2026-12-20\n" });
		await drop(t, column(1, "completed"), target);
		assert.equal(t.text("a.md"), `intro\n${expected}\n`, target.name);
	}
});

test("a column over several days asks for the date", async () => {
	const t = await startPlugin({ "a.md": NOTE });
	await drop(t, dated(1, 0), dated(2, 2, 300));
	assert.equal(t.text("a.md"), NOTE);
	await lastModal().onDateSelected("2028-02-29");
	await settle();
	assert.equal(t.text("a.md"), line("- [ ] A #a 📅 2028-02-29"));
});

test("columns without a value to write refuse the card", async () => {
	for (const colType of ["undated", "untagged", "otherTags", "allPending"]) {
		const t = await startPlugin({ "a.md": NOTE });
		assert.equal(dragDrop.isTaskDropAllowed(dated(1, 0), column(2, colType)), false, colType);
		await drop(t, dated(1, 0), column(2, colType));
		assert.equal(t.text("a.md"), NOTE, colType);
	}
});

test("dropping on another swimlane changes its property too", async () => {
	const lane = (property: string, value: unknown) => ({ property, value });
	let t = await startPlugin({ "a.md": NOTE });
	const today = dated(1, 0);
	await drop(t, today, today, [lane("tags", "#a"), lane("tags", "#b")]);
	assert.equal(t.text("a.md"), line("- [ ] A 📅 2026-12-24 #b"));

	t = await startPlugin({ "a.md": NOTE });
	await drop(t, today, dated(2, 1), [lane("priority", 0), lane("priority", 3)]);
	assert.equal(t.text("a.md"), line("- [ ] A #a 📅 2026-12-25 🔼"));
});

test("tomorrow is the next calendar day at the end of the year and when the clocks change", async (context) => {
	context.after(() => setNow(NOW));
	for (const [now, tomorrow] of [
		["2026-12-31T23:59:00+01:00", "2027-01-01"],
		["2028-02-28T08:00:00+01:00", "2028-02-29"],
		["2026-03-29T00:30:00+01:00", "2026-03-30"],
		["2026-03-28T23:30:00+01:00", "2026-03-29"],
		["2026-10-24T23:30:00+02:00", "2026-10-25"],
	]) {
		setNow(now);
		const t = await startPlugin({ "a.md": NOTE });
		await drop(t, dated(1, 0), dated(2, 1));
		assert.equal(t.text("a.md"), line(`- [ ] A #a 📅 ${tomorrow}`), now);
	}
});

test("tomorrow is the next day on the 25 hour day in October", { todo: "BUG TB-36: 24 hours are added to midnight, which is still the same day" }, async (context) => {
	context.after(() => setNow(NOW));
	setNow("2026-10-25T10:00:00+01:00");
	const t = await startPlugin({ "a.md": NOTE });
	await drop(t, dated(1, 0), dated(2, 1));
	assert.equal(t.text("a.md"), line("- [ ] A #a 📅 2026-10-26"));
});

// --- manual order ------------------------------------------------------------------------------------

/** Drops "A" at `position` of its own, manually sorted column holding A, B, C and D; returns the stored order. */
async function reorder(position: number, columnData: any = dated(1, 0)) {
	const note = "intro\n- [ ] A 📅 2026-12-24\n- [ ] B 📅 2026-12-24\n- [ ] C 📅 2026-12-24\n- [ ] D 📅 2026-12-24\n";
	const t = await startPlugin({ "a.md": note });
	const titles = new Map(["A", "B", "C", "D"].map((title) => [t.task(`] ${title}`).id, title]));
	const own = { ...columnData, sortCriteria: [{ criteria: "manualOrder", order: "asc", priority: 1 }], tasksIdManualOrder: [...titles.keys()] };
	t.plugin.settings.data.boardConfigs[0].columns = [own];
	dragDrop.setDesiredDropIndex(position);
	await drop(t, own, own);
	assert.equal(t.text("a.md"), note);
	const [saved] = JSON.parse(t.text(DATA_JSON)!).data.boardConfigs[0].columns;
	return saved?.tasksIdManualOrder.map((id: string) => titles.get(id)).join("");
}

test("a manually sorted column stores the new order and leaves the note alone", async () => {
	assert.equal(await reorder(0), "ABCD");
	assert.equal(await reorder(4), "BCDA");
});

test("a card moved down lands where it was dropped", { todo: "BUG TB-40: its old place is still counted, it lands one position too low" }, async () => {
	assert.equal(await reorder(2), "BACD"); // between B and C
	assert.equal(await reorder(3), "BCAD"); // between C and D
});

test("every manually sorted column can be reordered", { todo: "BUG TB-39: undated, untagged and all pending columns refuse their own cards" }, () => {
	for (const colType of ["dated", "otherTags", "undated", "untagged", "allPending"]) {
		assert.equal(dragDrop.isTaskDropAllowed(column(1, colType), column(1, colType)), true, colType);
	}
});
