// s1114a F5. D6: a button in a callout finds its own block, also in a nested callout, and keeps the ">" prefixes.
// D7: note(Folder/Title) makes the note in that folder from the vault root, like Buttons, and refuses paths that leave it.
import { describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import ButtonBlocksPlugin from '../src/main';
import { applyEdit, noteDest, type EditPlan, type Target } from '../src/edit';
import { findBlocks, parseButton, splitLines } from '../src/parse';
import manifest from '../manifest.json';

const B = 'name Done\ntype line(+1) text\naction X';
const line1 = (text = 'X'): EditPlan => ({ insert: { place: { kind: 'line', n: 1, relative: true }, text } });
const q = (prefix: string, body: string) => body.split('\n').map((l) => (l === '' ? prefix.trimEnd() : prefix + l));

function run(text: string, target: Target, plan: EditPlan): string {
	const r = applyEdit(text, target, plan);
	if (!r.ok) throw new Error(r.error);
	return r.text;
}

describe('D6 findBlocks in callouts', () => {
	it('finds a block in a callout, with the body and the id that Obsidian renders', () => {
		const lines = ['# T', '> [!note] Hi', ...q('> ', '```button\n' + B + '\n```\n^button-c'), 'after'];
		const [b] = findBlocks(lines);
		expect(b).toMatchObject({ start: 2, end: 6, idLine: 7, id: 'c', body: B, quote: '> ', depth: 1 });
	});
	it('finds a block in a nested callout', () => {
		const lines = ['> [!note]', '> > [!tip]', ...q('> > ', '```button\n' + B + '\n```'), '> outer', 'x'];
		const [b] = findBlocks(lines);
		expect(b).toMatchObject({ start: 2, end: 6, body: B, quote: '> > ', depth: 2 });
	});
	it('keeps a blank ">" line in the body, and finds the block after a blank ">" line', () => {
		const lines = ['> [!note]', '>', '> ```button', '> name A', '>', '> type command', '> action Toggle bold', '> ```'];
		const [b] = findBlocks(lines);
		expect(b?.body).toBe('name A\n\ntype command\naction Toggle bold');
		expect(parseButton(b!.body).args?.name).toBe('A');
	});
	it('works with CRLF line ends', () => {
		const text = ['> [!note]', '> ```button', ...q('> ', B), '> ```', '> ^button-c', ''].join('\r\n');
		const [b] = findBlocks(splitLines(text));
		expect(b).toMatchObject({ start: 1, end: 5, id: 'c', body: B });
	});
	it('does not take a fence that the callout ends before it closes, and finds the next block', () => {
		const lines = ['> ```button', '> name Open', 'outside', '```button', B, '```'];
		const blocks = findBlocks(lines);
		expect(blocks).toHaveLength(1);
		expect(blocks[0]).toMatchObject({ start: 3, depth: 0 });
	});
	it('skips a callout button inside an outer ```` fence', () => {
		const lines = ['````md', '> ```button', ...q('> ', B), '> ```', '````'];
		expect(findBlocks(lines)).toEqual([]);
	});
	it('takes an id line only at the same callout depth', () => {
		const lines = ['> ```button', ...q('> ', B), '> ```', '^button-c'];
		expect(findBlocks(lines)[0]).toMatchObject({ idLine: -1, id: null });
	});
});

describe('D6 clicks in callouts', () => {
	const note = ['# T', '> [!note] Tasks', ...q('> ', '```button\n' + B + '\n```\n^button-c'), '> keep', 'tail', ''].join('\n');
	const T: Target = { body: B, id: 'c', hint: 1, hintEnd: 8 };

	it('finds its block (was NOT_FOUND) and writes "> " on the new line', () => {
		expect(run(note, T, line1())).toBe(note.replace('> ^button-c\n', '> ^button-c\n> X\n'));
	});
	it('writes "> > " in a nested callout, and ">" for an empty line', () => {
		const n = ['> [!note]', '> > [!tip]', ...q('> > ', '```button\n' + B + '\n```'), '> > end', 'x'].join('\n');
		const out = run(n, { body: B, id: null, hint: 0, hintEnd: 7 }, line1('\nR = 6'));
		expect(out).toBe(n.replace('> > ```\n> > end', '> > ```\n> >\n> > R = 6\n> > end'));
	});
	it('keeps CRLF line ends and the prefix', () => {
		const crlf = note.replace(/\n/g, '\r\n');
		expect(run(crlf, T, line1())).toBe(crlf.replace('> ^button-c\r\n', '> ^button-c\r\n> X\r\n'));
	});
	it('remove true removes only its own lines and keeps the rest of the callout', () => {
		expect(run(note, T, { remove: true })).toBe(['# T', '> [!note] Tasks', '> keep', 'tail', ''].join('\n'));
	});
	it('replaces lines in the callout with the prefix, and refuses a range across the callout edge', () => {
		expect(run(note, T, { replace: { range: [{ n: 1, relative: true }, { n: 1, relative: true }], text: 'new' } })).toBe(note.replace('> keep', '> new'));
		expect(applyEdit(note, T, { replace: { range: [{ n: 1, relative: true }, { n: 2, relative: true }], text: 'new' } }).ok).toBe(false);
		// A range outside the callout gets no prefix.
		expect(run(note, T, { replace: { range: [{ n: 1, relative: false }, { n: 1, relative: false }], text: '# New' } })).toBe(note.replace('# T', '# New'));
	});
	it('append after a callout at the end of the note adds an empty line, so the text does not join the callout', () => {
		const n = ['# T', '> ```button', ...q('> ', B), '> ```', '> ^button-c'].join('\n');
		expect(run(n, { body: B, id: 'c', hint: 1, hintEnd: 6 }, { insert: { place: { kind: 'append' }, text: 'end' } })).toBe(n + '\n\nend');
	});
	it('with equal blocks, the callout section picks the block in it; two equal blocks in one callout change nothing', () => {
		const n = ['```button', B, '```', '> [!note]', '> ```button', ...q('> ', B), '> ```', 'z'].join('\n');
		expect(run(n, { body: B, id: null, hint: 5, hintEnd: 10 }, line1())).toBe(n.replace('> ```\nz', '> ```\n> X\nz'));
		const two = ['> [!note]', '> ```button', ...q('> ', B), '> ```', '>', '> ```button', ...q('> ', B), '> ```'].join('\n');
		expect(applyEdit(two, { body: B, id: null, hint: 0, hintEnd: 11 }, line1()).ok).toBe(false);
		// A stale section that holds no equal block changes nothing.
		expect(applyEdit(n, { body: B, id: null, hint: 1, hintEnd: 2 }, line1()).ok).toBe(false);
	});
});

async function setup(files: Record<string, string>) {
	const app = App.createConfigured__({ files });
	const plugin = new ButtonBlocksPlugin(app as never, manifest as never);
	await plugin.loadSettings();
	const notices: string[] = [];
	plugin.deps = ((orig) => () => ({ ...orig.call(plugin), notice: (m: string) => notices.push(m), proNotice: () => undefined }))(plugin.deps);
	return { app, plugin, notices };
}
async function read(app: App, path: string): Promise<string | null> {
	const f = app.vault.getFileByPath(path);
	return f ? app.vault.read(f) : null;
}
function noteWith(body: string): string {
	return `# N\n\`\`\`button\n${body}\n\`\`\`\n^button-b\n`;
}
async function clickNote(title: string, files: Record<string, string> = {}, kind = 'text', action = 'hello') {
	const body = `name New\ntype note(${title}) ${kind}\naction ${action}`;
	const ctx = await setup({ 'f/N.md': noteWith(body), ...files });
	const create = vi.spyOn(ctx.app.vault, 'create');
	const mkdir = vi.spyOn(ctx.app.vault, 'createFolder');
	const p = parseButton(body);
	const r = await ctx.plugin.click(p.args!, { body, id: 'b', hint: 1 }, 'f/N.md');
	return { ...ctx, r, create, mkdir };
}

describe('D6 click through the plugin', () => {
	it('a callout text button writes into its callout with the prefix', async () => {
		const text = ['# T', '> [!todo]', ...q('> ', '```button\n' + B + '\n```'), '> end', ''].join('\n');
		const ctx = await setup({ 'N.md': text });
		const r = await ctx.plugin.click(parseButton(B).args!, { body: B, id: null, hint: 1, hintEnd: 7 }, 'N.md');
		expect(r).toEqual({ ok: true });
		expect(await read(ctx.app, 'N.md')).toBe(text.replace('> ```\n> end', '> ```\n> X\n> end'));
	});
});

describe('D7 note(Folder/Title)', () => {
	it('makes the note in a folder from the vault root, and makes the folder when it is missing', async () => {
		const c = await clickNote('Inbox/Idea');
		expect(c.r).toEqual({ ok: true });
		expect(await read(c.app, 'Inbox/Idea.md')).toBe('hello');
		expect(c.mkdir).toHaveBeenCalledWith('Inbox');
	});
	it('makes each missing level of a nested folder and uses a folder that exists', async () => {
		const c = await clickNote('a/b/c/Idea', { 'a/old.md': 'x' });
		expect(await read(c.app, 'a/b/c/Idea.md')).toBe('hello');
		expect(c.mkdir.mock.calls.map((x) => x[0])).toEqual(['a/b', 'a/b/c']);
	});
	it('never overwrites an existing note in the folder', async () => {
		const c = await clickNote('Inbox/Idea', { 'Inbox/Idea.md': 'my data' });
		expect(await read(c.app, 'Inbox/Idea.md')).toBe('my data');
		expect(c.create).not.toHaveBeenCalled();
		expect(c.notices.join(' ')).toContain('nothing is written');
	});
	it('stops when a file has the name of a folder in the path', async () => {
		const c = await clickNote('Inbox/Idea', { Inbox: 'a file' });
		expect(c.r?.ok).toBe(false);
		expect(c.create).not.toHaveBeenCalled();
		expect(c.mkdir).not.toHaveBeenCalled();
	});
	it('fills {{title}} with the note name, not the folder path', async () => {
		const c = await clickNote('Inbox/Idea', { 'Templates/T.md': 'T {{title}}' }, 'template', 'Templates/T');
		// Template buttons are Pro. Free gives a Pro notice and makes nothing.
		expect(c.create).not.toHaveBeenCalled();
		expect(noteDest('f/N.md', 'Inbox/Idea')).toEqual({ folder: 'Inbox', path: 'Inbox/Idea.md' });
	});
	it('refuses traversal, absolute paths, backslashes, hidden folders and empty parts', async () => {
		const bad = ['../x', 'a/../b', 'a/..', '/abs/x', '//srv/x', 'a\\b', '..\\..\\x', 'C:/x', 'C:\\x', '.obsidian/x', 'a/.git/x', 'a//b', 'a/b/', 'a/./b', 'a/b\u0000c', 'a./b', 'x:y/z'];
		for (const t of bad) {
			expect(noteDest('f/N.md', t), t).toBeNull();
			const c = await clickNote(t);
			expect(c.r?.ok, t).toBe(false);
			expect(c.create, t).not.toHaveBeenCalled();
			expect(c.mkdir, t).not.toHaveBeenCalled();
		}
	});
	it('keeps note(Title) next to the current note', () => {
		expect(noteDest('f/g/N.md', 'Idea')).toEqual({ folder: 'f/g', path: 'f/g/Idea.md' });
		expect(noteDest('N.md', 'Idea')).toEqual({ folder: '', path: 'Idea.md' });
		expect(noteDest('N.md', 'bad\u0000')).toBeNull();
	});
});
