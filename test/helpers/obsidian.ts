// Small in-memory stand-in for the parts of the Obsidian API the plugin uses in these tests.
// Signatures and error cases follow node_modules/obsidian/obsidian.d.ts. Anything else the plugin
// imports from "obsidian" (settings controls, suggesters, ...) resolves to an empty class, see the end.
import { createRequire } from "node:module";

const YAML = createRequire(import.meta.url)("yaml");

export class TAbstractFile {
	path: string;
	name: string;
	parent: TFolder | null = null;

	constructor(path: string) {
		this.path = path;
		this.name = path.split("/").pop()!;
	}
}

export class TFile extends TAbstractFile {
	stat = { ctime: 0, mtime: 0, size: 0 };

	get extension(): string {
		return this.name.split(".").pop()!;
	}

	get basename(): string {
		return this.name.slice(0, -this.extension.length - 1);
	}
}

export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];
}

/** Notes and plugin files live in `data`; only what is outside `.obsidian/` is indexed as TFile/TFolder. */
export class Vault {
	/** Obsidian's app.json, e.g. `useTab` and `tabSize`. */
	config: Record<string, unknown> = {};
	configDir = ".obsidian";
	data = new Map<string, string>();
	index = new Map<string, TAbstractFile>();
	/** Lets a test break single operations, e.g. `(op, path) => op === "modify" && path === "a.md"`. */
	failOn: (op: "read" | "modify" | "create" | "write", path: string) => boolean = () => false;
	handlers = new Map<string, ((...args: unknown[]) => void)[]>();

