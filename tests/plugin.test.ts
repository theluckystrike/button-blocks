import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, TFile } from 'obsidian-test-mocks/obsidian';
import * as obsidian from 'obsidian';
import ButtonBlocksPlugin from '../src/main';
import { DEFAULT_SETTINGS, normalizeSettings, setPath } from '../src/settings';
import { bindPro, resetPro } from '../src/pro';
import { commandRunner, COMMANDS_MISSING } from '../src/adapter';
import { parseButton, type ButtonArgs } from '../src/parse';
import type { Target } from '../src/edit';
import manifest from '../manifest.json';

const BODY_APPEND = 'name Add\ntype append text\naction added';

function note(body: string, id = 'b'): string {
	return `# Note\nfirst\n\`\`\`button\n${body}\n\`\`\`\n^button-${id}\nlast\n`;
}

async function setup(files: Record<string, string>, data?: unknown) {
	const app = App.createConfigured__({ files });
	const plugin = new ButtonBlocksPlugin(app as never, manifest as never);
	if (data !== undefined) (plugin as unknown as { data__: unknown }).data__ = data;
	await plugin.loadSettings();
	const notices: string[] = [];
	const pro: string[] = [];
	plugin.deps = ((orig) => () => ({ ...orig.call(plugin), notice: (m: string) => notices.push(m), proNotice: (l: string) => pro.push(l) }))(plugin.deps);
	const opened: string[] = [];
	plugin.openUrl = (u) => opened.push(u);
	const ran: string[] = [];
	plugin.runner = {
		list: () => [
			{ id: 'editor:toggle-bold', name: 'Toggle bold' },
			{ id: 'app:open-settings', name: 'Open settings' },
		],
		run: (id) => {
			ran.push(id);
			return true;
		},
	};
	return { app, plugin, notices, pro, opened, ran };
}

function args(body: string): ButtonArgs {
	const p = parseButton(body);
	if (!p.args) throw new Error(p.errors.join(' '));
	return p.args;
}

async function read(app: App, path: string): Promise<string> {
	const f = app.vault.getFileByPath(path);
	if (!f) throw new Error(`no ${path}`);
	return app.vault.read(f);
}

async function click(ctx: Awaited<ReturnType<typeof setup>>, body: string, path = 'N.md', id: string | null = 'b', hint = 2) {
	const t: Target = { body, id, hint };
	return ctx.plugin.click(args(body), t, path);
}

afterEach(() => {
	resetPro();
	vi.restoreAllMocks();
});

describe('settings', () => {
	it('loads defaults with no data.json', async () => {
		const { plugin } = await setup({});
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings('junk')).toEqual(DEFAULT_SETTINGS);
	});
	it('keeps nested defaults when data.json has one key', async () => {
		const { plugin } = await setup({}, { doneNotice: true });
		expect(plugin.settings).toEqual({ ...DEFAULT_SETTINGS, doneNotice: true });
		const part = normalizeSettings({ calc: { prefix: '= ' } });
		expect(part.calc).toEqual({ decimals: 4, prefix: '= ' });
		expect(part.template).toEqual(DEFAULT_SETTINGS.template);
		expect(normalizeSettings({ calc: { decimals: 99 }, template: { dateFormat: '' } })).toEqual(DEFAULT_SETTINGS);
	});
	it('writes a dotted key', () => {
		expect(setPath(DEFAULT_SETTINGS, 'calc.decimals', 2).calc.decimals).toBe(2);
		expect(DEFAULT_SETTINGS.calc.decimals).toBe(4);
	});
});

