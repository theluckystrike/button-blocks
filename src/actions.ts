// Runs one button click. Each note write goes through app.vault.process (one atomic read and write),
// so an edit made between the click and the write is never lost. A new note is made only when no file has its path.
import { TFile, type App } from 'obsidian';
import type { ButtonArgs, Place } from './parse';
import { applyEdit, fillTemplate, noteDest, safeLink, safeTemplatePath, type EditPlan, type Target } from './edit';
import { calculate, formatNumber } from './calc';
import { COMMANDS_MISSING, findCommand, type CommandRunner } from './adapter';
import { PRO_LEADS, type ButtonBlocksSettings } from './settings';

export interface Deps {
	app: App;
	runner: CommandRunner;
	openUrl(url: string): void;
	copyText(text: string): Promise<void>;
	isPro(): boolean;
	proNotice(lead: string): void;
	notice(msg: string): void;
	settings(): ButtonBlocksSettings;
	/** Folders to look in for a template: core Templates and Templater. */
	templateFolders(): string[];
	/** Formats the current date and time with a Moment.js format. */
	formatDate(fmt: string): string;
}

export const TEMPLATER_TEXT = 'Button Blocks does not run Templater commands. This button has templater true, so nothing changed.';

/** After a write, moved gives the new first line of the clicked block (-1 when it is gone) and the note text. */
export type Outcome = { ok: true; moved?: { start: number; text: string } } | { ok: false; error: string };

function fail(deps: Deps, error: string): Outcome {
	deps.notice(error);
	return { ok: false, error };
}

/** Changes the note at path with one atomic vault.process call. On an edit error the text stays the same. */
async function processNote(deps: Deps, path: string, target: Target, build: (text: string) => EditPlan | string): Promise<Outcome> {
	const file = deps.app.vault.getFileByPath(path);
	if (!(file instanceof TFile)) return fail(deps, `The note ${path} is not in the vault. Nothing changed.`);
	let error: string | null = null;
	let warnings: string[] = [];
	let moved: { start: number; text: string } | undefined;
	await deps.app.vault.process(file, (data) => {
		const plan = build(data);
		if (typeof plan === 'string') {
			error = plan;
			return data;
		}
		const r = applyEdit(data, target, plan);
		if (!r.ok) {
			error = r.error;
			return data;
		}
		warnings = r.warnings;
		moved = { start: r.start, text: r.text };
		return r.text;
	});
	if (error !== null) return fail(deps, error);
	for (const w of warnings) deps.notice(w);
	if (deps.settings().doneNotice) deps.notice('The button changed this note.');
	return moved ? { ok: true, moved } : { ok: true };
}

/** Removes this button or the listed buttons after an action that does not write to the note. */
async function removeAfter(deps: Deps, args: ButtonArgs, target: Target, path: string): Promise<Outcome> {
	if (args.remove === false || (Array.isArray(args.remove) && args.remove.length === 0)) return { ok: true };
	return processNote(deps, path, target, () => ({ remove: args.remove }));
}

/** The text of a template note, or an error. */
async function readTemplate(deps: Deps, action: string, title: string): Promise<{ text: string } | { error: string }> {
	const p = safeTemplatePath(action);
	if (!p) return { error: `The template path "${action}" is not in the vault. Nothing changed.` };
	// Like Buttons: the path as given, then the core Templates folder and the Templater folder, then a link lookup.
	const vault = deps.app.vault;
	let file: unknown = vault.getFileByPath(p);
	for (const folder of deps.templateFolders()) {
		if (file instanceof TFile) break;
		const inFolder = safeTemplatePath(`${folder}/${p}`);
		if (inFolder) file = vault.getFileByPath(inFolder);
	}
	if (!(file instanceof TFile)) file = deps.app.metadataCache.getFirstLinkpathDest(p.replace(/\.md$/, ''), '');
	if (!(file instanceof TFile) || file.extension !== 'md') return { error: `The template ${p} is not in the vault. Nothing changed.` };
	const body = await deps.app.vault.cachedRead(file);
	const s = deps.settings();
	return { text: fillTemplate(body, title, (fmt) => deps.formatDate(fmt), s.template.dateFormat, s.template.timeFormat) };
}

