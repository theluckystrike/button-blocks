// Pure note edits. Text in, text out. Each edit finds the button block again by its body and id,
// so a render position that is out of date never points an edit at other text.
// When the block is not found or a range is not valid, the note text stays the same and an error comes back.
import { findBlocks, quoteDepth, splitLines, type BlockRange, type LineRef, type Place } from './parse';

/**
 * The button that was clicked. hint is the 0-based first line from the last render, or -1.
 * hintEnd is the last line of the rendered section when the section is larger than the block (a callout).
 */
export interface Target {
	body: string;
	id: string | null;
	hint: number;
	hintEnd?: number;
	/**
	 * The note text after the last write of this click (a chain). When the note now has other text and equal
	 * blocks, the hint can point at the other block, so the edit stops.
	 */
	snapshot?: string;
}

/** start is the first line of the clicked block after the edit, or -1 when the edit removed it. */
export type EditResult = { ok: true; text: string; warnings: string[]; start: number } | { ok: false; error: string };

/** What one click changes in the note of the button. */
export interface EditPlan {
	insert?: { place: Exclude<Place, { kind: 'note' }>; text: string };
	replace?: { range: [LineRef, LineRef]; text: string };
	remove?: boolean | string[];
}

export const NOT_FOUND = 'The button is no longer in this note. Nothing changed.';

function norm(body: string): string {
	// Trim both sides. Obsidian and this parser can remove the space after a callout ">" in different ways.
	const lines = splitLines(body).map((l) => l.trim());
	while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
	return lines.join('\n');
}

/** Finds the clicked block in the note lines, or null. With several equal blocks, the one nearest the hint wins. */
export function locate(lines: readonly string[], target: Target): BlockRange | null {
	const body = norm(target.body);
	const hits = findBlocks(lines).filter((b) => norm(b.body) === body && (target.id === null || b.id === target.id));
	if (hits.length === 0) return null;
	// Two equal blocks: the position from the click must hit one block start exactly. Never guess.
	if (hits.length > 1) {
		if (target.snapshot !== undefined && splitLines(target.snapshot).join('\n') !== lines.join('\n')) return null;
		const exact = hits.find((b) => b.start === target.hint);
		if (exact) return exact;
		// A block in a callout: the section is the whole callout. Exactly one equal block must be in it.
		const end = target.hintEnd;
		if (end === undefined || target.hint < 0) return null;
		const inside = hits.filter((b) => b.start >= target.hint && lastLine(b) <= end);
		return inside.length === 1 ? inside[0]! : null;
	}
	return hits[0]!;
}

/** The last line of a block: the ^button-id line when there is one. */
export function lastLine(b: BlockRange): number {
	return b.idLine >= 0 ? b.idLine : b.end;
}

interface Splice {
	from: number;
	/** Exclusive end. from === to is an insert. */
	to: number;
	lines: string[];
}

/** Lines of real content. A final empty string after the last line break is not a line. */
function contentLength(lines: readonly string[]): number {
	return lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
}

function frontmatterEnd(lines: readonly string[]): number {
	if (lines[0]?.trim() !== '---') return 0;
	for (let i = 1; i < lines.length; i++) if (lines[i]!.trim() === '---') return i + 1;
	return 0;
}

function refIndex(ref: LineRef, block: BlockRange): number {
	return ref.relative ? lastLine(block) + ref.n : ref.n - 1;
}