describe('text buttons write through vault.process', () => {
	it('appends once, and the rest of the note stays the same', async () => {
		const ctx = await setup({ 'N.md': note(BODY_APPEND) });
		const before = await read(ctx.app, 'N.md');
		expect(await click(ctx, BODY_APPEND)).toEqual({ ok: true });
		expect(await read(ctx.app, 'N.md')).toBe(before + 'added\n');
	});

	it('keeps an edit made between the click and the write', async () => {
		const ctx = await setup({ 'N.md': note(BODY_APPEND) });
		const vault = ctx.app.vault;
		const file = vault.getFileByPath('N.md')!;
		const stale = await vault.read(file);
		// Another edit lands while the button reads the note. A read then a later write would lose it.
		// The edit lands at the first read the button makes, whichever API it uses.
		let done = false;
		const sneak = async () => {
			if (!done) {
				done = true;
				await origModify(file, stale.replace('first', 'first EDITED'));
			}
		};
		const origModify = vault.modify.bind(vault);
		const origProcess = vault.process.bind(vault);
		vi.spyOn(vault, 'cachedRead').mockImplementation(async () => {
			await sneak();
			return stale;
		});
		vi.spyOn(vault, 'read').mockImplementation(async () => {
			await sneak();
			return stale;
		});
		const proc = vi.spyOn(vault, 'process').mockImplementation(async (f, fn, o) => {
			await sneak();
			vi.mocked(vault.read).mockRestore();
			vi.mocked(vault.cachedRead).mockRestore();
			return origProcess(f, fn, o);
		});
		await click(ctx, BODY_APPEND);
		const after = await read(ctx.app, 'N.md');
		expect(after).toContain('first EDITED');
		expect(after).toContain('added');
		expect(proc).toHaveBeenCalledTimes(1);
	});

	it('a double click while busy appends only once', async () => {
		const ctx = await setup({ 'N.md': note(BODY_APPEND) });
		const before = await read(ctx.app, 'N.md');
		const a = click(ctx, BODY_APPEND);
		const b = click(ctx, BODY_APPEND);
		expect(await b).toBeNull();
		await a;
		expect(await read(ctx.app, 'N.md')).toBe(before + 'added\n');
		expect(ctx.plugin.busy.size).toBe(0);
	});

	it('remove true deletes only the button', async () => {
		const body = 'name Once\ntype prepend text\naction top\nremove true';
		const ctx = await setup({ 'N.md': note(body) });
		await click(ctx, body);
		expect(await read(ctx.app, 'N.md')).toBe('top\n# Note\nfirst\nlast\n');
	});

	it('replace past the end changes nothing and shows a notice', async () => {
		const body = 'name R\ntype append text\naction X\nreplace [1, 99]';
		const ctx = await setup({ 'N.md': note(body) });
		const before = await read(ctx.app, 'N.md');
		const r = await click(ctx, body);
		expect(r?.ok).toBe(false);
		expect(await read(ctx.app, 'N.md')).toBe(before);
		expect(ctx.notices.join(' ')).toContain('Nothing changed');
	});

	it('replace [+1, +1] replaces the line under the button', async () => {
		const body = 'name R\ntype append text\naction X\nreplace [+1, +1]';
		const ctx = await setup({ 'N.md': note(body) });
		await click(ctx, body);
		expect(await read(ctx.app, 'N.md')).toBe(note(body).replace('last\n', 'X\n'));
	});
});

describe('note() buttons', () => {
	it('makes a new note next to the current note', async () => {
		const body = 'name New\ntype note(Idea, tab) text\naction hello';
		const ctx = await setup({ 'f/N.md': note(body) });
		await click(ctx, body, 'f/N.md');
		expect(await read(ctx.app, 'f/Idea.md')).toBe('hello');
	});
	it('never overwrites an existing note', async () => {
		const body = 'name New\ntype note(Idea) text\naction hello';
		const ctx = await setup({ 'N.md': note(body), 'Idea.md': 'my data' });
		await click(ctx, body);
		expect(await read(ctx.app, 'Idea.md')).toBe('my data');
		expect(ctx.notices.join(' ')).toContain('nothing is written');
	});
	it('refuses a title with a path part', async () => {
		for (const title of ['../outside', 'a/../b', '/abs', 'a\\b', 'x:y']) {
			const body = `name New\ntype note(${title}) text\naction hello`;
			const ctx = await setup({ 'f/N.md': note(body) });
			const create = vi.spyOn(ctx.app.vault, 'create');
			const r = await click(ctx, body, 'f/N.md');
			expect(r?.ok, title).toBe(false);
			expect(create).not.toHaveBeenCalled();
		}
	});
});

describe('command and link buttons', () => {
	it('runs a command by its name', async () => {
		const body = 'name B\ntype command\naction Toggle bold';
		const ctx = await setup({ 'N.md': note(body) });
		await click(ctx, body);
		expect(ctx.ran).toEqual(['editor:toggle-bold']);
	});
	it('shows a notice for an unknown command and runs nothing', async () => {
		const body = 'name B\ntype command\naction Format my disk';
		const ctx = await setup({ 'N.md': note(body) });
		const r = await click(ctx, body);
		expect(r?.ok).toBe(false);
		expect(ctx.ran).toEqual([]);
		expect(ctx.notices[0]).toContain('No command has the name');
	});
	it('shows a notice when app.commands is missing, and does not throw', async () => {
		const body = 'name B\ntype command\naction Toggle bold\nremove true';
		const ctx = await setup({ 'N.md': note(body) });
		const before = await read(ctx.app, 'N.md');
		ctx.plugin.runner = commandRunner({} as never);
		const r = await click(ctx, body);
		expect(r).toEqual({ ok: false, error: COMMANDS_MISSING });
		expect(ctx.notices).toEqual([COMMANDS_MISSING]);
		expect(await read(ctx.app, 'N.md')).toBe(before);
	});
	it('the real runner finds commands through listCommands', () => {
		const exec = vi.fn(() => true);
		const r = commandRunner({ commands: { listCommands: () => [{ id: 'a:b', name: 'A: B' }], executeCommandById: exec } } as never);
		expect(r.list()).toEqual([{ id: 'a:b', name: 'A: B' }]);
		expect(r.run('a:b')).toBe(true);
		expect(exec).toHaveBeenCalledWith('a:b');
	});
	it('opens https and refuses javascript:', async () => {
		const good = 'name L\ntype link\naction https://obsidian.md';
		const bad = 'name L\ntype link\naction javascript:alert(1)';
		const ctx = await setup({ 'N.md': note(good) });
		await click(ctx, good);
		await click(ctx, bad);
		expect(ctx.opened).toEqual(['https://obsidian.md']);
		expect(ctx.notices.join(' ')).toContain('This link is not opened');
	});
});

