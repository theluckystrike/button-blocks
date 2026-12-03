import { describe, expect, it } from 'vitest';
import { applyEdit, fillTemplate, formatDate, notePath, safeLink, safeTemplatePath, type EditPlan, type Target } from '../src/edit';

const BODY = 'name Add\ntype append text\naction new line';
const NOTE = ['# Title', 'one', '```button', BODY, '```', '^button-add', 'two', 'three', ''].join('\n');
const T: Target = { body: BODY, id: 'add', hint: 2 };

function edit(text: string, plan: EditPlan, target: Target = T) {
	return applyEdit(text, target, plan);
}
function ok(text: string, plan: EditPlan, target: Target = T): string {
	const r = edit(text, plan, target);
	if (!r.ok) throw new Error(r.error);
	return r.text;
}

describe('applyEdit insert', () => {
	it('appends at the end and keeps the final line break', () => {
		expect(ok(NOTE, { insert: { place: { kind: 'append' }, text: 'X' } })).toBe(NOTE.replace('three\n', 'three\nX\n'));
	});
	it('prepends after frontmatter', () => {
		const fm = '---\ntags: a\n---\n' + NOTE;
		expect(ok(fm, { insert: { place: { kind: 'prepend' }, text: 'X' } })).toBe('---\ntags: a\n---\nX\n' + NOTE);
	});
	it('inserts at line n and at line +n', () => {
		expect(ok(NOTE, { insert: { place: { kind: 'line', n: 2, relative: false }, text: 'X' } })).toBe(NOTE.replace('# Title\n', '# Title\nX\n'));
		expect(ok(NOTE, { insert: { place: { kind: 'line', n: 1, relative: true }, text: 'X' } })).toBe(NOTE.replace('^button-add\n', '^button-add\nX\n'));
		expect(ok(NOTE, { insert: { place: { kind: 'line', n: 2, relative: true }, text: 'X' } })).toBe(NOTE.replace('two\n', 'two\nX\n'));
	});
	it('refuses a line past the end and a line inside the block, and the text stays the same', () => {
		expect(edit(NOTE, { insert: { place: { kind: 'line', n: 99, relative: false }, text: 'X' } }).ok).toBe(false);
		expect(edit(NOTE, { insert: { place: { kind: 'line', n: 5, relative: false }, text: 'X' } }).ok).toBe(false);
	});
	it('keeps CRLF line ends', () => {
		const crlf = NOTE.replace(/\n/g, '\r\n');
		expect(ok(crlf, { insert: { place: { kind: 'append' }, text: 'X' } })).toBe(crlf.replace('three\r\n', 'three\r\nX\r\n'));
	});
});

describe('applyEdit remove', () => {
	it('remove true deletes only the block and its id line', () => {
		expect(ok(NOTE, { remove: true })).toBe(['# Title', 'one', 'two', 'three', ''].join('\n'));
	});
	it('remove true with no id line deletes only the block', () => {
		const n = NOTE.replace('^button-add\n', '');
		expect(ok(n, { remove: true }, { body: BODY, id: null, hint: 2 })).toBe(['# Title', 'one', 'two', 'three', ''].join('\n'));
	});
	it('finds the block again after the note changed above it (stale render position)', () => {
		const changed = 'new 1\nnew 2\nnew 3\n' + NOTE;
		expect(ok(changed, { remove: true }, { ...T, hint: 2 })).toBe(['new 1', 'new 2', 'new 3', '# Title', 'one', 'two', 'three', ''].join('\n'));
	});
	it('changes nothing when the block is gone', () => {
		const gone = '# Title\none\n';
		const r = edit(gone, { remove: true });
		expect(r.ok).toBe(false);
	});
	it('changes nothing when the hint cannot pick one of two equal blocks', () => {
		const two = '```button\nname A\n```\nx\n```button\nname A\n```\n';
		expect(edit(two, { remove: true }, { body: 'name A', id: null, hint: -1 }).ok).toBe(false);
		expect(ok(two, { remove: true }, { body: 'name A', id: null, hint: 4 })).toBe('```button\nname A\n```\nx\n');
	});
	it('remove [ids] deletes the listed blocks only', () => {
		const n = NOTE + '```button\nname B\n```\n^button-b\nend\n';
		expect(ok(n, { remove: ['b', 'missing'] })).toBe(NOTE + 'end\n');
	});
});

