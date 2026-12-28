// Run: npm test  (node --experimental-strip-types --test)
// Properties inside the task line: whatever is written must be read back, and the rest of the line must stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { src, startPlugin } from "./helpers/plugin.ts";

const { formatter, scanner } = src;
const read = (line: string) => scanner.buildTaskFromRawContent(line, "\t");
const settings = (change = {}) => ({ ...structuredClone(src.DEFAULT_SETTINGS.data.globalSettings), ...change });

/** 1 = emoji without blank, 2 = Tasks plugin, 3 = Dataview, 4 = @property(). */
const FORMATS = ["1", "2", "3", "4"];
const LINE = "- [ ] Angebot für Küche: $1 [[Notiz|Link]] #work/home";

const DATES = [
	["CreatedDate", "createdDate", "2026-12-31", "2027-01-01"],
	["StartDate", "startDate", "2026-12-31", "2027-01-01"],
	["ScheduledDate", "scheduledDate", "2028-02-29", "2028-03-01"],
	["DueDate", "due", "2026-12-31", "2027-01-31"],
	["CompletionDate", "completion", "2026-12-24T10:15:30", "2027-01-31T00:00:00"],
	["CancelledDate", "cancelledDate", "2026-12-24T10:15:30", "2027-01-31T00:00:00"],
];
/** The date format is a free text in the settings, here `dd/MM/yyyy`. */
const OWN_FORMAT = ["DueDate", "due", "31/12/2026", "31/01/2027"];

function dateRoundTrip(format: string, [name, key, first, second]: string[]) {
	const set = (line: string, date: string) => formatter[`sanitize${name}`](settings({ taskPropertyFormat: format }), line, date);
	const added = set(LINE, first);
	assert.ok(added.startsWith(`${LINE} `), added);
	assert.equal(read(added)[key], first, added);
	const changed = set(added, second);
	assert.equal(read(changed)[key], second, changed);
	assert.ok(!changed.includes(first), changed);
	assert.equal(set(changed, "").trimEnd(), LINE);
}

test("dates are added, read back, changed and removed in every format", () => {
	for (const format of FORMATS) {
		for (const date of [...DATES, OWN_FORMAT]) {
			if (format === "3" && (date[0] === "CancelledDate" || date === OWN_FORMAT)) continue; // see the next tests
			dateRoundTrip(format, date);
		}
	}
});

test("the cancelled date in Dataview format is read back", () => {
	dateRoundTrip("3", DATES[5]);
});

test("an own date format is read back in Dataview form", () => {
	dateRoundTrip("3", OWN_FORMAT);
});

test("dates are written the way the Tasks and Dataview plugins expect them", () => {
	const due = (taskPropertyFormat: string) => formatter.sanitizeDueDate(settings({ taskPropertyFormat }), "- [ ] A", "2026-12-31");
	assert.deepEqual(FORMATS.map(due), ["- [ ] A 📅2026-12-31", "- [ ] A 📅 2026-12-31", "- [ ] A [due:: 2026-12-31]", "- [ ] A @due(2026-12-31)"]);
});

test("changing one property leaves all others alone", () => {
	const line = "- [ ] A ⏫ 🛫 2026-12-01 ⏳ 2026-12-15 📅 2026-12-24 ⛔ 7, 8 🆔 9 #tag end";
	const g = settings({ taskPropertyFormat: "2" });
	assert.equal(formatter.sanitizeStartDate(g, line, "2026-11-30"), line.replace("2026-12-01", "2026-11-30"));
	assert.equal(formatter.sanitizeScheduledDate(g, line, "2026-11-30"), line.replace("2026-12-15", "2026-11-30"));
	assert.equal(formatter.sanitizeDueDate(g, line, "2026-11-30"), line.replace("2026-12-24", "2026-11-30"));
	const task = read(line);
	assert.deepEqual([task.startDate, task.scheduledDate, task.due, task.priority, task.tags], ["2026-12-01", "2026-12-15", "2026-12-24", 2, ["#tag"]]);
});

test("a date from another format is replaced, not doubled", () => {
	for (const old of ["📅 2026-12-24", "[due:: 2026-12-24]", "@due(2026-12-24)"]) {
		assert.equal(formatter.sanitizeDueDate(settings({ taskPropertyFormat: "2" }), `- [ ] A ${old} end`, "2026-12-31"), "- [ ] A 📅 2026-12-31 end");
	}
});

test("a date time format with a blank can be removed again", () => {
	const g = settings({ dateTimeFormat: "yyyy-MM-dd HH:mm" });
	assert.equal(formatter.sanitizeCompletionDate(g, "- [x] A ✅ 2026-12-24 10:15", "").trimEnd(), "- [x] A");
	assert.equal(formatter.sanitizeCancelledDate(g, "- [-] A ❌ 2026-12-24 10:15", "").trimEnd(), "- [-] A");
});

