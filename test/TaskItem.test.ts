// Run: npm test  (node --experimental-strip-types --test)
// Clicks on a task card. The card is rendered to a string (there is no browser), the props React receives
// are recorded, and the tests call their event handlers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { settle, src, startPlugin } from "./helpers/plugin.ts";
import { Notice } from "./helpers/obsidian.ts";

type Props = { className?: string; checked?: boolean; onChange?: () => unknown };
let rendered: Props[] = [];
for (const name of ["jsx", "jsxs"]) {
	const original = src.jsxRuntime[name];
	src.jsxRuntime[name] = (type: unknown, props: Props, ...rest: unknown[]) => {
		rendered.push(props);
		return original(type, props, ...rest);
	};
}

/** Renders the card of a task and returns its checkboxes: the main one and those of the sub-items. */
function checkboxes(t: Awaited<ReturnType<typeof startPlugin>>, Card: unknown, title: string) {
	rendered = [];
	const activeBoardSettings = t.plugin.settings.data.boardConfigs[0];
	src.renderToStaticMarkup(src.createElement(Card, { plugin: t.plugin, task: t.task(title), activeBoardSettings, dataAttributeIndex: 0, columnIndex: 1 }));
	const byClass = (name: string) => rendered.filter((props) => props.className?.split(" ").includes(name));
	return { main: byClass("taskItemCheckbox"), sub: byClass("taskItemBodySubtaskItemCheckbox") };
}

const CARDS = { TaskItem: src.TaskItem, TaskItemV2: src.TaskItemV2 };
const NOTE = "intro\n- [ ] Parent\n\t- [ ] one\n\t- [x] two\n\t- text\n- [ ] Next\n";
const TASK_NOTE = "---\ntitle: Parent\ntags: [taskNote]\nstatus: Todo\n---\n# List\n- [ ] one\n- [x] two\n";

test("a card shows one checkbox for the task and one per sub-item", async () => {
	for (const [name, Card] of Object.entries(CARDS)) {
		const t = await startPlugin({ "a.md": NOTE });
		const { main, sub } = checkboxes(t, Card, "Parent");
		assert.deepEqual([main, sub].map((boxes) => boxes.map((box) => box.checked)), [[false], [false, true]], name);
	}
});

test("clicking a checkbox changes exactly this line of the note", async () => {
	for (const [name, Card] of Object.entries(CARDS)) {
		for (const note of [NOTE, TASK_NOTE]) {
			for (const [index, before, after] of [
				[0, "- [ ] one", "- [x] one"],
				[1, "- [x] two", "- [ ] two"],
			] as const) {
				const t = await startPlugin({ "a.md": note });
				checkboxes(t, Card, "Parent").sub[index].onChange!();
				await settle();
				assert.equal(t.text("a.md"), note.replace(before, after), name);
			}
		}
		const t = await startPlugin({ "a.md": NOTE });
		await checkboxes(t, Card, "Parent").main[0].onChange!();
		await settle();
		assert.equal(t.text("a.md"), NOTE.replace("[ ] Parent", "[x] Parent"), name);
	}
});

test("of two identical sub-items only the clicked one changes", { todo: "BUG TB-11: the clicked line is compared by its text, so both are ticked" }, async () => {
	for (const [name, Card] of Object.entries(CARDS)) {
		const t = await startPlugin({ "a.md": "intro\n- [ ] Parent\n\t- [ ] Call\n\t- [ ] Mail\n\t- [ ] Call\n" });
		checkboxes(t, Card, "Parent").sub[2].onChange!();
		await settle();
		assert.equal(t.text("a.md"), "intro\n- [ ] Parent\n\t- [ ] Call\n\t- [ ] Mail\n\t- [x] Call\n", name);
	}
});

test("a task waiting for its sub-items is not completed by a click", async () => {
	for (const [name, Card] of Object.entries(CARDS)) {
		const t = await startPlugin({ "a.md": NOTE }, { configure: (s) => (s.boundTaskCompletionToChildTasks = true) });
		await checkboxes(t, Card, "Parent").main[0].onChange!();
		await settle();
		assert.equal(t.text("a.md"), NOTE, name);
		assert.equal(Notice.shown.length, 1);
	}
});
