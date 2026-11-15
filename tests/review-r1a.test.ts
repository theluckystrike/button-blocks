// R1A-F5 reviewer probes (lanes/R1A-F5/r1af5-probe.test.ts) and tests for the reviewer faults R2, R8, R10, R11 and R12.
// Changed from the reviewer file: P2 4-space list (a known gap, not found, nothing written), 'Folder /T' (spaces are
// trimmed to a safe name) and the failed chain (earlier steps stay, as in Buttons).
import { afterEach, describe, expect, it } from 'vitest';
import { bindPro, resetPro } from '../src/pro';
import { App } from 'obsidian-test-mocks/obsidian';
import ButtonBlocksPlugin from '../src/main';
import { applyEdit, noteDest, type EditPlan, type Target } from '../src/edit';
import { findBlocks, parseButton, splitLines } from '../src/parse';
import manifest from '../manifest.json';

async function setup(files: Record<string, string>, path = 'N.md') {
	const app = App.createConfigured__({ files });
	const plugin = new ButtonBlocksPlugin(app as never, manifest as never);
	await plugin.loadSettings();
	const notices: string[] = [];
	plugin.deps = ((orig) => () => ({ ...orig.call(plugin), notice: (m: string) => notices.push(m), proNotice: () => {} }))(plugin.deps);
	plugin.runner = { list: () => [{ id: 'editor:toggle-bold', name: 'Toggle bold' }], run: () => true };
	const read = async (p = path) => app.vault.read(app.vault.getFileByPath(p)!);
	const click = async (body: string, target: Partial<Target> = {}) => {
		const pr = parseButton(body);
		if (!pr.args) throw new Error(pr.errors.join(' '));
		return plugin.click(pr.args, { body, id: null, hint: -1, ...target }, path);
	};
	return { app, plugin, notices, read, click };
}
const L1 = (text = 'NEW'): EditPlan => ({ insert: { place: { kind: 'line', n: 1, relative: true }, text } });

describe('P1 mixed ">" and "> " spacing', () => {
	it('finds the block and quotes the new line', () => {
		const text = ['> [!note]', '>```button', '> name A', '>type line(+1) text', '> action NEW', '>```', '> after', 'x'].join('\n');
		const [b] = findBlocks(splitLines(text));
		expect(b?.depth).toBe(1);
		const r = applyEdit(text, { body: b!.body, id: null, hint: 0, hintEnd: 6 }, L1());
		expect(r.ok && r.text.split('\n')[6]).toBe('>NEW');
	});
});

describe('P2 callout inside a list', () => {
	it('2-space list callout: block found, new line keeps the list indent and ">"', () => {
		const text = ['- item', '  > [!note]', '  > ```button', '  > name A', '  > type line(+1) text', '  > action NEW', '  > ```', 'x'].join('\n');
		const [b] = findBlocks(splitLines(text));
		expect(b).toBeDefined();
		const r = applyEdit(text, { body: b!.body, id: null, hint: 0 }, L1());
		expect(r.ok && r.text.split('\n')[7]).toBe('  > NEW');
	});
	it('4-space nested list callout: a known gap, the block is not found and a click writes nothing', async () => {
		const text = ['- a', '  - b', '    > [!note]', '    > ```button', '    > name A', '    > type append text', '    > action NEW', '    > ```'].join('\n');
		expect(findBlocks(splitLines(text))).toHaveLength(0);
		const t = await setup({ 'N.md': text });
		expect((await t.click('name A\ntype append text\naction NEW', { hint: 2 }))?.ok).toBe(false);
		expect(await t.read()).toBe(text);
	});
});

describe('P3 button fence in a code fence in a callout', () => {
	it('is text, not a button', () => {
		const text = ['> [!note]', '> ````md', '> ```button', '> name A', '> type append text', '> action X', '> ```', '> ````'].join('\n');
		expect(findBlocks(splitLines(text))).toHaveLength(0);
	});
});

describe('P4 ````button fence (4 backticks) renders in Obsidian', () => {
	it('a click on it can write (block is found)', async () => {
		const body = 'name A\ntype append text\naction NEW';
		const t = await setup({ 'N.md': `# N\n\`\`\`\`button\n${body}\n\`\`\`\`\n` });
		const r = await t.click(body, { hint: 1 });
		expect(r).toEqual({ ok: true });
	});
});