	adapter = {
		exists: async (path: string) => this.data.has(path) || this.index.has(path),
		read: async (path: string) => {
			this.check("read", path);
			if (!this.data.has(path)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
			return this.data.get(path)!;
		},
		write: async (path: string, text: string) => {
			this.check("write", path);
			this.data.set(path, text);
		},
		rename: async (from: string, to: string) => {
			this.data.set(to, await this.adapter.read(from));
			this.data.delete(from);
		},
	};

	getName = () => "test-vault";
	getAbstractFileByPath = (path: string) => this.index.get(path) ?? null;
	getAllLoadedFiles = () => [new TFolder("/"), ...this.index.values()];
	getFiles = () => [...this.index.values()].filter((entry) => entry instanceof TFile);

	getFileByPath(path: string): TFile | null {
		const file = this.index.get(path);
		return file instanceof TFile ? file : null;
	}

	async cachedRead(file: TFile): Promise<string> {
		return this.adapter.read(file.path);
	}

	async modify(file: TFile, text: string): Promise<void> {
		this.check("modify", file.path);
		this.data.set(file.path, text);
		file.stat.mtime = Date.now();
		this.trigger("modify", file);
	}

	/** Like Obsidian, nothing else gets between reading and writing. */
	async process(file: TFile, change: (text: string) => string): Promise<string> {
		await this.adapter.read(file.path);
		const text = change(this.data.get(file.path)!);
		await this.modify(file, text);
		return text;
	}

	async create(path: string, text: string): Promise<TFile> {
		this.check("create", path);
		if (this.index.has(path)) throw new Error("File already exists.");
		this.checkFolder(path);
		const file = new TFile(path);
		file.stat.ctime = file.stat.mtime = Date.now();
		this.addToIndex(file);
		this.data.set(path, text);
		this.trigger("create", file);
		return file;
	}

	async createFolder(path: string): Promise<TFolder> {
		if (this.index.has(path)) throw new Error("Folder already exists.");
		const folder = new TFolder(path);
		this.addToIndex(folder);
		return folder;
	}

	/** Like Obsidian, a renamed folder reports itself and then everything in it. */
	async rename(file: TAbstractFile, newPath: string): Promise<void> {
		if (this.index.has(newPath)) throw new Error("Destination file already exists!");
		this.checkFolder(newPath);
		const root = file.path;
		const moved = [...this.index.values()].filter((entry) => entry === file || entry.path.startsWith(`${root}/`));
		const oldPaths = moved.map((entry) => entry.path);
		for (const entry of moved) {
			const oldPath = entry.path;
			this.index.delete(oldPath);
			entry.path = newPath + oldPath.slice(root.length);
			entry.name = entry.path.split("/").pop()!;
			this.addToIndex(entry);
			if (this.data.has(oldPath)) {
				this.data.set(entry.path, this.data.get(oldPath)!);
				this.data.delete(oldPath);
			}
		}
		moved.forEach((entry, index) => this.trigger("rename", entry, oldPaths[index]));
	}

	/** Files moved to the system trash, by their former path. */
	trashed = new Map<string, string>();

	async trash(file: TAbstractFile, _system: boolean): Promise<void> {
		this.trashed.set(file.path, this.data.get(file.path)!);
		this.index.delete(file.path);
		this.data.delete(file.path);
		this.trigger("delete", file);
	}

	on(name: string, callback: (...args: unknown[]) => void) {
		this.handlers.set(name, [...(this.handlers.get(name) ?? []), callback]);
		return {};
	}

	private trigger(name: string, ...args: unknown[]) {
		for (const callback of this.handlers.get(name) ?? []) callback(...args);
	}

	private check(op: "read" | "modify" | "create" | "write", path: string) {
		if (this.failOn(op, path)) throw new Error(`EIO: ${op} ${path}`);
	}

	private checkFolder(path: string) {
		const folder = path.split("/").slice(0, -1).join("/");
		if (folder !== "" && !this.index.has(folder)) throw new Error(`ENOENT: no such folder "${folder}"`);
	}

	private addToIndex(entry: TAbstractFile) {
		const folderPath = entry.path.split("/").slice(0, -1).join("/");
		if (folderPath !== "" && !this.index.has(folderPath)) this.addToIndex(new TFolder(folderPath));
		entry.parent = (this.index.get(folderPath) as TFolder) ?? new TFolder("/");
		this.index.set(entry.path, entry);
	}
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/;

export class App {
	vault = new Vault();
	plugins: { plugins: Record<string, unknown> } = { plugins: {} };
	storage = new Map<string, unknown>();
	workspaceHandlers = new Map<string, () => void>();

	workspace = {
		onLayoutReady: (callback: () => void) => callback(),
		on: (name: string, callback: () => void) => this.workspaceHandlers.set(name, callback),
	};

	metadataCache = {
		getFileCache: (file: TFile) => {
			const match = this.vault.data.get(file.path)?.match(FRONTMATTER);
			return { frontmatter: match ? YAML.parse(match[1]) : undefined };
		},
	};

	fileManager = {
		processFrontMatter: async (file: TFile, change: (frontmatter: Record<string, unknown>) => void) => {
			const text = await this.vault.cachedRead(file);
			const match = text.match(FRONTMATTER);
			const frontmatter = (match && YAML.parse(match[1])) || {};
			change(frontmatter);
			const body = match ? text.slice(match[0].length) : text;
			await this.vault.modify(file, `---\n${YAML.stringify(frontmatter)}---\n${body}`);
		},
	};

	loadLocalStorage = (key: string) => this.storage.get(key) ?? null;
	saveLocalStorage = (key: string, value: unknown) => this.storage.set(key, value);
}

/** Just enough of an element tree to find a button by its text and click it. */
export class Element {
	text = "";
	onclick?: () => void;
	children: Element[] = [];

	createEl(_tag: string, options: { text?: string; onclick?: () => void } = {}, callback?: (el: Element) => void) {
		const el = new Element();
		el.text = options.text ?? "";
		el.onclick = options.onclick;
		this.children.push(el);
		callback?.(el);
		return el;
	}

	createDiv(_options?: unknown, callback?: (el: Element) => void) {
		return this.createEl("div", {}, callback);
	}

	hide() {}
	addClass() {}
	removeClass() {}
	onClickEvent() {}

	all(): Element[] {
		return [this, ...this.children.flatMap((child) => child.all())];
	}
}

export class Notice {
	static shown: Notice[] = [];
	message: string | Element;
	messageEl = new Element();

	constructor(message: string | Element) {
		this.message = message;
		Notice.shown.push(this);
	}

	hide() {}
}

export class Modal {
	static opened: Modal[] = [];
	app: App;

	constructor(app: App) {
		this.app = app;
	}

	open() {
		Modal.opened.push(this);
	}

	close() {}
	setTitle() {}
}

export class Plugin {
	app: App;
	manifest: { id: string; dir: string };

	constructor(app: App, manifest: { id: string; dir: string }) {
		this.app = app;
		this.manifest = manifest;
	}

	async loadData(): Promise<unknown> {
		const path = `${this.manifest.dir}/data.json`;
		return (await this.app.vault.adapter.exists(path)) ? JSON.parse(await this.app.vault.adapter.read(path)) : null;
	}

	async saveData(data: unknown): Promise<void> {
		await this.app.vault.adapter.write(`${this.manifest.dir}/data.json`, JSON.stringify(data, null, 2));
	}

	addRibbonIcon = () => new Element();
	addCommand() {}
	addSettingTab() {}
	registerView() {}
	registerEvent() {}
	registerDomEvent() {}
	registerEditorExtension() {}
	registerMarkdownPostProcessor() {}
}

const known: Record<string | symbol, unknown> = {
	App,
	Modal,
	Notice,
	Plugin,
	TAbstractFile,
	TFile,
	TFolder,
	Platform: { isDesktopApp: false, isMobile: false },
	getLanguage: () => "en",
	normalizePath: (path: string) => path.replace(/[\\/]+/g, "/").replace(/^\/|\/$/g, ""),
	parseYaml: (text: string) => YAML.parse(text),
	stringifyYaml: (value: unknown) => YAML.stringify(value),
};

/** What `require("obsidian")` returns inside the bundle. */
export const obsidian = new Proxy(known, {
	get: (target, name) => (name === "__esModule" ? undefined : (target[name] ??= class {})),
});
