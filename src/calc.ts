// Safe arithmetic for calculate buttons (Pro). A tokenizer and a recursive descent parser.
// No eval and no Function. Numbers, + - * / ^, brackets and $n line refs only.

export type CalcResult = { ok: true; value: number } | { ok: false; error: string };

type Tok = { t: 'num'; v: number } | { t: 'ref'; n: number } | { t: 'op'; v: string };

const MAX_LEN = 500;
const MAX_DEPTH = 50;

function tokenize(src: string): Tok[] | string {
	const out: Tok[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i]!;
		if (/\s/.test(c)) {
			i++;
			continue;
		}
		const num = /^(\d+(\.\d+)?|\.\d+)/.exec(src.slice(i));
		if (num) {
			out.push({ t: 'num', v: Number(num[0]) });
			i += num[0].length;
			continue;
		}
		const ref = /^\$(\d{1,7})/.exec(src.slice(i));
		if (ref) {
			out.push({ t: 'ref', n: Number(ref[1]) });
			i += ref[0].length;
			continue;
		}
		if ('+-*/^()'.includes(c)) {
			out.push({ t: 'op', v: c });
			i++;
			continue;
		}
		return `The character "${c}" is not allowed in a calculation.`;
	}
	return out;
}

/** The number on line n (1-based) of the note, or null. A list marker before the number is allowed. */
export function lineNumber(lines: readonly string[], n: number): number | null {
	const line = lines[n - 1];
	if (line === undefined) return null;
	const t = line.trim().replace(/^([-*+]|\d+\.)\s+/, '');
	if (!/^-?(\d+(\.\d+)?|\.\d+)$/.test(t)) return null;
	return Number(t);
}

/** Evaluates expr. $n reads the number on line n of lines. */
export function calculate(expr: string, lines: readonly string[]): CalcResult {
	if (expr.length > MAX_LEN) return { ok: false, error: 'The calculation is too long.' };
	const toks = tokenize(expr);
	if (typeof toks === 'string') return { ok: false, error: toks };
	if (toks.length === 0) return { ok: false, error: 'The calculation is empty.' };
	let pos = 0;
	let depth = 0;
	const fail = (msg: string): never => {
		throw new CalcError(msg);
	};
	const peek = (): Tok | undefined => toks[pos];
	const isOp = (v: string) => {
		const t = peek();
		return t !== undefined && t.t === 'op' && t.v === v;
	};
	const primary = (): number => {
		const t = toks[pos++];
		if (!t) return fail('The calculation ends too early.');
		if (t.t === 'num') return t.v;
		if (t.t === 'ref') {
			const v = lineNumber(lines, t.n);
			if (v === null) return fail(`Line ${t.n} of this note is not a number.`);
			return v;
		}
		if (t.v === '(') {
			if (++depth > MAX_DEPTH) fail('The calculation has too many brackets.');
			const v = sum();
			if (!isOp(')')) fail('A closing bracket is missing.');
			pos++;
			depth--;
			return v;
		}
		if (t.v === '-') return -unary();
		if (t.v === '+') return unary();
		return fail(`"${t.v}" is not in a valid place.`);
	};
	const unary = (): number => primary();
	const power = (): number => {
		const base = unary();
		if (isOp('^')) {
			pos++;
			return base ** power();
		}
		return base;
	};
	const product = (): number => {
		let v = power();
		while (isOp('*') || isOp('/')) {
			const op = (toks[pos++] as { v: string }).v;
			const r = power();
			if (op === '/' && r === 0) fail('The calculation divides by zero.');
			v = op === '*' ? v * r : v / r;
		}
		return v;
	};
	const sum = (): number => {
		let v = product();
		while (isOp('+') || isOp('-')) {
			const op = (toks[pos++] as { v: string }).v;
			const r = product();
			v = op === '+' ? v + r : v - r;
		}
		return v;
	};
	try {
		const v = sum();
		if (pos !== toks.length) return { ok: false, error: 'The calculation has extra text at the end.' };
		if (!Number.isFinite(v)) return { ok: false, error: 'The result is not a finite number.' };
		return { ok: true, value: v };
	} catch (err) {
		if (err instanceof CalcError) return { ok: false, error: err.message };
		throw err;
	}
}

class CalcError extends Error {}

/** A result without float noise, for example 0.30000000000000004 gives 0.3. */
export function formatNumber(v: number, decimals: number): string {
	const safe = Number.isFinite(decimals) ? decimals : 4;
	const d = Math.min(10, Math.max(0, Math.round(safe)));
	const rounded = Number(v.toFixed(d));
	return String(Object.is(rounded, -0) ? 0 : rounded);
}