describe('P5 folders', () => {
	it('Unicode folder names give a path', () => {
		expect(noteDest('a/N.md', 'Café 日本/Tïtle')?.path).toBe('Café 日本/Tïtle.md');
	});
	it('a file without extension with the folder name stops the click', async () => {
		const t = await setup({ 'N.md': 'x\n', Proj: 'bin' });
		const r = await t.click('name A\ntype note(Proj/T) text\naction Y', { hint: 0 });
		expect(r?.ok).toBe(false);
	});
	it('case collision: Folder/title.md exists, note(folder/Title) must not make a second note', async () => {
		const t = await setup({ 'N.md': 'x\n', 'Folder/title.md': 'KEEP' });
		await t.click('name A\ntype note(folder/Title) text\naction NEW', { hint: 0 });
		expect(t.app.vault.getFileByPath('folder/Title.md')).toBeNull();
	});
	it('NFD vs NFC: Cafe\\u0301/T.md exists, note(Café/T) must not make a second note', async () => {
		const t = await setup({ 'N.md': 'x\n', 'Café/T.md': 'KEEP' });
		await t.click('name A\ntype note(Café/T) text\naction NEW', { hint: 0 });
		expect(t.app.vault.getFileByPath('Café/T.md')).toBeNull();
	});
	it('spaces around a folder name are trimmed to a safe name', () => {
		expect(noteDest('N.md', 'Folder /T')?.path).toBe('Folder/T.md');
	});
	it.each([['Folder./T'], ['CON/T'], ['a/nul.txt'], ['LPT1'], ['a/ /T'], ['a//T']])('Windows-unsafe path %s is refused', (p) => {
		expect(noteDest('N.md', p)).toBeNull();
	});
	it('a 200 character CJK title (600 bytes, over the 255 byte name limit) is refused', () => {
		expect(noteDest('N.md', '日'.repeat(200))).toBeNull();
	});
});

