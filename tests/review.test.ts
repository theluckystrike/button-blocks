// Fixes for the R1B review (lanes/R1B/review.md). P1 to P5 are the reviewer probes. P1 is split in two:
// the click gives the current position, and a stale position with equal blocks changes nothing.
import { describe, expect, it } from 'vitest';
import { applyEdit, safeLink } from '../src/edit';
import { findBlocks, splitLines } from '../src/parse';

const B = 'name Done\ntype line(+1) text\naction X';
const blk = ['```button', B, '```'];
const ins = { insert: { place: { kind: 'line' as const, n: 1, relative: true }, text: 'X' } };

describe('R1B probes', () => {
	const before = ['a', 'b', ...blk, 'm1', ...blk, 'z'];
	const now = ['n1', 'n2', 'n3', 'n4', ...before].join('\n');

	it('P1a with two equal blocks, the click-time position edits the clicked block', () => {
		const r = applyEdit(now, { body: B, id: null, hint: 12 }, ins);
		if (!r.ok) throw new Error(r.error);
		expect(r.text.split('\n')[17]).toBe('X');
		expect(r.text).toBe(now.replace(/```\nz$/, '```\nX\nz'));
	});

	it('P1b with two equal blocks, a stale position changes nothing', () => {
		expect(applyEdit(now, { body: B, id: null, hint: 8 }, ins).ok).toBe(false);
	});

	it('P2 remove [id] skips a ```button example inside a ````md fence', () => {
		const t = ['````md', '```button', 'name Ex', 'type command', 'action Toggle bold', '```', '^button-x', '````', 'real', '```button', 'name Ex', 'type command', 'action Toggle bold', '```', '^button-x', '```button', B, '```', '^button-me', 'end'].join('\n');
		const r = applyEdit(t, { body: B, id: 'me', hint: 15 }, { remove: ['x'] });
		if (!r.ok) throw new Error(r.error);
		expect(r.text).toBe(t.replace('real\n```button\nname Ex\ntype command\naction Toggle bold\n```\n^button-x\n', 'real\n'));
	});

	it('P2 a button in a ~~~ fence or a ```` fence is not a block', () => {
		expect(findBlocks(splitLines('~~~\n```button\nname A\n```\n~~~\n'))).toEqual([]);
		expect(findBlocks(splitLines('````\n```button\nname A\n```\n````\n```button\nname B\n```\n')).map((b) => b.body)).toEqual(['name B']);
	});

	it('P3 LF note with one stray CRLF keeps its other line ends', () => {
		const t = ['a\r', 'b', ...blk, '^button-me', 'c', ''].join('\n');
		const r = applyEdit(t, { body: B, id: 'me', hint: 2 }, { insert: { place: { kind: 'append' }, text: 'X' } });
		if (!r.ok) throw new Error(r.error);
		expect(r.text).toBe(t.replace(/c\n$/, 'c\nX\n'));
	});

	it('P4 CRLF note, remove true at the end of a file with no final line break', () => {
		const t = ['a', ...blk, '^button-me'].join('\r\n');
		const r = applyEdit(t, { body: B, id: 'me', hint: 1 }, { remove: true });
		if (!r.ok) throw new Error(r.error);
		expect(r.text).toBe('a\r\n');
	});

	it('P5 block at the end of the file, line(+1) insert', () => {
		const t = ['a', ...blk].join('\n');
		const r = applyEdit(t, { body: B, id: null, hint: 1 }, ins);
		if (!r.ok) throw new Error(r.error);
		expect(r.text).toBe(t + '\nX');
	});
});

describe('R1B planted fault gaps', () => {
	it('R01 two parts of one click that change the same lines change nothing', () => {
		const t = ['top', '```button', B, '```', '^button-me', 'one', '```button', 'name O', 'type copy', 'action o', '```', '^button-o', 'end', ''].join('\n');
		const r = applyEdit(t, { body: B, id: 'me', hint: 1 }, { replace: { range: [{ n: 1, relative: true }, { n: 3, relative: true }], text: 'X' }, remove: ['o'] });
		expect(r).toEqual({ ok: false, error: 'Two parts of this button change the same lines. Nothing changed.' });
	});

	it('R05 a link with a control character is refused', () => {
		expect(safeLink('https://exa\u0000mple.com')).toBeNull();
		expect(safeLink('obsidian:\u0000x')).toBeNull();
	});
});
