import { PluginSettingTab, type SettingDefinitionItem, type Setting } from 'obsidian';
import { sponsorsSettingItems, proNoticeKind, renderProValueCard } from './license/github-obsidian';
import { PRO_UI, isPro } from './pro';
import type ButtonBlocksPlugin from './main';

export interface ButtonBlocksSettings {
	/** Show a short notice after a button changes a note. */
	doneNotice: boolean;
	/** Template buttons (Pro). */
	template: { dateFormat: string; timeFormat: string };
	/** Calculate buttons (Pro). */
	calc: { decimals: number; prefix: string };
}

export const DEFAULT_SETTINGS: ButtonBlocksSettings = {
	doneNotice: false,
	template: { dateFormat: 'YYYY-MM-DD', timeFormat: 'HH:mm' },
	calc: { decimals: 4, prefix: 'Result: ' },
};

export const DECIMALS_MAX = 10;

/** First sentences of the Pro notices. */
export const PRO_LEADS = {
	template: 'Template buttons are a Pro feature.',
	calculate: 'Calculate buttons are a Pro feature.',
	check: 'The vault check is a Pro feature.',
} as const;

function str(v: unknown, def: string, max = 100): string {
	return typeof v === 'string' && v.length <= max ? v : def;
}

function obj(v: unknown): Record<string, unknown> {
	return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Fills gaps and drops bad values from saved data, so old, partial or hand-edited data.json never breaks the plugin. */
export function normalizeSettings(saved: unknown): ButtonBlocksSettings {
	const s = obj(saved);
	const t = obj(s.template);
	const c = obj(s.calc);
	const dec = c.decimals;
	return {
		doneNotice: typeof s.doneNotice === 'boolean' ? s.doneNotice : DEFAULT_SETTINGS.doneNotice,
		template: {
			dateFormat: str(t.dateFormat, DEFAULT_SETTINGS.template.dateFormat) || DEFAULT_SETTINGS.template.dateFormat,
			timeFormat: str(t.timeFormat, DEFAULT_SETTINGS.template.timeFormat) || DEFAULT_SETTINGS.template.timeFormat,
		},
		calc: {
			decimals: typeof dec === 'number' && Number.isInteger(dec) && dec >= 0 && dec <= DECIMALS_MAX ? dec : DEFAULT_SETTINGS.calc.decimals,
			prefix: str(c.prefix, DEFAULT_SETTINGS.calc.prefix, 40),
		},
	};
}

/** Reads a dotted key such as calc.decimals. */
export function getPath(settings: ButtonBlocksSettings, key: string): unknown {
	let cur: unknown = settings;
	for (const part of key.split('.')) cur = obj(cur)[part];
	return cur;
}

/** Writes a dotted key and gives the repaired settings. */
export function setPath(settings: ButtonBlocksSettings, key: string, value: unknown): ButtonBlocksSettings {
	const copy = structuredClone(settings) as unknown as Record<string, unknown>;
	const parts = key.split('.');
	let cur = copy;
	for (const part of parts.slice(0, -1)) {
		cur[part] = obj(cur[part]);
		cur = cur[part] as Record<string, unknown>;
	}
	cur[parts[parts.length - 1]!] = value;
	return normalizeSettings(copy);
}

export class ButtonBlocksSettingTab extends PluginSettingTab {
	plugin: ButtonBlocksPlugin;

	constructor(app: ConstructorParameters<typeof PluginSettingTab>[0], plugin: ButtonBlocksPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: 'group',
				heading: 'Buttons',
				items: [
					{
						name: 'Show a notice after a change',
						desc: 'A short notice tells you when a button changed a note.',
						control: { type: 'toggle', key: 'doneNotice', defaultValue: DEFAULT_SETTINGS.doneNotice },
					},
				],
			},
			{
				type: 'group',
				heading: 'Template buttons',
				items: [
					{
						name: 'Date format',
						desc: 'The format of {{date}} in a template. It uses Moment.js tokens such as YYYY, MM, DD, HH and mm.',
						control: { type: 'text', key: 'template.dateFormat', defaultValue: DEFAULT_SETTINGS.template.dateFormat },
					},
					{
						name: 'Time format',
						desc: 'The format of {{time}} in a template.',
						control: { type: 'text', key: 'template.timeFormat', defaultValue: DEFAULT_SETTINGS.template.timeFormat },
					},
				],
			},
			{
				type: 'group',
				heading: 'Calculate buttons',
				items: [
					{
						name: 'Decimal places',
						desc: 'The most decimal places in a result.',
						control: { type: 'slider', key: 'calc.decimals', defaultValue: DEFAULT_SETTINGS.calc.decimals, min: 0, max: DECIMALS_MAX, step: 1 },
					},
					{
						name: 'Result text',
						desc: 'The text before the result in the note.',
						control: { type: 'text', key: 'calc.prefix', defaultValue: DEFAULT_SETTINGS.calc.prefix },
					},
				],
			},
			{
				type: 'group',
				heading: 'Pro',
				items: [
					{
						name: 'Pro features',
						desc: isPro()
							? 'Pro is on. Template buttons, calculate buttons and the vault check work.'
							: 'Free version has command, link, text, copy, remove, replace and inline buttons. Pro adds three more.',
					},
				],
			},
			{
				name: 'Pro catalog value',
				visible: () => !this.plugin.pro || proNoticeKind(this.plugin.pro) === 'pitch',
				render: (setting: Setting) => {
					setting.settingEl.empty();
					renderProValueCard(setting.settingEl, {
						pluginId: 'button-blocks',
						surface: 'settings',
						detail: PRO_UI.proSummary,
						proFeatures: [
							'Template buttons that insert filled Templates or Templater notes with {{title}}, {{date}} and {{time}}',
							'Calculate buttons that evaluate safe math across note lines like $3 + $4 * 2',
							'Vault-wide button check command to find broken blocks, unknown commands and missing templates',
						],
					});
				},
			},
			...(this.plugin.pro ? sponsorsSettingItems(this.plugin.pro, PRO_UI) : []),
		];
	}

	getControlValue(key: string): unknown {
		return getPath(this.plugin.settings, key);
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		this.plugin.settings = setPath(this.plugin.settings, key, value);
		await this.plugin.saveSettings();
	}
}