test("only the checkbox changes with the status, not brackets in the text", () => {
	assert.equal(formatter.sanitizeStatus(settings(), "\t- [ ] tick [ ] in [x] the form", "/", "IN_PROGRESS"), "\t- [/] tick [ ] in [x] the form");
	assert.equal(formatter.sanitizeStatus(settings(), "no checkbox", "x", "DONE"), "no checkbox");
});

test("completion and cancelled date follow the status if switched on", () => {
	const g = settings({ taskPropertyFormat: "2", autoAddCompletedDate: true, autoAddCancelledDate: true });
	const done = formatter.sanitizeStatus(g, "- [ ] A", "x", "DONE");
	assert.equal(done.trimEnd(), "- [x] A ✅ 2026-12-24T10:15:30");
	assert.equal(formatter.sanitizeStatus(g, done, " ", "TODO").trimEnd(), "- [ ] A");
	const cancelled = formatter.sanitizeStatus(g, "- [ ] A", "-", "CANCELLED");
	assert.equal(cancelled.trimEnd(), "- [-] A ❌ 2026-12-24T10:15:30");
	assert.equal(formatter.sanitizeStatus(g, cancelled, " ", "TODO").trimEnd(), "- [ ] A");
	assert.equal(formatter.sanitizeStatus(settings(), "- [ ] A", "x", "DONE"), "- [x] A");
});

test("priorities are added, read back and changed in every format", () => {
	for (const taskPropertyFormat of FORMATS) {
		const g = settings({ taskPropertyFormat });
		for (const priority of [1, 2, 3, 4, 5]) {
			const added = formatter.sanitizePriority(g, LINE, priority);
			assert.ok(added.startsWith(LINE), added);
			assert.equal(read(added).priority, priority, added);
			const changed = formatter.sanitizePriority(g, added, 6 - priority);
			assert.equal(read(changed).priority, 6 - priority, changed);
		}
		assert.equal(formatter.sanitizePriority(g, LINE, 0), LINE);
	}
});

test("removing the priority removes its emoji", () => {
	for (const taskPropertyFormat of FORMATS) {
		assert.equal(formatter.sanitizePriority(settings({ taskPropertyFormat }), "- [ ] A ⏫", 0).trimEnd(), "- [ ] A");
	}
});

test("a time range can be added and changed in every format", () => {
	for (const taskPropertyFormat of FORMATS) {
		const g = settings({ taskPropertyFormat });
		const added = formatter.sanitizeTime(g, LINE, "09:00 - 10:00");
		const changed = formatter.sanitizeTime(g, added, "23:30 - 23:45");
		assert.ok(added.startsWith(LINE) && added.includes("09:00 - 10:00"), added);
		assert.ok(changed.startsWith(LINE) && changed.includes("23:30 - 23:45") && !changed.includes("09:00"), changed);
		assert.equal(formatter.sanitizeTime(g, changed, "").trimEnd(), LINE);
	}
});

test("a time range is read back with its end", () => {
	for (const taskPropertyFormat of FORMATS) {
		const line = formatter.sanitizeTime(settings({ taskPropertyFormat }), LINE, "09:00 - 10:00");
		assert.equal(read(line).time, "09:00 - 10:00", line);
	}
});

test("changing a time range at the start of the task replaces it", () => {
	const line = formatter.sanitizeTime(settings(), "- [ ] 09:00 - 10:00 Meeting", "11:00 - 12:00");
	assert.ok(!line.includes("09:00"), line);
});

test("a time range in the text of the user is not touched", () => {
	const line = "- [ ] see [Plan] 09:00 - 10:00 there";
	assert.equal(formatter.sanitizeTime(settings(), line, ""), line);
	assert.ok(formatter.sanitizeTime(settings(), line, "11:00 - 12:00").startsWith(`${line} `));
	assert.equal(formatter.sanitizeTime(settings({ taskPropertyFormat: "2" }), "- [ ] 09:00 - 10:00 Meet Bob", "11:00 - 12:00", { lineNumber: 1, charIndex: 25 }), "- [ ] Meet ⏰ 11:00 - 12:00 Bob");
});

test("tags are added and removed, the rest of the text stays", () => {
	assert.equal(formatter.sanitizeTags("- [ ] A #a text", ["#a", "#b"]), "- [ ] A #a text #b");
	assert.equal(formatter.sanitizeTags("- [ ] A #a text #b", ["b"]), "- [ ] A text #b");
	assert.equal(formatter.sanitizeTags("- [ ] A #a", []), "- [ ] A");
	assert.deepEqual(read("- [ ] A #work/home #Übung [[Note#Heading]]").tags, ["#work/home", "#Übung"]);
});

