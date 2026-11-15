import { Modal, Notice, Plugin, TFile, type App, type MarkdownPostProcessorContext } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { createGitHubSponsors } from './license/github-obsidian';
import { SPONSORS, bindPro, isPro, proNotice, resetPro } from './pro';
import { DEFAULT_SETTINGS, PRO_LEADS, ButtonBlocksSettingTab, normalizeSettings, type ButtonBlocksSettings } from './settings';
import { commandRunner, findCommand, templateFolders, type CommandRunner } from './adapter';
import { INLINE, findBlocks, inlineButtonIds, parseButton, quoteDepth, splitLines, type ButtonArgs } from './parse';
import { formatDate, safeTemplatePath, type Target } from './edit';
import { runButton, type Deps, type Outcome } from './actions';

/** How often to ask the license state whether a check is due. It sends a request only when signed in and due (7 days). */
const PRO_TICK_MS = 6 * 60 * 60 * 1000;
const ID_AFTER = /^\s*\^button-([\w-]{1,64})\s*$/;

/** One problem that the vault check found. */
export interface CheckItem {
	path: string;
	line: number;
	problem: string;
}

class CheckModal extends Modal {
	constructor(
		app: App,
		private readonly items: CheckItem[],
		private readonly files: number,
	) {
		super(app);
	}
	onOpen(): void {
		this.setTitle('Check buttons in vault');
		const { contentEl } = this;
		contentEl.createEl('p', { text: this.items.length === 0 ? `No problems in ${this.files} notes.` : `${this.items.length} problems in ${this.files} notes.` });
		const ul = contentEl.createEl('ul', { cls: 'bb-check-list' });
		for (const it of this.items.slice(0, 500)) ul.createEl('li', { text: `${it.path} line ${it.line + 1}. ${it.problem}` });
	}
	onClose(): void {
		this.contentEl.empty();
	}
}

export default class ButtonBlocksPlugin extends Plugin {
	settings: ButtonBlocksSettings = normalizeSettings(DEFAULT_SETTINGS);
	/** GitHub Sponsors Pro state. Created in onload; null before that. */
	pro: SponsorsManager | null = null;
	/** Command access. Tests replace it. */
	runner: CommandRunner = commandRunner(this.app);
	/** Opens an allowed link. Tests replace it. */
	openUrl: (url: string) => void = (url) => {
		window.open(url, '_blank');
	};
	/** Writes to the clipboard. Tests replace it. */
	copyText: (text: string) => Promise<void> = (text) => navigator.clipboard.writeText(text);
	/** Buttons whose action still runs. A second click on one of them does nothing. */
	readonly busy = new Set<string>();
	private settingTab: ButtonBlocksSettingTab | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();
		// No request here: a Pro request needs a GitHub sign in first (Settings, Pro, Sign in with GitHub).
		const pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		pro.init();
		this.pro = pro;
		bindPro(pro);
		this.register(pro.onChange(() => this.settingTab?.update()));
		this.settingTab = new ButtonBlocksSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.registerMarkdownCodeBlockProcessor('button', (source, el, ctx) => this.renderBlock(source, el, ctx));
		this.registerMarkdownPostProcessor((el, ctx) => this.renderInline(el, ctx));

		this.addCommand({
			id: 'check-vault',
			name: 'Check buttons in vault',
			callback: () => {
				if (!isPro()) {
					proNotice(PRO_LEADS.check);
					return;
				}
				void this.checkVault().then(({ items, files }) => new CheckModal(this.app, items, files).open());
			},
		});

