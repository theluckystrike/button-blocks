// Pure parser for one ```button block in the Buttons syntax (shabegom/buttons). No Obsidian import.

/** Where a text or template button puts its text. */
export type Place =
	| { kind: 'append' }
	| { kind: 'prepend' }
	/** line(n) is absolute and 1-based. line(+n) counts from the last line of the button block. */
	| { kind: 'line'; n: number; relative: boolean }
	| { kind: 'note'; title: string; mode: 'same' | 'split' | 'tab' };

export type ButtonType =
	| { kind: 'command' }
	| { kind: 'link' }
	| { kind: 'copy' }
	| { kind: 'calculate' }
	/** Runs the steps in the actions arg in sequence. */
	| { kind: 'chain' }
	| { kind: 'text'; place: Place }
	| { kind: 'template'; place: Place };

/** One line of a replace range. relative = counted from the last line of the button block. */
export interface LineRef {
	n: number;
	relative: boolean;
}

export interface ButtonArgs {
	name: string;
	type: ButtonType;
	action: string;
	color: string;
	cls: string[];
	width: string;
	height: string;
	align: 'left' | 'center' | 'right' | '';
	/** true = remove this button after the click. A list = remove the buttons with these ids. */
	remove: boolean | string[];
	replace: [LineRef, LineRef] | null;
	templater: boolean;
	/** The steps of a chain button, from the actions arg. Empty for other types. */
	chain: ChainStep[];
}

/** One step of a chain button: a type and an action, like {"type": "append text", "action": "x"}. */
export interface ChainStep {
	type: Exclude<ButtonType, { kind: 'chain' }>;
	action: string;
}

/** The most steps in one chain button. */
export const CHAIN_MAX = 20;

export interface ParseResult {
	args: ButtonArgs | null;
	errors: string[];
	/** Problems that do not stop the button. */
	warnings: string[];
}

export const COLORS = ['blue', 'red', 'green', 'yellow', 'purple', 'orange', 'gray'] as const;
const KNOWN = new Set(['name', 'type', 'action', 'actions', 'color', 'class', 'width', 'height', 'align', 'remove', 'replace', 'templater', 'customcolor', 'customtextcolor', 'swap', 'id']);
const SIZE = /^\d{1,4}(\.\d+)?(px|em|rem|%|vw|vh)?$/;
const CLASS = /^[A-Za-z_][\w-]{0,63}$/;
export const ID = /^[\w-]{1,64}$/;

/** Splits text into lines. CRLF and LF both work. */
export function splitLines(text: string): string[] {
	return text.split(/\r?\n/);
}

function parsePlace(s: string): Place | null {
	const t = s.trim();
	if (t === 'append') return { kind: 'append' };
	if (t === 'prepend') return { kind: 'prepend' };
	const line = /^line\(\s*(\+?)\s*(\d{1,7})\s*\)$/.exec(t);
	if (line) {
		const n = Number(line[2]);
		const relative = line[1] === '+';
		if (!relative && n < 1) return null;
		return { kind: 'line', n, relative };
	}
	// Greedy match to the last ")", so a title with brackets works (Buttons issue #292).
	const note = /^note\((.+)\)$/.exec(t);
	if (note) {
		let title = note[1]!.trim();
		let mode: 'same' | 'split' | 'tab' = 'same';
		const m = /^(.*),\s*(split|tab)$/.exec(title);
		if (m) {
			title = m[1]!.trim();
			mode = m[2] as 'split' | 'tab';
		}
		if (!title) return null;
		return { kind: 'note', title, mode };
	}
	return null;
}

/** Parses the value of the type arg. */
export function parseType(value: string): ButtonType | null {
	const t = value.trim();
	const low = t.toLowerCase();
	if (low === 'command' || low === 'link' || low === 'copy' || low === 'calculate' || low === 'chain') return { kind: low };
	const m = /^(.*)\s+(text|template)$/i.exec(t);
	if (!m) return null;
	const place = parsePlace(m[1]!.replace(/^(append|prepend|line|note)/i, (w) => w.toLowerCase()));
	if (!place) return null;
	return m[2]!.toLowerCase() === 'text' ? { kind: 'text', place } : { kind: 'template', place };
}

function parseList(v: string): string[] | null {
	const m = /^\[(.*)\]$/.exec(v.trim());
	if (!m) return null;
	return m[1]!
		.split(',')
		.map((x) => x.trim())
		.filter((x) => x.length > 0);
}

function parseLineRef(s: string): LineRef | null {
	const m = /^(\+?)(\d{1,7})$/.exec(s.trim());
	if (!m) return null;
	const n = Number(m[2]);
	const relative = m[1] === '+';
	if (!relative && n < 1) return null;
	return { n, relative };
}

