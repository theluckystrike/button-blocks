// The only file that uses an internal API of Obsidian (app.commands). That API is not public and can change.
// Each function checks the shape first. When a part is missing, it gives a result that the caller shows as a notice.
import type { App } from 'obsidian';

export const COMMANDS_MISSING = 'Button Blocks cannot run commands in this Obsidian version. Nothing changed.';

interface RawCommand {
	id?: unknown;
	name?: unknown;
}
interface RawCommands {
	listCommands?: unknown;
	commands?: unknown;
	executeCommandById?: unknown;
}

export interface CommandInfo {
	id: string;
	name: string;
}

/** What the plugin needs from the command list. Tests give their own object. */
export interface CommandRunner {
	/** All commands, or null when the API is missing. */
	list(): CommandInfo[] | null;
	/** Runs a command by id. False when the API is missing or the command did not run. */
	run(id: string): boolean;
}

function raw(app: App): RawCommands | null {
	const c = (app as unknown as { commands?: unknown }).commands;
	return c && typeof c === 'object' ? c : null;
}

export function commandRunner(app: App): CommandRunner {
	return {
		list: () => {
			const c = raw(app);
			if (!c) return null;
			let items: unknown[] | null = null;
			if (typeof c.listCommands === 'function') items = (c.listCommands as () => unknown).call(c) as unknown[];
			else if (c.commands && typeof c.commands === 'object') items = Object.values(c.commands as Record<string, unknown>);
			if (!Array.isArray(items)) return null;
			const out: CommandInfo[] = [];
			for (const it of items as RawCommand[]) if (it && typeof it.id === 'string' && typeof it.name === 'string') out.push({ id: it.id, name: it.name });
			return out;
		},
		run: (id) => {
			const c = raw(app);
			if (!c || typeof c.executeCommandById !== 'function') return false;
			return (c.executeCommandById as (id: string) => unknown).call(c, id) !== false;
		},
	};
}

/**
 * Finds a command like Buttons does: by its full name ("Plugin: Name"), then by the name without the plugin part,
 * then by its id. Case does not matter. Gives null when nothing matches.
 */
export function findCommand(list: readonly CommandInfo[], action: string): CommandInfo | null {
	const want = action.trim().toLowerCase();
	if (!want) return null;
	const exact = list.find((c) => c.name.toLowerCase() === want);
	if (exact) return exact;
	const short = list.filter((c) => {
		const i = c.name.indexOf(': ');
		return i >= 0 && c.name.slice(i + 2).toLowerCase() === want;
	});
	if (short.length === 1) return short[0]!;
	return list.find((c) => c.id.toLowerCase() === want) ?? null;
}

/**
 * The template folders of the core Templates plugin and of Templater, like Buttons uses them.
 * Both settings are internal. A missing part gives no folder.
 */
export function templateFolders(app: App): string[] {
	const out: string[] = [];
	const add = (v: unknown) => {
		if (typeof v === 'string' && v.trim()) out.push(v.trim().replace(/^\/+|\/+$/g, ''));
	};
	try {
		const core = (app as unknown as { internalPlugins?: { getPluginById?: (id: string) => { instance?: { options?: { folder?: unknown } } } | null } }).internalPlugins;
		if (typeof core?.getPluginById === 'function') add(core.getPluginById('templates')?.instance?.options?.folder);
		const plugins = (app as unknown as { plugins?: { plugins?: Record<string, { settings?: { templates_folder?: unknown } }> } }).plugins;
		add(plugins?.plugins?.['templater-obsidian']?.settings?.templates_folder);
	} catch {
		// A changed internal shape gives no folders. The vault root and the link lookup still work.
	}
	return out;
}
