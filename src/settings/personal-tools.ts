import type { Settings } from '../core/types';

type ControlledKey = 'completion' | 'preview' | 'previewEngine' | 'texCompiler';
type Overrides = Partial<Pick<Settings, ControlledKey>>;
export interface ManagedPreferences { defaults: Overrides; project: Overrides }

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function filter(value: unknown): Overrides {
  const raw = object(value);
  const result: Overrides = {};
  if (typeof raw.completion === 'boolean') result.completion = raw.completion;
  if (typeof raw.preview === 'boolean') result.preview = raw.preview;
  if (raw.previewEngine === 'mathjax' || raw.previewEngine === 'tex') result.previewEngine = raw.previewEngine;
  if (raw.texCompiler === 'pdflatex' || raw.texCompiler === 'xelatex' || raw.texCompiler === 'lualatex') result.texCompiler = raw.texCompiler;
  return result;
}

export function managedPreferences(value: unknown): ManagedPreferences {
  const raw = object(value);
  return { defaults: filter(raw.defaults), project: filter(raw.project) };
}

export async function readManagedPreferences(): Promise<ManagedPreferences> {
  try {
    return managedPreferences(await chrome.runtime.sendMessage({ type: 'opt:personal-tools-settings' }));
  } catch {
    return managedPreferences(null);
  }
}

export function effectiveSettings(base: Settings, preferences: ManagedPreferences, hasProject: boolean): Settings {
  return { ...base, ...(hasProject ? {} : preferences.defaults), ...preferences.project };
}

// The editor consumes effective settings. The browser form edits its own four
// original values and keeps live cloud/project metadata from the editor.
export function browserForm(effective: Settings, original: Settings): Settings {
  return { ...effective, preview: original.preview, completion: original.completion,
    previewEngine: original.previewEngine, texCompiler: original.texCompiler };
}