/** Parses the body of a ```button block (the text between the fences). */
export function parseButton(source: string): ParseResult {
	const errors: string[] = [];
	const warnings: string[] = [];
	const raw = new Map<string, string>();
	const all = splitLines(source);
	for (let i = 0; i < all.length; i++) {
		const t = all[i]!.trim();
		if (!t) continue;
		const m = /^(\S+)(?:\s+(.*))?$/.exec(t);
		if (!m) continue;
		const key = m[1]!.toLowerCase();
		let value = (m[2] ?? '').trim();
		// The actions arg of a chain is a JSON array that can use more lines. Take lines until the JSON is whole.
		if (key === 'actions' && value.startsWith('[')) {
			let j = i;
			while (!jsonWhole(value) && j + 1 < all.length && j - i < 200) value += '\n' + all[++j]!;
			i = j;
		}
		if (!KNOWN.has(key)) {
			warnings.push(`Unknown arg "${key}" is ignored.`);
			continue;
		}
		if (!value) {
			warnings.push(`The arg "${key}" has no value and is ignored.`);
			continue;
		}
		raw.set(key, value);
	}
	const name = raw.get('name') ?? '';
	if (!name) errors.push('The button has no name.');
	const typeText = raw.get('type');
	let type: ButtonType | null = null;
	if (!typeText) errors.push('The button has no type.');
	else {
		type = parseType(typeText);
		if (!type) errors.push(`The type "${typeText}" is not known.`);
	}
	const action = raw.get('action') ?? '';
	const chain: ChainStep[] = [];
	if (type?.kind === 'chain') parseChain(raw.get('actions'), chain, errors, warnings);
	else if (!action) errors.push('The button has no action.');
	if (type?.kind !== 'chain' && raw.has('actions')) warnings.push('The actions arg is only for chain buttons. It is ignored.');

	let color = (raw.get('color') ?? '').toLowerCase();
	if (color && !(COLORS as readonly string[]).includes(color)) {
		warnings.push(`The color "${color}" is not known.`);
		color = '';
	}
	const cls: string[] = [];
	for (const c of (raw.get('class') ?? '').split(/\s+/).filter(Boolean)) {
		if (CLASS.test(c)) cls.push(c);
		else warnings.push(`The class "${c}" is not a safe class name.`);
	}
	const size = (key: 'width' | 'height'): string => {
		const v = raw.get(key) ?? '';
		if (v && !SIZE.test(v)) {
			warnings.push(`The ${key} "${v}" is not a size.`);
			return '';
		}
		return v && /^\d+(\.\d+)?$/.test(v) ? `${v}px` : v;
	};
	const width = size('width');
	const height = size('height');
	const alignText = (raw.get('align') ?? '').toLowerCase();
	const align = alignText === 'left' || alignText === 'center' || alignText === 'right' ? alignText : '';
	if (alignText && !align) warnings.push(`The align "${alignText}" is not known.`);

	let remove: boolean | string[] = false;
	const removeText = raw.get('remove');
	if (removeText) {
		if (removeText.toLowerCase() === 'true') remove = true;
		else if (removeText.toLowerCase() === 'false') remove = false;
		else {
			const list = parseList(removeText);
			if (!list || list.some((id) => !ID.test(id))) errors.push(`The remove value "${removeText}" is not true or a list of ids.`);
			else remove = list;
		}
	}
	let replace: [LineRef, LineRef] | null = null;
	const replaceText = raw.get('replace');
	if (replaceText) {
		const list = parseList(replaceText);
		const a = list?.[0] !== undefined ? parseLineRef(list[0]) : null;
		const b = list?.[1] !== undefined ? parseLineRef(list[1]) : null;
		if (!list || list.length !== 2 || !a || !b) errors.push(`The replace value "${replaceText}" is not [start, end].`);
		else if (a.relative === b.relative && a.n > b.n) errors.push('In replace, the start line is after the end line.');
		else if (type && type.kind !== 'text' && type.kind !== 'template') errors.push('Only text and template buttons can replace lines.');
		else replace = [a, b];
	}
	if (raw.has('swap')) warnings.push('Swap buttons are not in this version. The arg is ignored.');
	const templater = (raw.get('templater') ?? '').toLowerCase() === 'true';

	if (errors.length > 0 || !type) return { args: null, errors, warnings };
	return { args: { name, type, action, color, cls, width, height, align, remove, replace, templater, chain }, errors, warnings };
}

function jsonWhole(text: string): boolean {
	try {
		JSON.parse(text);
		return true;
	} catch {
		return false;
	}
}

/** Reads the actions arg of a chain: a JSON array of {"type", "action"} objects. A nested chain is refused. */
function parseChain(text: string | undefined, out: ChainStep[], errors: string[], warnings: string[]): void {
	if (!text) {
		errors.push('A chain button needs an actions arg with a JSON list of steps.');
		return;
	}
	let list: unknown;
	try {
		list = JSON.parse(text);
	} catch {
		errors.push('The actions arg is not valid JSON.');
		return;
	}
	if (!Array.isArray(list) || list.length === 0) {
		errors.push('The actions arg must be a list with one or more steps.');
		return;
	}
	if (list.length > CHAIN_MAX) {
		errors.push(`A chain can have ${CHAIN_MAX} steps or fewer.`);
		return;
	}
	for (const [i, item] of (list as unknown[]).entries()) {
		const n = i + 1;
		if (typeof item !== 'object' || item === null || Array.isArray(item)) {
			errors.push(`Step ${n} of the chain is not an object.`);
			continue;
		}
		const o = item as Record<string, unknown>;
		const type = typeof o.type === 'string' ? parseType(o.type) : null;
		if (typeof o.type !== 'string' || typeof o.action !== 'string' || !o.action.trim()) errors.push(`Step ${n} of the chain needs a type and an action.`);
		else if (!type) errors.push(`Step ${n} of the chain has the type "${o.type}", which is not known.`);
		else if (type.kind === 'chain') errors.push(`Step ${n} is a chain. A chain in a chain is not in this version.`);
		else {
			const extra = Object.keys(o).filter((k) => k !== 'type' && k !== 'action');
			if (extra.length > 0) warnings.push(`Step ${n} of the chain ignores ${extra.join(', ')}.`);
			out.push({ type, action: o.action.trim() });
		}
	}
}