describe('Pro gate', () => {
	it('a template or calculate button does nothing without Pro', async () => {
		const tpl = 'name T\ntype append template\naction Templates/Day';
		const calc = 'name C\ntype calculate\naction 1 + 1';
		const ctx = await setup({ 'N.md': note(tpl), 'Templates/Day.md': 'hi {{title}}' });
		const before = await read(ctx.app, 'N.md');
		await click(ctx, tpl);
		await click(ctx, calc);
		expect(await read(ctx.app, 'N.md')).toBe(before);
		expect(ctx.pro).toEqual(['Template buttons are a Pro feature.', 'Calculate buttons are a Pro feature.']);
	});
	it('with Pro, a template is filled and a calculation goes under the button', async () => {
		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		const tpl = 'name T\ntype append template\naction Templates/Day';
		const ctx = await setup({ 'N.md': note(tpl), 'Templates/Day.md': 'hi {{title}}' });
		await click(ctx, tpl);
		expect(await read(ctx.app, 'N.md')).toBe(note(tpl) + 'hi N\n');
		const calc = 'name C\ntype calculate\naction 2 * 3';
		const ctx2 = await setup({ 'N.md': note(calc) });
		await click(ctx2, calc);
		expect(await read(ctx2.app, 'N.md')).toBe(note(calc).replace('^button-b\n', '^button-b\n\nResult: 6\n'));
	});
	it('with Pro, a template outside the vault is refused', async () => {
		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		const tpl = 'name T\ntype append template\naction ../../secret';
		const ctx = await setup({ 'N.md': note(tpl) });
		const before = await read(ctx.app, 'N.md');
		const r = await click(ctx, tpl);
		expect(r?.ok).toBe(false);
		expect(await read(ctx.app, 'N.md')).toBe(before);
	});
	it('the vault check lists problems', async () => {
		const ctx = await setup({ 'N.md': note('name B\ntype command\naction Nope') + 'see `button-gone`\n', 'M.md': '```button\nname X\n```\n' });
		const { items, files } = await ctx.plugin.checkVault();
		expect(files).toBe(2);
		expect(items.map((i) => i.problem).join(' | ')).toMatch(/No command has the name "Nope".*inline button gone|inline button gone.*No command/s);
		expect(items.some((i) => i.path === 'M.md')).toBe(true);
	});
});

describe('rendering', () => {
	it('a malformed block renders an error chip and does not throw', async () => {
		const { plugin } = await setup({ 'N.md': '' });
		const el = document.createElement('div');
		const ctxThrows = { sourcePath: 'N.md', getSectionInfo: () => { throw new Error('boom'); } };
		expect(() => plugin.renderBlock('type ???\n\u0000', el, ctxThrows as never)).not.toThrow();
		expect(el.querySelector('.bb-error')?.textContent).toContain('Button error');
		const el2 = document.createElement('div');
		plugin.renderBlock('garbage', el2, { sourcePath: 'N.md', getSectionInfo: () => null } as never);
		expect(el2.querySelector('.bb-error')).not.toBeNull();
	});
	it('a valid block renders a button with its id from the section', async () => {
		const text = note(BODY_APPEND);
		const { plugin } = await setup({ 'N.md': text });
		const el = document.createElement('div');
		plugin.renderBlock(BODY_APPEND, el, { sourcePath: 'N.md', getSectionInfo: () => ({ text, lineStart: 2, lineEnd: 6 }) } as never);
		expect(el.querySelector('button.bb-button')?.textContent).toBe('Add');
	});
	it('inline buttons render, and an unknown id gives an error chip', async () => {
		const text = note(BODY_APPEND, 'add') + 'Here `button-add` and `button-add` and `button-none`\n';
		const { plugin } = await setup({ 'N.md': text });
		const el = document.createElement('p');
		el.innerHTML = 'Here <code>button-add</code> and <code>button-add</code> and <code>button-none</code>';
		const codes = Array.from(el.querySelectorAll('code'));
		await plugin.fillInline(codes, 'N.md');
		expect(el.querySelectorAll('button.bb-button')).toHaveLength(2);
		expect(el.querySelector('.bb-error')?.textContent).toBe('No button has the id none in this note.');
	});
});

