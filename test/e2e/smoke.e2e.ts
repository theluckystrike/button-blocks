import { browser, expect } from '@wdio/globals';
import { pluginId, reloadPlugin } from './load';

interface ClickResult {
	before: string;
	after: string;
	buttons: number;
	errors: string[];
	notices: string[];
}

/** Opens a note in Reading view, clicks button number index, waits, and gives the note text before and after. */
async function clickIn(path: string, index = 0, settle = 800): Promise<ClickResult> {
	return browser.executeObsidian(
		async ({ app, obsidian }, path, index, settle) => {
			const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof obsidian.TFile)) throw new Error(`no ${path}`);
			const before = await app.vault.read(file);
			const leaf = app.workspace.getLeaf(false);
			await leaf.setViewState({ type: 'markdown', state: { file: path, mode: 'preview' }, active: true });
			await wait(1200);
			const root = leaf.view.containerEl;
			const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.markdown-preview-view button.bb-button'));
			const errors = Array.from(root.querySelectorAll('.markdown-preview-view .bb-error')).map((e) => e.textContent ?? '');
			document.querySelectorAll('.notice').forEach((n) => n.remove());
			buttons[index]?.click();
			await wait(settle);
			const notices = Array.from(document.querySelectorAll('.notice')).map((n) => n.textContent ?? '');
			const after = await app.vault.read(file);
			return { before, after, buttons: buttons.length, errors, notices };
		},
		path,
		index,
		settle,
	);
}

describe(`${pluginId} smoke test`, function () {
	it('is enabled and reloads with no console errors', async function () {
		const state = await reloadPlugin(pluginId);
		expect(state).toEqual({ enabled: true, reloaded: true, errors: [] });
	});

	it('an append button adds one line and keeps the rest', async function () {
		const r = await clickIn('Append.md');
		expect(r.buttons).toBe(1);
		expect(r.after).toBe(`${r.before}Added by the button\n`);
	});

	it('remove true prepends, then deletes only the button and its id line', async function () {
		const r = await clickIn('Remove.md');
		const expected = `Started\n${r.before.replace('```button\nname Done\ntype prepend text\naction Started\nremove true\n```\n^button-done\n', '')}`;
		expect(r.after).toBe(expected);
	});

	it('an unknown command shows a notice and changes nothing', async function () {
		const r = await clickIn('Command.md');
		expect(r.after).toBe(r.before);
		expect(r.notices.join(' ')).toContain('No command has the name');
	});

	it('a javascript link is refused', async function () {
		const r = await clickIn('Link.md');
		expect(r.after).toBe(r.before);
		expect(r.notices.join(' ')).toContain('This link is not opened');
	});

	it('inline buttons render, a missing id and a malformed block show error chips', async function () {
		const r = await clickIn('Inline.md');
		expect(r.buttons).toBeGreaterThanOrEqual(2);
		expect(r.errors.join(' ')).toContain('No button has the id missing in this note.');
		expect(r.errors.join(' ')).toContain('Button error.');
		expect(r.after).toContain('Inline was clicked');
	});

	it('note() never overwrites an existing note', async function () {
		const r = await clickIn('NewNote.md');
		const existing = await browser.executeObsidian(async ({ app }) => app.vault.adapter.read('Existing.md'));
		expect(existing).toBe('Do not overwrite me.\n');
		expect(r.notices.join(' ')).toContain('nothing is written');
	});

	it('a button in a nested callout finds its block and keeps the "> > " prefix', async function () {
		const r = await clickIn('Callout.md');
		expect(r.buttons).toBe(1);
		expect(r.after).toBe(r.before.replace('> > ```\n> > end', '> > ```\n> > Done in the callout\n> > end'));
	});

	it('note(Folder/Title) makes the folders and the note from the vault root', async function () {
		const r = await clickIn('FolderNote.md');
		expect(r.after).toBe(r.before);
		const made = await browser.executeObsidian(async ({ app }) => app.vault.adapter.read('Made/Deep/Idea.md'));
		expect(made).toBe('Made in a folder');
	});

	it('a chain button runs its steps in sequence', async function () {
		const r = await clickIn('Chain.md', 0, 2500);
		expect(r.buttons).toBe(1);
		expect(r.notices.join(' ')).toBe('');
		expect(r.after).toBe(r.before.replace('```\nTail\n', '```\nChain step two\nTail\nChain step one\n'));
	});
});