async function toNewNote(deps: Deps, args: ButtonArgs, target: Target, path: string, place: Extract<Place, { kind: 'note' }>, content: (title: string) => Promise<{ text: string } | { error: string }>): Promise<Outcome> {
	const d = noteDest(path, place.title);
	if (!d) return fail(deps, `The note title "${place.title}" has a character that is not allowed in a file name, or a path part that leaves the vault. Nothing changed.`);
	const dest = d.path;
	const vault = deps.app.vault;
	// macOS and Windows see "Folder/Idea.md" and "folder/idea.md" as one file, and macOS also joins NFC and NFD accents.
	// So a path that differs only in capitals or accents counts as the same path.
	const loose = (p: string) => p.normalize('NFC').toLowerCase();
	const sameLoose = (p: string) => vault.getAbstractFileByPath(p) ?? vault.getAllLoadedFiles().find((f) => f.path !== '/' && loose(f.path) === loose(p)) ?? null;
	const existing = sameLoose(dest);
	let file: TFile;
	if (existing) {
		if (!(existing instanceof TFile)) return fail(deps, `A folder has the name ${dest}. Nothing changed.`);
		// Never overwrite a note. Open the one that is there.
		deps.notice(`The note ${dest} exists. It opens, and nothing is written to it.`);
		file = existing;
	} else {
		const c = await content(place.title.replace(/^.*\//, '').trim());
		if ('error' in c) return fail(deps, c.error);
		// note(Folder/Title): make each missing folder, like Buttons. A file with a folder name stops the click.
		const parts = d.folder ? d.folder.split('/') : [];
		for (let i = 1; i <= parts.length; i++) {
			const sub = parts.slice(0, i).join('/');
			const at = sameLoose(sub);
			if (at && at.path !== sub) return fail(deps, `The folder ${at.path} has the same name with other capitals or accents. Use that name. Nothing changed.`);
			if (at instanceof TFile) return fail(deps, `A file has the name ${sub}, so the folder cannot be made. Nothing changed.`);
			if (!at) await vault.createFolder(sub);
		}
		file = await vault.create(dest, c.text);
	}
	const leaf = deps.app.workspace.getLeaf(place.mode === 'tab' ? 'tab' : place.mode === 'split' ? 'split' : false);
	await leaf.openFile(file);
	return removeAfter(deps, args, target, path);
}

/** Runs the action of one button. path is the note that holds the button. */
export async function runButton(deps: Deps, args: ButtonArgs, target: Target, path: string): Promise<Outcome> {
	const type = args.type;
	// A chain is checked as a whole before any step runs, so a Pro step never leaves a chain half done.
	const kinds = type.kind === 'chain' ? args.chain.map((c) => c.type.kind) : [type.kind];
	const proKind = kinds.find((k) => k === 'template' || k === 'calculate');
	if (proKind && !deps.isPro()) {
		deps.proNotice(proKind === 'template' ? PRO_LEADS.template : PRO_LEADS.calculate);
		return { ok: false, error: 'pro' };
	}
	// Raw <% %> text would replace or fill lines of the note. Refuse the whole click.
	if (args.templater) return fail(deps, TEMPLATER_TEXT);

	switch (type.kind) {
		case 'chain': {
			// Each step runs in sequence on the note of the button, and finds the chain block again.
			// The first step that fails stops the chain. Its remove arg runs once, after the last step.
			// After each write the block position moves with the lines added above it, and the note text is kept.
			// A later step with equal blocks then edits only when the note has that text, so it never hits the other block.
			// Steps that ran before a failed step stay in the note. There is no undo.
			if (args.chain.length === 0) return fail(deps, 'This chain has no steps. Nothing changed.');
			const file = deps.app.vault.getFileByPath(path);
			let t: Target = file instanceof TFile ? { ...target, snapshot: await deps.app.vault.read(file) } : target;
			for (const [i, step] of args.chain.entries()) {
				const r = await runButton(deps, { ...args, type: step.type, action: step.action, remove: false, replace: null, chain: [] }, t, path);
				if (!r.ok) return fail(deps, `Step ${i + 1} of the chain failed, so the steps after it did not run.`);
				if (r.moved) {
					if (r.moved.start < 0) return fail(deps, `Step ${i + 1} removed the chain button, so the steps after it did not run.`);
					t = { body: t.body, id: t.id, hint: r.moved.start, snapshot: r.moved.text };
				}
			}
			return removeAfter(deps, args, t, path);
		}
		case 'command': {
			const list = deps.runner.list();
			if (!list) return fail(deps, COMMANDS_MISSING);
			const cmd = findCommand(list, args.action);
			if (!cmd) return fail(deps, `No command has the name "${args.action}". Nothing changed.`);
			if (!deps.runner.run(cmd.id)) return fail(deps, `The command "${cmd.name}" did not run.`);
			return removeAfter(deps, args, target, path);
		}
		case 'link': {
			const url = safeLink(args.action);
			if (!url) return fail(deps, 'This link is not opened. Only http, https, mailto and obsidian links work.');
			deps.openUrl(url);
			return removeAfter(deps, args, target, path);
		}
		case 'copy': {
			await deps.copyText(args.action);
			deps.notice('The text is copied.');
			return removeAfter(deps, args, target, path);
		}
		case 'calculate': {
			// The empty line keeps the ^button-id line apart from the result, so the id stays a block id.
			const s = deps.settings();
			return processNote(deps, path, target, (data) => {
				const r = calculate(args.action, data.split(/\r?\n/));
				if (!r.ok) return `${r.error} Nothing changed.`;
				return { insert: { place: { kind: 'line', n: 1, relative: true }, text: `\n${s.calc.prefix}${formatNumber(r.value, s.calc.decimals)}` }, remove: args.remove };
			});
		}
		case 'text':
		case 'template': {
			const place = type.place;
			const title = path.replace(/^.*\//, '').replace(/\.md$/, '');
			const content = async (t: string) => (type.kind === 'text' ? { text: args.action } : readTemplate(deps, args.action, t));
			if (place.kind === 'note') return toNewNote(deps, args, target, path, place, content);
			const c = await content(title);
			if ('error' in c) return fail(deps, c.error);
			return processNote(deps, path, target, () => (args.replace ? { replace: { range: args.replace, text: c.text }, remove: args.remove } : { insert: { place, text: c.text }, remove: args.remove }));
		}
	}
}