test("changing tags keeps the indentation of a nested task", () => {
	assert.equal(formatter.sanitizeTags("    - [ ] A #a", ["#b"]), "    - [ ] A #b");
});

test("a tag and its sub-tag are different tags", () => {
	assert.equal(formatter.sanitizeTags("- [ ] A #work/home #work", ["#work/home"]), "- [ ] A #work/home");
	assert.equal(formatter.sanitizeTags("- [ ] A #work/home", ["#work/home", "#work"]), "- [ ] A #work/home #work");
});

test("dependencies are added, read back, changed and removed", () => {
	for (const taskPropertyFormat of FORMATS) {
		const g = settings({ taskPropertyFormat });
		const added = formatter.sanitizeDependsOn(g, LINE, ["7", "8"]);
		assert.equal(scanner.extractDependsOn(added)[1], "7, 8", added);
		const changed = formatter.sanitizeDependsOn(g, added, ["9"]);
		assert.equal(scanner.extractDependsOn(changed)[1], "9", changed);
		assert.equal(formatter.sanitizeDependsOn(g, changed, []).trimEnd(), LINE);
	}
});

test("changing a list of dependencies keeps the text behind it apart", () => {
	const line = formatter.sanitizeDependsOn(settings(), "- [ ] A ⛔ 7, 8 then B", ["8"]);
	assert.equal(line, "- [ ] A ⛔ 8 then B");
});

test("a block id stays at the end of the line", () => {
	const line = formatter.sanitizeDueDate(settings(), "- [ ] A ^abc123", "2026-12-31");
	assert.match(line, / \^abc123$/);
});

test("every property stays in front of the block id", async () => {
	const line = "- [ ] A ^abc123";
	const g = settings({ taskPropertyFormat: "2" });
	for (const cursor of [undefined, { lineNumber: 1, charIndex: line.length }]) {
		assert.equal(formatter.sanitizePriority(g, line, 1, cursor).replace(/ +/g, " "), "- [ ] A 🔺 ^abc123");
		assert.equal(formatter.sanitizeTime(g, line, "09:00 - 10:00", cursor).replace(/ +/g, " "), "- [ ] A ⏰ 09:00 - 10:00 ^abc123");
		assert.equal(formatter.sanitizeCompletionDate(g, line, "2026-12-24T10:15:30", cursor).replace(/ +/g, " "), "- [ ] A ✅ 2026-12-24T10:15:30 ^abc123");
		assert.equal(formatter.sanitizeTags(line, ["#b"], cursor), "- [ ] A #b ^abc123");
	}
	const t = await startPlugin({}, { configure: (s) => ((s.autoAddUniqueID = true), (s.uniqueIdCounter = 7)) });
	assert.equal((await formatter.addIdToTaskContent(t.plugin, `${line}\n\t- note`)).formattedTaskContent, "- [ ] A 🆔 8 ^abc123\n\t- note");
});

test("text behind a completion date is not taken for its time", () => {
	const g = settings({ dateTimeFormat: "yyyy-MM-dd HH:mm" });
	assert.equal(formatter.sanitizeCompletionDate(g, "- [x] A ✅ 2026-12-24 with Bob", "").replace(/ +/g, " "), "- [x] A with Bob");
});

test("a reminder without a valid date changes nothing", () => {
	assert.equal(formatter.sanitizeReminder(settings(), "- [ ] A (@09:00)", "31/12/2026T09:00"), "- [ ] A (@09:00)");
});

test("a unique id goes to the task itself and is only given once", async () => {
	const t = await startPlugin({}, { configure: (s) => ((s.autoAddUniqueID = true), (s.uniqueIdCounter = 7)) });
	const { formattedTaskContent, newId } = await formatter.addIdToTaskContent(t.plugin, "- [ ] A\n\t- [ ] Sub\n\t- note");
	assert.equal(newId, "8");
	assert.deepEqual(formattedTaskContent.split("\n").map((line: string) => line.trimEnd()), ["- [ ] A 🆔 8", "\t- [ ] Sub", "\t- note"]);
	const again = await formatter.addIdToTaskContent(t.plugin, formattedTaskContent);
	assert.equal(again.formattedTaskContent, formattedTaskContent);
	assert.equal(t.settings.uniqueIdCounter, 8);
});

test("a task gets its own id even if a sub-item has one", { todo: "BUG TB-37: the id of the sub-item is taken for the id of the task" }, async () => {
	const t = await startPlugin({}, { configure: (s) => (s.autoAddUniqueID = true) });
	const { formattedTaskContent } = await formatter.addIdToTaskContent(t.plugin, "- [ ] A\n\t- [ ] Sub 🆔 7");
	assert.match(formattedTaskContent.split("\n")[0], /🆔/u);
});
