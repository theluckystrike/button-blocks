import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calculate, formatNumber, lineNumber } from '../src/calc';

const v = (e: string, lines: string[] = []) => {
	const r = calculate(e, lines);
	return r.ok ? r.value : r.error;
};

describe('calculate', () => {
	it('does arithmetic with the usual order', () => {
		expect(v('2 + 3 * 4')).toBe(14);
		expect(v('(2 + 3) * 4')).toBe(20);
		expect(v('2 ^ 3 ^ 2')).toBe(512);
		expect(v('-3 + 5')).toBe(2);
		expect(v('10 / 4')).toBe(2.5);
	});

	it('reads line refs', () => {
		expect(v('$1 + $2', ['3', '- 4'])).toBe(7);
	});

	it('refuses a ref past the last line or to text, and never gives NaN', () => {
		expect(v('$9 + 1', ['1'])).toBe('Line 9 of this note is not a number.');
		expect(v('$1', ['hello'])).toBe('Line 1 of this note is not a number.');
		expect(v('1 / 0')).toBe('The calculation divides by zero.');
		expect(v('10 ^ 400')).toBe('The result is not a finite number.');
	});

	it('refuses code', () => {
		expect(v('alert(1)')).toContain('not allowed');
		expect(v('1; 2')).toContain('not allowed');
		expect(v('constructor')).toContain('not allowed');
		expect(v('(1 + 2')).toBe('A closing bracket is missing.');
		expect(v('1 2')).toContain('extra text');
		expect(v('')).toBe('The calculation is empty.');
		expect(v('('.repeat(60) + '1' + ')'.repeat(60))).toContain('too many brackets');
	});

	it('formats results', () => {
		expect(formatNumber(0.1 + 0.2, 4)).toBe('0.3');
		expect(formatNumber(2 / 3, 2)).toBe('0.67');
		expect(formatNumber(-0.00001, 2)).toBe('0');
		expect(formatNumber(1.23456, Number.NaN)).toBe('1.2346');
		expect(lineNumber(['1. 5'], 1)).toBe(5);
	});

	it('has no eval and no Function in the source', () => {
		// Only the files of this product. The exported tree adds src/core and src/license as folders.
		for (const f of readdirSync('src').filter((x) => x.endsWith('.ts'))) {
			const src = readFileSync(`src/${f}`, 'utf8');
			expect(src, f).not.toMatch(/\beval\s*\(|new\s+Function\b|\bFunction\s*\(/);
		}
	});
});