		this.app.workspace.onLayoutReady(() => {
			void pro.refresh();
			this.registerInterval(window.setInterval(() => void pro.refresh(), PRO_TICK_MS));
		});
	}

	onunload(): void {
		resetPro();
	}

	async loadSettings(): Promise<void> {
		this.settings = normalizeSettings(await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	deps(): Deps {
		return {
			app: this.app,
			runner: this.runner,
			openUrl: (u) => this.openUrl(u),
			copyText: (t) => this.copyText(t),
			isPro,
			proNotice: (lead) => {
				proNotice(lead);
			},
			notice: (msg) => {
				new Notice(msg);
			},
			settings: () => this.settings,
			templateFolders: () => templateFolders(this.app),
			formatDate: (fmt) => formatDate(new Date(), fmt),
		};
	}

	/** Runs a click. A click on a button whose action still runs does nothing. */
	async click(args: ButtonArgs, target: Target, path: string): Promise<Outcome | null> {
		const key = `${path}\u0000${target.id ?? ''}\u0000${target.body}`;
		if (this.busy.has(key)) return null;
		this.busy.add(key);
		try {
			const r = await runButton(this.deps(), args, target, path);
			return r.ok ? { ok: true } : r;
		} catch (err) {
			const error = `The button failed. ${err instanceof Error ? err.message : String(err)}`;
			new Notice(error);
			return { ok: false, error };
		} finally {
			this.busy.delete(key);
		}
	}

	/** Draws a button, or an error chip for a block that is not valid. Never throws. */
	drawButton(container: HTMLElement, source: string, target: Target | (() => Target), path: string, inline: boolean): void {
		const parsed = parseButton(source);
		if (!parsed.args) {
			errorChip(container, `Button error. ${parsed.errors.join(' ')}`);
			return;
		}
		const args = parsed.args;
		const wrap = inline ? container.createSpan({ cls: 'bb-inline' }) : container.createDiv({ cls: ['bb-wrap', args.align ? `bb-align-${args.align}` : 'bb-align-left'] });
		const btn = wrap.createEl('button', { text: args.name, cls: ['bb-button', ...(args.color ? [`bb-${args.color}`] : []), ...args.cls] });
		if (args.width) btn.setCssProps({ '--bb-width': args.width });
		if (args.height) btn.setCssProps({ '--bb-height': args.height });
		if (parsed.warnings.length > 0) btn.setAttr('title', parsed.warnings.join(' '));
		btn.addEventListener('click', (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			btn.addClass('bb-busy');
			void this.click(args, typeof target === 'function' ? target() : target, path).finally(() => btn.removeClass('bb-busy'));
		});
	}

	renderBlock(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
		try {
			// The block position is read again at click time. Lines added above the block after the render
			// would make a render-time position point at another block with the same text.
			const targetNow = (): Target => {
				let info: ReturnType<typeof ctx.getSectionInfo> = null;
				try {
					info = ctx.getSectionInfo(el);
				} catch {
					info = null;
				}
				if (!info) return { body: source, id: null, hint: -1 };
				const lines = splitLines(info.text);
				// In a callout the section is the whole callout, not the block. Give its range, and no id.
				if (quoteDepth(lines[info.lineStart] ?? '') > 0) return { body: source, id: null, hint: info.lineStart, hintEnd: info.lineEnd };
				const m = ID_AFTER.exec(lines[info.lineEnd + 1] ?? '');
				return { body: source, id: m ? m[1]! : null, hint: info.lineStart };
			};
			this.drawButton(el, source, targetNow, ctx.sourcePath, false);
		} catch (err) {
			errorChip(el, `Button error. ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** Replaces `button-id` inline code with the button that has ^button-id in the same note. */
	renderInline(el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
		const codes = Array.from(el.querySelectorAll('code')).filter((c) => !c.closest('pre') && INLINE.test(c.textContent ?? ''));
		if (codes.length === 0) return;
		void this.fillInline(codes, ctx.sourcePath);
	}

	async fillInline(codes: HTMLElement[], path: string): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		const text = file instanceof TFile ? await this.app.vault.cachedRead(file) : '';
		const blocks = findBlocks(splitLines(text));
		for (const code of codes) {
			const id = INLINE.exec(code.textContent ?? '')?.[1] ?? '';
			const span = createSpan({ cls: 'bb-inline-host' });
			code.replaceWith(span);
			const block = blocks.find((b) => b.id === id);
			try {
				if (!block) errorChip(span, `No button has the id ${id} in this note.`);
				else this.drawButton(span, block.body, { body: block.body, id, hint: block.start }, path, true);
			} catch (err) {
				errorChip(span, `Button error. ${err instanceof Error ? err.message : String(err)}`);
			}
		}
	}

	/** Lists blocks that are not valid, unknown command names, missing templates and inline ids with no block. */
	async checkVault(): Promise<{ items: CheckItem[]; files: number }> {
		const items: CheckItem[] = [];
		const commands = this.runner.list();
		const files = this.app.vault.getMarkdownFiles();
		for (const file of files) {
			const text = await this.app.vault.cachedRead(file);
			if (!text.includes('button')) continue;
			const lines = splitLines(text);
			const blocks = findBlocks(lines);
			const ids = new Set(blocks.map((b) => b.id).filter((x): x is string => x !== null));
			for (const b of blocks) {
				const add = (problem: string) => items.push({ path: file.path, line: b.start, problem });
				const p = parseButton(b.body);
				if (!p.args) {
					add(p.errors.join(' '));
					continue;
				}
				const a = p.args;
				// A chain is checked step by step.
				for (const s of a.type.kind === 'chain' ? a.chain : [{ type: a.type, action: a.action }]) {
					if (s.type.kind === 'command' && commands && !findCommand(commands, s.action)) add(`No command has the name "${s.action}".`);
					if (s.type.kind === 'template') {
						const tp = safeTemplatePath(s.action);
						const found = tp ? [tp, ...templateFolders(this.app).map((f) => `${f}/${tp}`)].some((x) => this.app.vault.getFileByPath(x) instanceof TFile) || this.app.metadataCache.getFirstLinkpathDest(tp.replace(/\.md$/, ''), '') instanceof TFile : false;
						if (!found) add(`The template "${s.action}" is not in the vault.`);
					}
				}
				if (Array.isArray(a.remove)) for (const id of a.remove) if (!ids.has(id)) add(`The remove list names ${id}, and no button has that id.`);
			}
			lines.forEach((line, i) => {
				for (const id of inlineButtonIds(line)) if (!ids.has(id)) items.push({ path: file.path, line: i, problem: `The inline button ${id} has no block with that id.` });
			});
		}
		return { items, files: files.length };
	}
}

function errorChip(parent: HTMLElement, text: string): void {
	parent.createSpan({ cls: 'bb-error', text });
}
