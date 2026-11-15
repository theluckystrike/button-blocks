// s1115a A1. eslint-plugin-obsidianmd 0.6.0 (the directory scanner rules) flagged src/main.ts:239, a regex lookbehind
// (iOS before 16.4). inlineButtonIds replaces it. These tests pin it to the old behaviour.
import { describe, expect, it } from 'vitest';
import { inlineButtonIds } from '../src/parse';

/** The 1.0.0 expression with the lookbehind, as the reference. */
const reference = (line: string) => [...line.matchAll(/(?<!`)`button-([\w-]{1,64})`(?!`)/g)].map((m) => m[1]!);

const LINES = [
	'`button-a`',
	'x `button-a` y `button-b-2`',
	'``button-a``',
	'```button-a```',
	'`button-a``button-b`',
	'``button-a` `button-b`',
	'`button-a` ``code`` `button-c`',
	'`button-' + 'x'.repeat(64) + '`',
	'`button-' + 'x'.repeat(65) + '`',
	'`button-a\r',
	'`button-a`\r',
	'`button-`',
	'',
];

describe('inlineButtonIds without lookbehind', () => {
	it.each(LINES.map((l) => [JSON.stringify(l), l]))('matches the lookbehind version on %s', (_l, line) => {
		expect(inlineButtonIds(line)).toEqual(reference(line));
	});

	it('matches the lookbehind version on 300 random lines', () => {
		const parts = ['`', '``', 'button-', 'a', 'b-1', ' ', '_'];
		let seed = 11;
		const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
		for (let i = 0; i < 300; i++) {
			let line = '';
			for (let j = 0; j < 20; j++) line += parts[Math.floor(rnd() * parts.length)];
			expect(inlineButtonIds(line), line).toEqual(reference(line));
		}
	});

	it('finds both ids in a line and skips a double backtick span', () => {
		expect(inlineButtonIds('`button-a` and ``button-b`` and `button-c`')).toEqual(['a', 'c']);
	});
});
