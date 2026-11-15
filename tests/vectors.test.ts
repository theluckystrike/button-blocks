import { describe, expect, it } from 'vitest';
import vectors from './vectors/button-blocks.json';
import { parseType } from '../src/parse';
import { notePath, safeLink, safeTemplatePath } from '../src/edit';

const fns: Record<string, (...args: never[]) => unknown> = { parseType, safeLink, notePath, safeTemplatePath };

describe('golden vectors (packages/spec/vectors/button-blocks.json)', () => {
	it('has cases', () => {
		expect(vectors.cases.length).toBeGreaterThanOrEqual(8);
	});
	for (const c of vectors.cases) {
		it(c.name, () => {
			const fn = fns[c.fn];
			expect(fn).toBeTypeOf('function');
			expect(fn!(...(c.args as never[]))).toEqual(c.expected);
		});
	}
});