describe('module', () => {
	it('uses no internal command API outside adapter.ts', async () => {
		const fs = await import('node:fs');
		for (const f of fs.readdirSync('src').filter((x) => x.endsWith('.ts') && x !== 'adapter.ts')) expect(fs.readFileSync(`src/${f}`, 'utf8'), f).not.toMatch(/executeCommandById|\.commands\./);
		expect(obsidian).toBeDefined();
		expect(TFile).toBeDefined();
	});
});

describe('R1B fixes in the plugin', () => {
	it('a click when the section info throws does not throw, and a lone block still works', async () => {
		const ctx = await setup({ 'N.md': note(BODY_APPEND) });
		const before = await read(ctx.app, 'N.md');
		const el = document.createElement('div');
		ctx.plugin.renderBlock(BODY_APPEND, el, { sourcePath: 'N.md', getSectionInfo: () => { throw new Error('boom'); } } as never);
		const errors: unknown[] = [];
		const onErr = (e: ErrorEvent) => errors.push(e.error);
		window.addEventListener('error', onErr);
		el.querySelector('button')!.click();
		for (let i = 0; i < 30 && (await read(ctx.app, 'N.md')) === before; i++) await new Promise((r) => setTimeout(r, 10));
		window.removeEventListener('error', onErr);
		expect(errors).toEqual([]);
		expect(await read(ctx.app, 'N.md')).toBe(before + 'added\n');
	});

	it('D3 templater true writes nothing and shows a notice', async () => {
		const body = 'name Add Current Time\ntype line(1) text\naction <% tp.date.now("HH:mm:ss") %>\nreplace [1,1]\ntemplater true';
		const ctx = await setup({ 'N.md': note(body) });
		const before = await read(ctx.app, 'N.md');
		const r = await click(ctx, body);
		expect(r?.ok).toBe(false);
		expect(await read(ctx.app, 'N.md')).toBe(before);
		expect(ctx.notices.join(' ')).toContain('does not run Templater commands');
	});

	it('D5 a template is found in the Templates folder and by its name', async () => {
		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		const tpl = 'name Log\ntype append template\naction Hourly Log';
		const ctx = await setup({ 'N.md': note(tpl), 'Tpl/Hourly Log.md': 'log {{title}}' });
		const orig = ctx.plugin.deps.bind(ctx.plugin);
		ctx.plugin.deps = () => ({ ...orig(), templateFolders: () => ['Tpl'] });
		// No link lookup here, so only the folder search can find it.
		ctx.app.metadataCache.getFirstLinkpathDest = () => null;
		await click(ctx, tpl);
		expect(await read(ctx.app, 'N.md')).toBe(note(tpl) + 'log N\n');
		const ctx2 = await setup({ 'N.md': note(tpl), 'Deep/Folder/Hourly Log.md': 'deep' });
		await click(ctx2, tpl);
		expect(await read(ctx2.app, 'N.md')).toBe(note(tpl) + 'deep\n');
	});

	it('D1 the click reads the block position at click time', async () => {
		const body = 'name Done\ntype line(+1) text\naction X';
		const blk = '```button\n' + body + '\n```\n';
		const text = 'a\n' + blk + 'm\n' + blk + 'z\n';
		const ctx = await setup({ 'N.md': text });
		let info = { text, lineStart: 7, lineEnd: 11 };
		const el = document.createElement('div');
		ctx.plugin.renderBlock(body, el, { sourcePath: 'N.md', getSectionInfo: () => info } as never);
		// Lines are added above. Obsidian gives the new position of the same element.
		const file = ctx.app.vault.getFileByPath('N.md')!;
		const moved = 'n1\nn2\nn3\nn4\n' + text;
		await ctx.app.vault.modify(file, moved);
		info = { text: moved, lineStart: 11, lineEnd: 15 };
		el.querySelector('button')!.click();
		for (let i = 0; i < 20 && ctx.plugin.busy.size === 0 && (await read(ctx.app, 'N.md')) === moved; i++) await new Promise((r) => setTimeout(r, 10));
		for (let i = 0; i < 20 && ctx.plugin.busy.size > 0; i++) await new Promise((r) => setTimeout(r, 10));
		expect(await read(ctx.app, 'N.md')).toBe(moved.replace(/```\nz\n$/, '```\nX\nz\n'));
	});
});