/** Applies one click to the note text. Returns an error and changes nothing when any part is not valid. */
export function applyEdit(text: string, target: Target, plan: EditPlan): EditResult {
	// Keep the line end of each line. New lines take the line end that the note uses most.
	const parts = text.split(/(\r?\n)/);
	const lines = parts.filter((_, i) => i % 2 === 0);
	const eols = parts.filter((_, i) => i % 2 === 1);
	const crlf = eols.filter((e) => e === '\r\n').length;
	const eol = crlf > eols.length - crlf ? '\r\n' : '\n';
	const block = locate(lines, target);
	if (!block) return { ok: false, error: NOT_FOUND };
	const len = contentLength(lines);
	const last = lastLine(block);
	const warnings: string[] = [];
	const splices: Splice[] = [];
	const insideBlock = (i: number) => i > block.start && i <= last;
	// A block in a callout: new lines inside the callout get the same ">" prefix, so the callout stays whole.
	let regionStart = block.start;
	let regionEnd = last;
	if (block.depth > 0) {
		while (regionStart > 0 && quoteDepth(lines[regionStart - 1]!) >= block.depth) regionStart--;
		while (regionEnd + 1 < len && quoteDepth(lines[regionEnd + 1]!) >= block.depth) regionEnd++;
	}
	const inCallout = (i: number) => block.depth > 0 && i >= regionStart && i <= regionEnd;
	const quote = (add: string[]) => add.map((l) => (l === '' ? block.quote.trimEnd() : block.quote + l));

	if (plan.insert) {
		const add = splitLines(plan.insert.text);
		const p = plan.insert.place;
		let at: number;
		if (p.kind === 'append') at = len;
		else if (p.kind === 'prepend') at = frontmatterEnd(lines);
		else at = p.relative ? last + p.n : p.n - 1;
		if (at < 0 || at > len) return { ok: false, error: `Line ${p.kind === 'line' ? (p.relative ? `+${p.n}` : p.n) : at + 1} is not in this note. Nothing changed.` };
		if (insideBlock(at)) return { ok: false, error: 'The text would go inside the button block. Nothing changed.' };
		if (p.kind === 'line' && inCallout(at - 1)) splices.push({ from: at, to: at, lines: quote(add) });
		// A plain line right after a quote line joins that quote (lazy continuation). An empty line keeps it apart.
		else if (p.kind === 'append' && at > 0 && quoteDepth(lines[at - 1]!) > 0) splices.push({ from: at, to: at, lines: ['', ...add] });
		else splices.push({ from: at, to: at, lines: add });
	}
	if (plan.replace) {
		const from = refIndex(plan.replace.range[0], block);
		const to = refIndex(plan.replace.range[1], block);
		if (from < 0 || to >= len || from > to) return { ok: false, error: `The replace range is not in this note (${len} lines). Nothing changed.` };
		if (from <= last && to >= block.start) return { ok: false, error: 'The replace range would overwrite the button. Nothing changed.' };
		const add = splitLines(plan.replace.text);
		const inside = [from, to].filter(inCallout).length;
		if (inside === 1) return { ok: false, error: 'The replace range crosses the edge of the callout of the button. Nothing changed.' };
		splices.push({ from, to: to + 1, lines: inside === 2 ? quote(add) : add });
	}
	if (plan.remove === true) {
		splices.push({ from: block.start, to: last + 1, lines: [] });
	} else if (Array.isArray(plan.remove)) {
		const all = findBlocks(lines);
		for (const id of new Set(plan.remove)) {
			const b = all.find((x) => x.id === id);
			if (!b) {
				warnings.push(`No button with the id ${id} is in this note.`);
				continue;
			}
			splices.push({ from: b.start, to: lastLine(b) + 1, lines: [] });
		}
	}

	splices.sort((a, b) => a.from - b.from || a.to - b.to);
	for (let i = 1; i < splices.length; i++) {
		const prev = splices[i - 1]!;
		const cur = splices[i]!;
		if (cur.from < prev.to) return { ok: false, error: 'Two parts of this button change the same lines. Nothing changed.' };
	}
	const out = [...lines];
	const ends = [...eols];
	for (const s of [...splices].reverse()) {
		out.splice(s.from, s.to - s.from, ...s.lines);
		ends.splice(s.from, s.to - s.from, ...s.lines.map(() => eol));
	}
	// Where the clicked block is now: each splice wholly above it moves it. A splice over it removes it.
	let start = block.start;
	for (const s of splices) {
		if (s.from <= block.start && s.to > block.start) {
			start = -1;
			break;
		}
		if (s.to <= block.start) start += s.lines.length - (s.to - s.from);
	}
	return { ok: true, text: out.map((l, i) => l + (ends[i] ?? (i < out.length - 1 ? eol : ''))).join(''), warnings, start };
}

