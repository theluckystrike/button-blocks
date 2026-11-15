// s1114a F5. The chain type of Buttons: a JSON actions list that runs its steps in sequence.
import { afterEach, describe, expect, it } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import ButtonBlocksPlugin from '../src/main';
import { CHAIN_MAX, parseButton } from '../src/parse';
import { bindPro, resetPro } from '../src/pro';
import manifest from '../manifest.json';

// The first chain example of the Buttons README, as it is.
const README_CHAIN = `name Manage Field
type chain
actions [
  {"type": "append text", "action": "exercise::"},
  {"type": "command", "action": "Metadata Menu: Manage field at cursor"}
]`;

const chainBody = (steps: object[], extra = '') => `name Go\ntype chain\nactions ${JSON.stringify(steps, null, 1)}${extra}`;

async function setup(text: string, path = 'N.md') {
	const app = App.createConfigured__({ files: { [path]: text } });
	const plugin = new ButtonBlocksPlugin(app as never, manifest as never);
	await plugin.loadSettings();
	const notices: string[] = [];
	const pro: string[] = [];
	plugin.deps = ((orig) => () => ({ ...orig.call(plugin), notice: (m: string) => notices.push(m), proNotice: (l: string) => pro.push(l) }))(plugin.deps);
	const ran: string[] = [];
	plugin.runner = { list: () => [{ id: 'editor:toggle-bold', name: 'Toggle bold' }], run: (id) => (ran.push(id), true) };
	const read = async () => app.vault.read(app.vault.getFileByPath(path)!);
	const click = async (body: string, hint = 1, hintEnd?: number) => {
		const p = parseButton(body);
		if (!p.args) throw new Error(p.errors.join(' '));
		return plugin.click(p.args, { body, id: null, hint, hintEnd }, path);
	};
	return { app, plugin, notices, pro, ran, read, click };
}
const wrap = (body: string) => `# N\n\`\`\`button\n${body}\n\`\`\`\ntail\n`;

afterEach(() => resetPro());

describe('chain parse', () => {
	it('reads the README example with a JSON list on more lines, with no warnings', () => {
		const p = parseButton(README_CHAIN);
		expect(p.errors).toEqual([]);
		expect(p.warnings).toEqual([]);
		expect(p.args?.type).toEqual({ kind: 'chain' });
		expect(p.args?.chain).toEqual([
			{ type: { kind: 'text', place: { kind: 'append' } }, action: 'exercise::' },
			{ type: { kind: 'command' }, action: 'Metadata Menu: Manage field at cursor' },
		]);
	});
	it('reads a JSON list on one line, and the args after it', () => {
		const p = parseButton('name A\ntype chain\nactions [{"type":"copy","action":"x"}]\ncolor blue');
		expect(p.args?.chain).toHaveLength(1);
		expect(p.args?.color).toBe('blue');
	});
	it.each([
		['name A\ntype chain', 'needs an actions arg'],
		['name A\ntype chain\nactions [{"type": "copy",', 'not valid JSON'],
		['name A\ntype chain\nactions []', 'one or more steps'],
		['name A\ntype chain\nactions [1]', 'not an object'],
		['name A\ntype chain\nactions [{"type":"copy"}]', 'needs a type and an action'],
		['name A\ntype chain\nactions [{"type":"swap","action":"x"}]', 'not known'],
		['name A\ntype chain\nactions [{"type":"chain","action":"x"}]', 'chain in a chain'],
		[chainBody(Array.from({ length: CHAIN_MAX + 1 }, () => ({ type: 'copy', action: 'x' }))), `${CHAIN_MAX} steps or fewer`],
		[`${chainBody([{ type: 'append text', action: 'x' }])}\nreplace [1, 2]`, 'Only text and template'],
	])('refuses %j', (body, msg) => {
		const p = parseButton(body);
		expect(p.args).toBeNull();
		expect(p.errors.join(' ')).toContain(msg);
	});
	it('warns about step keys that it ignores, and about actions on another type', () => {
		expect(parseButton(chainBody([{ type: 'copy', action: 'x', remove: true }])).warnings.join(' ')).toContain('ignores remove');
		expect(parseButton('name A\ntype copy\naction x\nactions [1]').warnings.join(' ')).toContain('only for chain');
	});
});

describe('chain click', () => {
	it('runs each step in sequence on the note of the button', async () => {
		const body = chainBody([
			{ type: 'append text', action: 'A' },
			{ type: 'line(+1) text', action: 'B' },
			{ type: 'command', action: 'Toggle bold' },
		]);
		const c = await setup(wrap(body));
		expect(await c.click(body)).toEqual({ ok: true });
		expect(await c.read()).toBe(wrap(body).replace('```\ntail\n', '```\nB\ntail\nA\n'));
		expect(c.ran).toEqual(['editor:toggle-bold']);
	});
	it('stops at the first step that fails, and the steps after it do not run', async () => {
		const body = chainBody([
			{ type: 'command', action: 'Format my disk' },
			{ type: 'append text', action: 'A' },
		]);
		const c = await setup(wrap(body));
		const r = await c.click(body);
		expect(r?.ok).toBe(false);
		expect(await c.read()).toBe(wrap(body));
		expect(c.notices.join(' ')).toContain('Step 1 of the chain failed');
	});
	it('checks Pro for the whole chain before the first step', async () => {
		const body = chainBody([
			{ type: 'append text', action: 'A' },
			{ type: 'calculate', action: '1+1' },
		]);
		const c = await setup(wrap(body));
		expect((await c.click(body))?.ok).toBe(false);
		expect(c.pro).toHaveLength(1);
		expect(await c.read()).toBe(wrap(body));
		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		expect((await c.click(body))?.ok).toBe(true);
		expect(await c.read()).toContain('A\n');
	});
	it('runs remove true one time, after the last step', async () => {
		const body = chainBody([{ type: 'append text', action: 'A' }, { type: 'prepend text', action: 'P' }], '\nremove true');
		const c = await setup(wrap(body));
		expect((await c.click(body))?.ok).toBe(true);
		expect(await c.read()).toBe('P\n# N\ntail\nA\n');
	});
	it('refuses templater true before any step runs', async () => {
		const body = chainBody([{ type: 'append text', action: 'A' }], '\ntemplater true');
		const c = await setup(wrap(body));
		expect((await c.click(body))?.ok).toBe(false);
		expect(await c.read()).toBe(wrap(body));
	});
	it('works in a callout and keeps the "> " prefix', async () => {
		const body = chainBody([{ type: 'line(+1) text', action: 'X' }]);
		const text = `> [!note]\n${['```button', ...body.split('\n'), '```'].map((l) => `> ${l}`).join('\n')}\n> end\n`;
		const c = await setup(text);
		const r = await c.click(body, 0, text.split('\n').length - 2);
		expect(r).toEqual({ ok: true });
		expect(await c.read()).toBe(text.replace('> ```\n> end', '> ```\n> X\n> end'));
	});
});