describe('P6 chain edges', () => {
	it('failing middle step: the note is left with step 1 only (no rollback)', async () => {
		const body = 'name G\ntype chain\nactions [{"type":"append text","action":"A"},{"type":"line(999) text","action":"B"},{"type":"append text","action":"C"}]';
		const t = await setup({ 'N.md': `# N\n\`\`\`button\n${body}\n\`\`\`\ntail\n` });
		const r = await t.click(body, { hint: 1 });
		expect(r?.ok).toBe(false);
		const after = await t.read();
		// No undo, as in Buttons. Step 1 stays, step 3 does not run. The README says so.
		expect(after).toBe(`# N\n\`\`\`button\n${body}\n\`\`\`\ntail\nA\n`);
		expect(t.notices.join(' ')).toContain('Step 2 of the chain failed');
	});
	it('two equal chain blocks: a prepend step must not make "remove" delete the other block', async () => {
		const body = 'name G\ntype chain\nactions [{"type":"prepend text","action":"p1\\np2\\np3\\np4\\np5\\np6\\np7"}]\nremove true';
		const block = ['```button', ...body.split('\n'), '```'];
		const text = [...block, 'mid', ...block, 'tail', ''].join('\n');
		const t = await setup({ 'N.md': text });
		expect(findBlocks(splitLines(text)).map((b) => b.start)).toEqual([0, 7]);
		// Click the second block (B, hint 7). Step 1 adds 7 lines on top, so block A moves to line 7.
		const r = await t.click(body, { hint: 7 });
		const out = await t.read();
		// Correct: B is removed, so "mid" comes after the remaining block A.
		expect(r).toEqual({ ok: true });
		expect(out).toBe(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', ...block, 'mid', 'tail', ''].join('\n'));
	});
	it('note changes on disk between steps: step 2 still finds its block', async () => {
		const body = 'name G\ntype chain\nactions [{"type":"command","action":"Toggle bold"},{"type":"append text","action":"Z"}]';
		const t = await setup({ 'N.md': `# N\n\`\`\`button\n${body}\n\`\`\`\n` });
		t.plugin.runner = {
			list: () => [{ id: 'editor:toggle-bold', name: 'Toggle bold' }],
			run: () => {
				void t.app.vault.process(t.app.vault.getFileByPath('N.md')!, (d) => 'ext\n' + d);
				return true;
			},
		};
		const r = await t.click(body, { hint: 1 });
		expect(r).toEqual({ ok: true });
		const out = await t.read();
		expect(out.startsWith('ext\n')).toBe(true);
		expect(out.trimEnd().endsWith('Z')).toBe(true);
	});
});

afterEach(() => resetPro());

describe('RD1 chain steps act only on the clicked block', () => {
	const block = (body: string) => ['```button', ...body.split('\n'), '```'];
	it('a line(+1) step after a prepend step goes under the clicked block', async () => {
		const body = 'name G\ntype chain\nactions [{"type":"prepend text","action":"p1\\np2\\np3\\np4\\np5\\np6"},{"type":"line(+1) text","action":"UNDER"}]';
		const text = [...block(body), 'mid', ...block(body), 'tail', ''].join('\n');
		const t = await setup({ 'N.md': text });
		expect(await t.click(body, { hint: 6 })).toEqual({ ok: true });
		expect(await t.read()).toBe(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', ...block(body), 'mid', ...block(body), 'UNDER', 'tail', ''].join('\n'));
	});
	it('the first block clicked with remove true removes the first block', async () => {
		const body = 'name G\ntype chain\nactions [{"type":"prepend text","action":"p1\\np2\\np3\\np4\\np5\\np6\\np7"}]\nremove true';
		const text = [...block(body), 'mid', ...block(body), 'tail', ''].join('\n');
		const t = await setup({ 'N.md': text });
		expect(await t.click(body, { hint: 0 })).toEqual({ ok: true });
		expect(await t.read()).toBe(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'mid', ...block(body), 'tail', ''].join('\n'));
	});
	it('with equal blocks, a note changed by a command step stops the chain with NOT_FOUND and writes nothing more', async () => {
		const body = 'name G\ntype chain\nactions [{"type":"command","action":"Toggle bold"},{"type":"line(+1) text","action":"X"}]';
		const text = [...block(body), 'mid', ...block(body), 'tail', ''].join('\n');
		const t = await setup({ 'N.md': text });
		const shifted = ['a', 'b', 'c', 'd', 'e', 'f', text].join('\n');
		t.plugin.runner = {
			list: () => [{ id: 'editor:toggle-bold', name: 'Toggle bold' }],
			run: () => {
				void t.app.vault.process(t.app.vault.getFileByPath('N.md')!, () => shifted);
				return true;
			},
		};
		// Hint 6 now points at the first block of the shifted note. The edit must not land there.
		const r = await t.click(body, { hint: 6 });
		expect(r?.ok).toBe(false);
		expect(await t.read()).toBe(shifted);
		expect(t.notices.join(' ')).toContain('no longer in this note');
	});
});

describe('RD2 reviewer fault gaps', () => {
	it('R2 a tab after ">" is a quote marker, also in a nested callout', () => {
		const text = ['>\t>\t[!note]', '>\t>\t```button', '>\t>\tname A', '>\t>\ttype line(+1) text', '>\t>\taction NEW', '>\t>\t```', '>\t>\tend'].join('\n');
		const [b] = findBlocks(splitLines(text));
		expect(b).toMatchObject({ start: 1, depth: 2, quote: '>\t>\t' });
		const r = applyEdit(text, { body: b!.body, id: null, hint: 1 }, L1());
		expect(r.ok && r.text.split('\n')[6]).toBe('>\t>\tNEW');
	});
	it('R8 an id line with another quote depth is not the id of the block', () => {
		const deeper = ['> ```button', '> name A', '> type copy', '> action x', '> ```', '> > ^button-c'];
		expect(findBlocks(deeper)[0]).toMatchObject({ idLine: -1, id: null });
		const quoted = ['```button', 'name A', 'type copy', 'action x', '```', '> ^button-c'];
		expect(findBlocks(quoted)[0]).toMatchObject({ idLine: -1, id: null });
		const same = ['> > ```button', '> > name A', '> > type copy', '> > action x', '> > ```', '> > ^button-c'];
		expect(findBlocks(same)[0]).toMatchObject({ idLine: 5, id: 'c' });
	});
	it('R10 the rendered callout section picks the equal block inside the callout', async () => {
		const body = 'name A\ntype line(+1) text\naction NEW';
		const text = ['```button', ...body.split('\n'), '```', '> [!note]', ...['```button', ...body.split('\n'), '```'].map((l) => `> ${l}`), '> end', ''].join('\n');
		const t = await setup({ 'N.md': text });
		const el = document.createElement('div');
		t.plugin.renderBlock(body, el, { sourcePath: 'N.md', getSectionInfo: () => ({ text, lineStart: 5, lineEnd: 11 }) } as never);
		el.querySelector('button')!.click();
		for (let i = 0; i < 40 && (await t.read()) === text; i++) await new Promise((r) => setTimeout(r, 10));
		expect(await t.read()).toBe(text.replace('> ```\n> end', '> ```\n> NEW\n> end'));
	});
	it('R11 a note path has 10 parts or fewer', () => {
		expect(noteDest('N.md', 'a/b/c/d/e/f/g/h/i/T')?.path).toBe('a/b/c/d/e/f/g/h/i/T.md');
		expect(noteDest('N.md', 'a/b/c/d/e/f/g/h/i/j/T')).toBeNull();
	});
	it('R12 a template note(Folder/Title) fills {{title}} with the name only', async () => {
		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		const t = await setup({ 'N.md': 'x\n', 'Templates/T.md': 'T {{title}}' });
		expect(await t.click('name A\ntype note(Inbox/Idea) template\naction Templates/T', { hint: 0 })).toEqual({ ok: true });
		expect(await t.read('Inbox/Idea.md')).toBe('T Idea');
	});
});