/** One file or folder name: no path characters, no characters that Obsidian refuses, no control characters. */
export function safeTitle(title: string): string | null {
	const t = title.trim();
	if (!t || t.length > 200) return null;
	if (/[\\/:*?"<>|#^[\]]/.test(t)) return null;
	if (Array.from(t).some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return null;
	// Windows refuses these device names, also with an extension. A file name has 255 bytes or fewer (with ".md").
	if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(t)) return null;
	if (new TextEncoder().encode(t).length > 250) return null;
	// A name that starts with "." is hidden (for example .obsidian). Windows refuses a name that ends with ".".
	if (t.startsWith('.') || t.endsWith('.') || t.includes('..')) return null;
	return t;
}

/** The parts of a new note path. folder is "" or a vault folder path with no slash at the ends. */
export interface NoteDest {
	folder: string;
	path: string;
}

/**
 * The path of a new note. note(Title) goes next to the note at sourcePath.
 * note(Folder/Title) goes in that folder from the vault root, like Buttons.
 * A leading "/", a backslash, a drive letter, an empty part, ".", ".." and hidden parts are refused.
 */
export function noteDest(sourcePath: string, title: string): NoteDest | null {
	const raw = title.trim();
	if (!raw.includes('/')) {
		const t = safeTitle(raw);
		if (!t) return null;
		const slash = sourcePath.lastIndexOf('/');
		const folder = slash >= 0 ? sourcePath.slice(0, slash) : '';
		return { folder, path: folder ? `${folder}/${t}.md` : `${t}.md` };
	}
	if (raw.length > 400 || raw.startsWith('/') || raw.includes('\\')) return null;
	const parts = raw.split('/').map((x) => x.trim());
	if (parts.length > 10) return null;
	const safe = parts.map(safeTitle);
	if (safe.some((x) => x === null)) return null;
	const names = safe as string[];
	const folder = names.slice(0, -1).join('/');
	return { folder, path: `${folder}/${names[names.length - 1]!}.md` };
}

/** The path of a new note, or null. See noteDest. */
export function notePath(sourcePath: string, title: string): string | null {
	return noteDest(sourcePath, title)?.path ?? null;
}

/** A template path that stays in the vault: relative, no .. part, no scheme, no control characters. */
export function safeTemplatePath(p: string): string | null {
	const t = p.trim().replace(/^\[\[|\]\]$/g, '').trim();
	if (!t || t.startsWith('/') || t.startsWith('\\') || /^[A-Za-z]:/.test(t) || /^[a-z][\w+.-]*:/i.test(t)) return null;
	if (Array.from(t).some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return null;
	if (t.split(/[\\/]/).some((part) => part === '' || part === '..' || part === '.')) return null;
	return t.endsWith('.md') ? t : `${t}.md`;
}

/** Fills {{title}}, {{date}} and {{time}} like core Templates. {{date:FORMAT}} uses the format given. */
export function fillTemplate(body: string, title: string, format: (fmt: string) => string, dateFmt: string, timeFmt: string): string {
	return body.replace(/\{\{\s*(title|date|time)(?::([^}]*))?\s*\}\}/gi, (_m, key: string, fmt: string | undefined) => {
		const k = key.toLowerCase();
		if (k === 'title') return title;
		return format(fmt?.trim() || (k === 'date' ? dateFmt : timeFmt));
	});
}

/** Link schemes that a link button may open. */
export const LINK_SCHEMES = ['http:', 'https:', 'mailto:', 'obsidian:'];

/** The URL when its scheme is allowed, else null. javascript:, data:, file: and the rest are refused. */
export function safeLink(raw: string): string | null {
	// Browsers drop control characters and spaces inside a scheme, so test the same cleaned text.
	const t = raw.trim();
	const cleaned = Array.from(t)
		.filter((ch) => ch.charCodeAt(0) > 0x20 && ch.charCodeAt(0) !== 0x7f)
		.join('');
	const m = /^([a-z][a-z0-9+.-]*:)/i.exec(cleaned);
	if (!m) return null;
	if (!LINK_SCHEMES.includes(m[1]!.toLowerCase())) return null;
	if (cleaned !== t.replace(/\s/g, '')) return null;
	return t;
}

/** Formats a date with the common Moment.js tokens: YYYY, YY, MM, M, DD, D, HH, H, hh, h, mm, ss and A. Text in [brackets] stays as it is. */
export function formatDate(d: Date, fmt: string): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	const h12 = d.getHours() % 12 || 12;
	const map: Record<string, string> = {
		YYYY: String(d.getFullYear()),
		YY: String(d.getFullYear()).slice(-2),
		MM: pad(d.getMonth() + 1),
		M: String(d.getMonth() + 1),
		DD: pad(d.getDate()),
		D: String(d.getDate()),
		HH: pad(d.getHours()),
		H: String(d.getHours()),
		hh: pad(h12),
		h: String(h12),
		mm: pad(d.getMinutes()),
		ss: pad(d.getSeconds()),
		A: d.getHours() < 12 ? 'AM' : 'PM',
	};
	return fmt.replace(/\[([^\]]*)\]|YYYY|YY|MM|M|DD|D|HH|H|hh|h|mm|ss|A/g, (m: string, lit: string | undefined) => (lit !== undefined ? lit : (map[m] ?? m)));
}