/**
 * A ```button block in note text. Lines are 0-based. end is the closing fence. idLine is the ^button-id line, or -1.
 * quote is the callout or quote prefix of the opening line (for example "> " or "> > "), or "" outside a callout.
 * depth is the number of ">" markers in quote. body has the quote markers removed, like the text that Obsidian renders.
 */
export interface BlockRange {
	start: number;
	end: number;
	idLine: number;
	id: string | null;
	body: string;
	quote: string;
	depth: number;
}

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const ID_LINE = /^\s*\^button-([\w-]{1,64})\s*$/;
/** One quote marker: up to 3 spaces, ">", and one optional space or tab (CommonMark). */
const MARKER = /^ {0,3}>[ \t]?/;

/** The number of quote markers at the start of a line. */
export function quoteDepth(line: string): number {
	let n = 0;
	let rest = line;
	for (let m = MARKER.exec(rest); m; m = MARKER.exec(rest)) {
		n++;
		rest = rest.slice(m[0].length);
	}
	return n;
}

/** Removes depth quote markers. Returns the prefix and the rest, or null when the line has fewer markers. */
export function stripQuote(line: string, depth: number): { prefix: string; rest: string } | null {
	let rest = line;
	for (let i = 0; i < depth; i++) {
		const m = MARKER.exec(rest);
		if (!m) return null;
		rest = rest.slice(m[0].length);
	}
	return { prefix: line.slice(0, line.length - rest.length), rest };
}

/**
 * Finds every ```button block in the lines of a note. A ```button inside another fence
 * (for example an example in a ````md block) is text, not a button, so it is skipped.
 * A block in a callout or a nested callout counts when each of its lines has the same number of ">" markers.
 * A line with fewer markers ends the callout, so a fence that is open at that line is not a button.
 */
export function findBlocks(lines: readonly string[]): BlockRange[] {
	const out: BlockRange[] = [];
	for (let i = 0; i < lines.length; i++) {
		const depth = quoteDepth(lines[i]!);
		const head = stripQuote(lines[i]!, depth)!;
		const open = FENCE.exec(head.rest);
		if (!open) continue;
		const marker = open[1]!;
		// Obsidian draws ````button (4 or more backticks) as a button too.
		const isButton = marker[0] === '`' && open[2]!.trim() === 'button';
		// The closing fence uses the same character, at least as long, and has no info text.
		let j = i + 1;
		let ended = false;
		const body: string[] = [];
		while (j < lines.length) {
			const inner = stripQuote(lines[j]!, depth);
			if (!inner) {
				ended = true;
				break;
			}
			const close = FENCE.exec(inner.rest);
			if (close && close[1]![0] === marker[0] && close[1]!.length >= marker.length && close[2]!.trim() === '') break;
			body.push(inner.rest);
			j++;
		}
		if (ended) {
			// The callout ended before the fence closed. Scan again from the line after the callout.
			i = j - 1;
			continue;
		}
		if (j >= lines.length) break;
		if (isButton) {
			// The id line must have exactly the quote depth of the block. Strip all its markers, then compare the depth.
			const after = j + 1 < lines.length ? stripQuote(lines[j + 1]!, quoteDepth(lines[j + 1]!)) : null;
			const m = after && quoteDepth(lines[j + 1]!) === depth ? ID_LINE.exec(after.rest) : null;
			out.push({ start: i, end: j, idLine: m ? j + 1 : -1, id: m ? m[1]! : null, body: body.join('\n'), quote: head.prefix, depth });
		}
		i = j;
	}
	return out;
}

/** The ids of inline buttons in a piece of text: `button-id`. */
export const INLINE = /^button-([\w-]{1,64})$/;

/**
 * Ids of `button-id` inline code spans in one line, not inside a double backtick run.
 * No lookbehind (iOS before 16.4 has none): a match after a backtick is skipped and the search goes on from the next character.
 */
export function inlineButtonIds(line: string): string[] {
	const out: string[] = [];
	const re = /`button-([\w-]{1,64})`(?!`)/g;
	for (let m = re.exec(line); m; m = re.exec(line)) {
		if (m.index > 0 && line[m.index - 1] === '`') {
			re.lastIndex = m.index + 1;
			continue;
		}
		out.push(m[1]!);
	}
	return out;
}
