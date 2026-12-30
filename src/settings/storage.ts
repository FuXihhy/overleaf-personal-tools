import { DEFAULT_SETTINGS, type Settings } from '../core/types';
import { validatePreviewSourceSettings } from '../core/preview-sources';

export function isDiscoveryName(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value !== '.' && value !== '..'
    && /^[^/\\\u0000-\u001f\u007f]{1,128}$/u.test(value);
}

export function validateSettings(value: unknown): Settings {
  const s = (value && typeof value === 'object' ? value : {}) as Partial<Settings>;
  const previewSources = validatePreviewSourceSettings(s.previewSources);
  const path = (v: unknown): v is string => typeof v === 'string' && v.length <= 512 && !v.includes('..') && !v.startsWith('/') && !/[\0\r\n]/.test(v);
  return {
    ...DEFAULT_SETTINGS,
    rootFile: path(s.rootFile) ? s.rootFile : undefined,
    extraFilesMode: ['auto','manual','none'].includes(s.extraFilesMode || '') ? s.extraFilesMode! : 'auto',
    extraFiles: Array.isArray(s.extraFiles) ? [...new Set(s.extraFiles.filter(path))].slice(0,100) : [],
    autoFileName: isDiscoveryName(s.autoFileName) ? s.autoFileName : DEFAULT_SETTINGS.autoFileName,
    completion: typeof s.completion === 'boolean' ? s.completion : true,
    preview: typeof s.preview === 'boolean' ? s.preview : true,
    previewSources,
    previewOrder: previewSources && (s.previewOrder === 'document' || s.previewOrder === 'manual') ? s.previewOrder : undefined,
    previewEngine: s.previewEngine === 'tex' ? 'tex' : 'mathjax',
    texBackend: s.texBackend === 'local' ? 'local' : 'overleaf',
    texCompiler: ['pdflatex','xelatex','lualatex'].includes(s.texCompiler||'') ? s.texCompiler! : 'pdflatex',
    cloudProjectId: typeof s.cloudProjectId==='string' && /^[a-f0-9]{24}$/.test(s.cloudProjectId) ? s.cloudProjectId : undefined,
    cloudProjectName: typeof s.cloudProjectName==='string' ? s.cloudProjectName.slice(0,200) : undefined,
    cloudCompiler: ['pdflatex','xelatex','lualatex'].includes(s.cloudCompiler||'') ? s.cloudCompiler : undefined,
    cloudTexLiveVersion: typeof s.cloudTexLiveVersion==='string' && /^\d{4}$/.test(s.cloudTexLiveVersion) ? s.cloudTexLiveVersion : undefined,
  };
}
export async function loadSettings(projectId: string, observeProject?: (exists: boolean) => void): Promise<Settings> {
  const key = 'project:' + projectId;
  const data = await chrome.storage.local.get(['defaults',key]);
  observeProject?.(Boolean(data[key]));
  if (data[key]) return validateSettings(data[key]);
  // Older global defaults can contain manual paths from another project.
  return { ...DEFAULT_SETTINGS, ...portableDefaults(data.defaults), extraFiles: [] };
}
export async function saveSettings(projectId: string, settings: Settings): Promise<void> {
  await chrome.storage.local.set({ ['project:' + projectId]: validateSettings(settings) });
}
function portableDefaults(value: unknown): Partial<Settings> {
  const { completion, preview, previewEngine, texBackend, texCompiler, extraFilesMode, autoFileName } = validateSettings(value);
  return { completion, preview, previewEngine, texBackend, texCompiler,
    extraFilesMode: extraFilesMode === 'manual' ? 'auto' : extraFilesMode,
    ...(extraFilesMode === 'auto' ? { autoFileName } : {}) };
}

export async function saveDefaults(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ defaults: portableDefaults(settings) });
}