describe('applyEdit replace', () => {
	it('replaces an absolute range', () => {
		expect(ok(NOTE, { replace: { range: [{ n: 9, relative: false }, { n: 10, relative: false }], text: 'X' } })).toBe(NOTE.replace('two\nthree\n', 'X\n'));
	});
	it('replaces a relative range counted from the id line', () => {
		expect(ok(NOTE, { replace: { range: [{ n: 1, relative: true }, { n: 1, relative: true }], text: 'X' } })).toBe(NOTE.replace('two\n', 'X\n'));
		expect(ok(NOTE, { replace: { range: [{ n: 2, relative: true }, { n: 2, relative: true }], text: 'X' } })).toBe(NOTE.replace('three\n', 'X\n'));
	});
	it('refuses a range past the end with no partial write', () => {
		const r = edit(NOTE, { replace: { range: [{ n: 3, relative: false }, { n: 99, relative: false }], text: 'X' } });
		expect(r.ok).toBe(false);
	});
	it('refuses a range below the button that ends past the last line', () => {
		const r = edit(NOTE, { replace: { range: [{ n: 9, relative: false }, { n: 99, relative: false }], text: 'X' } });
		expect(r).toEqual({ ok: false, error: 'The replace range is not in this note (10 lines). Nothing changed.' });
		expect(edit(NOTE, { replace: { range: [{ n: 1, relative: true }, { n: 9, relative: true }], text: 'X' } }).ok).toBe(false);
	});
	it('refuses a range that would overwrite the button', () => {
		const r = edit(NOTE, { replace: { range: [{ n: 2, relative: false }, { n: 4, relative: false }], text: 'X' } });
		expect(r).toEqual({ ok: false, error: 'The replace range would overwrite the button. Nothing changed.' });
	});
	it('replace with remove true deletes the block and replaces the range', () => {
		expect(ok(NOTE, { replace: { range: [{ n: 2, relative: false }, { n: 2, relative: false }], text: 'X' }, remove: true })).toBe(['# Title', 'X', 'two', 'three', ''].join('\n'));
	});
});

describe('safety helpers', () => {
	it('allows only safe link schemes', () => {
		expect(safeLink('https://obsidian.md')).toBe('https://obsidian.md');
		expect(safeLink('mailto:a@b.c')).toBe('mailto:a@b.c');
		expect(safeLink('obsidian://open?vault=a')).toBe('obsidian://open?vault=a');
		for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', ' java\tscript:alert(1)', 'java\u0000script:x', 'data:text/html,x', 'file:///etc/passwd', 'vbscript:x', 'www.example.com']) expect(safeLink(bad), bad).toBeNull();
	});
	it('keeps a new note in the folder of the current note', () => {
		expect(notePath('a/b/Note.md', 'New')).toBe('a/b/New.md');
		expect(notePath('Note.md', 'New')).toBe('New.md');
		expect(notePath('a/Note.md', 'x/y')).toBe('x/y.md');
		for (const bad of ['../outside', 'C:evil', '..', '.hidden', 'a\\b', '']) expect(notePath('a/Note.md', bad), bad).toBeNull();
	});
	it('keeps a template path in the vault', () => {
		expect(safeTemplatePath('Templates/Day')).toBe('Templates/Day.md');
		expect(safeTemplatePath('[[Templates/Day.md]]')).toBe('Templates/Day.md');
		expect(safeTemplatePath('[[ Templates/Day ]]')).toBe('Templates/Day.md');
		for (const bad of ['../secret', 'Templates/../../x', '/etc/passwd', 'C:\\x', 'file:///x', '', '[[   ]]', 'Templates//Day', 'Templates/\u0000x']) expect(safeTemplatePath(bad), bad).toBeNull();
	});
	it('formats dates with Moment.js tokens', () => {
		const d = new Date(2026, 0, 5, 14, 7, 9);
		expect(formatDate(d, 'YYYY-MM-DD HH:mm:ss')).toBe('2026-01-05 14:07:09');
		expect(formatDate(d, 'D/M/YY h A [at] H')).toBe('5/1/26 2 PM at 14');
	});
	it('fills template fields', () => {
		expect(fillTemplate('# {{title}} {{date}} {{time}} {{date:YY}}', 'T', (f) => `<${f}>`, 'D', 'H')).toBe('# T <D> <H> <YY>');
	});
});
