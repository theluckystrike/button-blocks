import { describe, expect, it } from 'vitest';
import { findBlocks, parseButton, parseType, splitLines } from '../src/parse';

describe('parseButton', () => {
	it('reads a command button', () => {
		const r = parseButton('name Pin it\ntype command\naction Toggle pin\ncolor blue');
		expect(r.errors).toEqual([]);
		expect(r.args).toMatchObject({ name: 'Pin it', type: { kind: 'command' }, action: 'Toggle pin', color: 'blue' });
	});

	it('reads CRLF line ends', () => {
		const r = parseButton('name A\r\ntype append text\r\naction hello\r\n');
		expect(r.errors).toEqual([]);
		expect(r.args?.action).toBe('hello');
		expect(r.args?.type).toEqual({ kind: 'text', place: { kind: 'append' } });
	});

	it('ignores an arg with no value and keeps the button', () => {
		const r = parseButton('name A\ncolor\ntype link\naction https://obsidian.md\nclass');
		expect(r.errors).toEqual([]);
		expect(r.args?.color).toBe('');
		expect(r.warnings.join(' ')).toContain('"color" has no value');
	});

	it('gives errors and no args for a malformed block', () => {
		expect(parseButton('').args).toBeNull();
		expect(parseButton('name A\ntype explode\naction x').errors[0]).toContain('not known');
		expect(parseButton('name A\ntype append text').errors).toContain('The button has no action.');
		expect(parseButton('name A\ntype append text\naction x\nreplace [5, 2]').args).toBeNull();
		expect(parseButton('name A\ntype append text\naction x\nremove [a b]').args).toBeNull();
	});

	it('reads line, note, remove and replace', () => {
		expect(parseType('line(3) text')).toEqual({ kind: 'text', place: { kind: 'line', n: 3, relative: false } });
		expect(parseType('line(+2) template')).toEqual({ kind: 'template', place: { kind: 'line', n: 2, relative: true } });
		expect(parseType('note(Meeting (draft), tab) text')).toEqual({ kind: 'text', place: { kind: 'note', title: 'Meeting (draft)', mode: 'tab' } });
		expect(parseType('note(Daily) text')).toEqual({ kind: 'text', place: { kind: 'note', title: 'Daily', mode: 'same' } });
		expect(parseType('line(0) text')).toBeNull();
		const r = parseButton('name A\ntype prepend text\naction x\nremove [one, two]\nreplace [+1, +2]');
		expect(r.args?.remove).toEqual(['one', 'two']);
		expect(r.args?.replace).toEqual([
			{ n: 1, relative: true },
			{ n: 2, relative: true },
		]);
	});

	it('drops unsafe class names and sizes', () => {
		const r = parseButton('name A\ntype copy\naction x\nclass ok bad"x\nwidth 100;color:red\nheight 40');
		expect(r.args?.cls).toEqual(['ok']);
		expect(r.args?.width).toBe('');
		expect(r.args?.height).toBe('40px');
	});
});

describe('findBlocks', () => {
	it('finds blocks and their id lines', () => {
		const lines = splitLines('a\n```button\nname A\n```\n^button-one\nb\n```button\nname B\n```\nc');
		const b = findBlocks(lines);
		expect(b).toHaveLength(2);
		expect(b[0]).toMatchObject({ start: 1, end: 3, idLine: 4, id: 'one' });
		expect(b[1]).toMatchObject({ start: 6, end: 8, idLine: -1, id: null });
	});

	it('skips a block with no closing fence', () => {
		expect(findBlocks(splitLines('```button\nname A\n'))).toEqual([]);
	});
});
