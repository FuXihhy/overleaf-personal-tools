// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, emptyIndex } from '../src/core/types';
import { CodexCatalogue } from '../src/codex/catalogue';
import { ANTIGRAVITY_PROVIDER_ID, type CodexEvent } from '../src/codex/types';
import { mountNativeSettings, type PanelActions, type PanelModel } from '../src/settings/native-panel';

const nativeDialog = () => {
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.innerHTML = `<div class="ide-settings-modal-body">
    <nav class="ide-settings-tab-nav" role="tablist">
      <button id="editor-tab" role="tab" aria-selected="true" tabindex="0">Editor</button>
      <button id="project-tab" role="tab" aria-selected="false" tabindex="-1">Project</button>
      <a href="#help">Help</a>
    </nav>
    <div class="ide-settings-tab-content">
      <div id="editor-panel" role="tabpanel">Native editor settings</div>
      <div id="project-panel" role="tabpanel" hidden>Native project settings</div>
    </div>
  </div>`;
  for (const target of ['editor', 'project']) dialog.querySelector<HTMLButtonElement>('#' + target + '-tab')!.onclick = () => {
    for (const name of ['editor', 'project']) {
      const button = dialog.querySelector<HTMLButtonElement>('#' + name + '-tab')!;
      button.setAttribute('aria-selected', String(name === target));
      button.tabIndex = name === target ? 0 : -1;
      dialog.querySelector<HTMLElement>('#' + name + '-panel')!.hidden = name !== target;
    }
  };
  document.body.append(dialog);
  return dialog;
};
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const openPreview = () => {
  const parent=document.getElementById('opt-settings-tab')!;
  if(parent.getAttribute('aria-expanded')!=='true')parent.click();
  document.getElementById('opt-settings-preview-tab')!.click();
};
const openCodex = () => {
  const parent=document.getElementById('opt-settings-tab')!;
  if(parent.getAttribute('aria-expanded')!=='true')parent.click();
  document.getElementById('opt-settings-codex-tab')!.click();
};
// jsdom never emits browser-trusted events. Exercise the callback with a
// trusted selection in addition to tests dispatching normal synthetic events.
const chooseAccess = (mode:string) => {
  const select=document.getElementById('opt-codex-access-mode') as HTMLSelectElement;
  select.value=mode;
  select.onchange!.call(select,{isTrusted:true} as Event);
};

describe('native settings integration', () => {
  let panel: ReturnType<typeof mountNativeSettings>;
  let model: PanelModel;
  let actions: PanelActions;
  beforeEach(() => {
    document.body.replaceChildren();
    document.documentElement.lang='zh';
    vi.stubGlobal('chrome', { runtime: { id: 'test', getURL: (path: string) => 'chrome-extension://test/'+path } });
    model = { settings: { ...DEFAULT_SETTINGS, extraFiles: [] }, files: [
      { id: '1', path: 'main.tex', kind: 'doc' },
      { id: '2', path: 'config/notation.sty', kind: 'doc' },
    ], index: emptyIndex(), status: 'Ready', busy: false, editorReady: true };
    actions = { save: vi.fn(async next => { model.settings=structuredClone(next); }), defaults: vi.fn(async () => {}), refresh: vi.fn(async () => {}) };
    panel = mountNativeSettings(() => model, actions);
  });
  afterEach(() => { panel.destroy(); document.body.replaceChildren(); vi.unstubAllGlobals(); });

  it('creates no persistent buttons or sidebars outside the existing dialog', () => {
    expect(document.querySelector('button')).toBeNull();
    expect(document.querySelector('#opt-settings-panel')).toBeNull();
  });

  it('shows the three retention modes, defaults to on-demand, and persists explicit local retention',async()=>{
    document.documentElement.lang='en';model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'project'};
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-context') as HTMLSelectElement;
    expect(select.options).toHaveLength(3);expect(select.value).toBe('project');
    expect(select.options[0].text).toContain('Normal context');expect(select.options[1].text).toContain('default');expect(select.options[2].text).toContain('Keep');
    select.value='persistent';select.dispatchEvent(new Event('change'));await flush();
    expect(actions.saveCodex).toHaveBeenLastCalledWith(expect.objectContaining({contextMode:'project',cacheMode:'persistent'}));
    select.value='selection';select.dispatchEvent(new Event('change'));await flush();
    expect(actions.saveCodex).toHaveBeenLastCalledWith(expect.objectContaining({contextMode:'selection',cacheMode:'normal'}));
  });

  it('shows exact local-copy information and a separate confirmation before cleanup, preserving failures for review',async()=>{
    document.documentElement.lang='en';model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'project',cacheMode:'persistent'};
    actions.inspectProjectCache=vi.fn(async()=>'2 retained versions; 400 bytes; C:\\Synthetic\\mirror');
    actions.clearProjectCache=vi.fn(async()=>'0 versions');actions.openProjectCache=vi.fn(async()=>'Folder opened');
    nativeDialog();await flush();openCodex();
    const button=(name:string)=>document.querySelector<HTMLButtonElement>(`[data-opt-action="codex-cache-${name}"]`)!;
    expect(button('confirm').hidden).toBe(true);button('clear').click();await flush();
    expect(actions.inspectProjectCache).toHaveBeenCalledOnce();expect(actions.clearProjectCache).not.toHaveBeenCalled();
    expect(document.getElementById('opt-settings-panel')!.textContent).toContain('2 retained versions; 400 bytes');expect(document.getElementById('opt-settings-panel')!.textContent).toContain('Chat history');
    expect(button('confirm').hidden).toBe(false);
    vi.mocked(actions.clearProjectCache).mockRejectedValueOnce(new Error('Cache changed; inspect again'));
    button('confirm').click();await flush();expect(document.getElementById('opt-codex-status')!.textContent).toContain('Cache changed');
    button('inspect').click();await flush();expect(button('confirm').hidden).toBe(true);
    button('clear').click();await flush();button('confirm').click();await flush();
    expect(button('confirm').hidden).toBe(true);expect(document.getElementById('opt-settings-panel')!.textContent).toContain('0 versions');
  });

  it('remounts Extension after the entire body and head are replaced', async () => {
    nativeDialog();await flush();expect(document.getElementById('opt-settings-tab')).not.toBeNull();
    const oldHead=document.head,oldBody=document.body;
    const head=document.createElement('head'),body=document.createElement('body');
    oldHead.replaceWith(head);oldBody.replaceWith(body);nativeDialog();await flush();
    expect(document.getElementById('opt-settings-tab')).not.toBeNull();
    expect(document.head.querySelector('style')?.textContent).toContain('opt-settings-panel');
    openCodex();expect(document.getElementById('opt-codex-position')).not.toBeNull();
  });

  it('saves panel side immediately and restores the selected value on failure', async () => {
    actions.setCodexPosition=vi.fn(async position=>{model.codexPanelPosition=position;});
    nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-position') as HTMLSelectElement;
    select.value='right';select.dispatchEvent(new Event('change'));await flush();
    expect(actions.setCodexPosition).toHaveBeenCalledWith('right');expect(model.codexPanelPosition).toBe('right');
    actions.setCodexPosition=vi.fn(async()=>{throw new Error('Storage unavailable');});
    select.value='left';select.dispatchEvent(new Event('change'));await flush();
    expect(select.value).toBe('right');expect(select.disabled).toBe(false);
  });

  it('saves the busy-message preference independently and follows the native select style', async () => {
    actions.setCodexBusyMessageBehavior=vi.fn(async behavior=>{model.codexBusyMessageBehavior=behavior;});
    nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-busy-message-behavior') as HTMLSelectElement;
    expect(select.value).toBe('queue');expect(select.className).toBe('ide-dropdown-setting form-select form-select-sm');
    expect(select.labels?.[0].textContent).toBe('处理期间的新消息');
    expect([...select.options].map(option=>[option.value,option.textContent])).toEqual([['queue','排队'],['steer','立即引导']]);
    expect(document.getElementById(select.getAttribute('aria-describedby')!)?.textContent).toContain('不支持引导时会加入队列');
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Keep this draft';instructions.dispatchEvent(new Event('input'));
    select.value='steer';select.dispatchEvent(new Event('change'));await flush();panel.update();
    expect(actions.setCodexBusyMessageBehavior).toHaveBeenCalledExactlyOnceWith('steer');expect(select.value).toBe('steer');
    expect(document.getElementById('opt-codex-instructions')).toBe(instructions);expect(instructions.value).toBe('Keep this draft');
    expect(model.codex).toBeUndefined();
    model.codexBusyMessageBehavior='queue';panel.update();expect(select.value).toBe('queue');
    document.documentElement.lang='en';await flush();
    const translated=document.getElementById('opt-codex-busy-message-behavior') as HTMLSelectElement;
    expect(translated.labels?.[0].textContent).toBe('Messages while working');
    expect([...translated.options].map(option=>option.textContent)).toEqual(['Queue','Steer']);
    expect((document.getElementById('opt-codex-instructions') as HTMLTextAreaElement).value).toBe('Keep this draft');
  });

  it('preserves an in-flight busy-message choice and restores the saved value on failure', async () => {
    let reject!: (reason: Error)=>void;
    actions.setCodexBusyMessageBehavior=vi.fn(()=>new Promise<void>((_resolve,fail)=>{reject=fail;}));
    nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-busy-message-behavior') as HTMLSelectElement;
    select.value='steer';select.dispatchEvent(new Event('change'));panel.update();
    expect(select.disabled).toBe(true);expect(select.value).toBe('steer');
    reject(new Error('Storage unavailable'));await flush();
    expect(select.disabled).toBe(false);expect(select.value).toBe('queue');expect(model.codexBusyMessageBehavior).toBeUndefined();
    expect(document.getElementById('opt-settings-panel')!.textContent).toContain('Storage unavailable');
  });

  it.each([undefined, ANTIGRAVITY_PROVIDER_ID, '11111111-2222-3333-4444-555555555555'])('offers opt-in conversation naming with each provider (%s)', async providerId => {
    if (providerId && providerId!==ANTIGRAVITY_PROVIDER_ID) model.codexProviders = [{ id: providerId, name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'test', hasKey: true }];
    model.codex = { enabled: true, providerId, model: '', effort: '', instructions: '', contextMode: 'project' };
    actions.setCodexAskForTitle = vi.fn(async enabled => { model.codexAskForTitle = enabled; });
    actions.saveCodex = vi.fn(async () => {});
    nativeDialog(); await flush(); openCodex();
    const control = () => document.querySelector<HTMLInputElement>('#opt-codex-ask-for-title')!;
    const toggle = control();
    expect(toggle.closest('[hidden]')).toBeNull();
    expect(toggle.checked).toBe(false);
    expect(toggle.parentElement!.className).toBe('form-switch');
    expect(toggle.labels![0].textContent).toBe('新建时提示命名');
    expect(document.getElementById(toggle.getAttribute('aria-describedby')!)!.textContent).toContain('按 Esc 可跳过');
    toggle.click(); await flush(); panel.update();
    expect(actions.setCodexAskForTitle).toHaveBeenCalledExactlyOnceWith(true);
    expect(actions.saveCodex).not.toHaveBeenCalled();
    document.documentElement.lang = 'en'; await flush();
    expect(control().labels![0].textContent).toBe('Ask for a conversation name');
    expect(control().checked).toBe(true);
    model.codexAskForTitle = false; panel.update(); expect(control().checked).toBe(false);
  });

  it('keeps a pending naming choice and rolls back when saving fails', async () => {
    let reject!: (reason: Error) => void;
    actions.setCodexAskForTitle = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
    nativeDialog(); await flush(); openCodex();
    const toggle = document.querySelector<HTMLInputElement>('#opt-codex-ask-for-title')!;
    toggle.click(); panel.update();
    expect(toggle.disabled).toBe(true); expect(toggle.checked).toBe(true);
    reject(new Error('Storage unavailable')); await flush();
    expect(toggle.disabled).toBe(false); expect(toggle.checked).toBe(false);
    expect(document.getElementById('opt-codex-status')!.textContent).toContain('Storage unavailable');
  });

  it('keeps formula click-copy opt-in and saves it without resetting model or instruction drafts', async () => {
    actions.setCodexClickToCopy=vi.fn(async enabled=>{model.codexClickToCopy=enabled;});
    nativeDialog();await flush();openCodex();
    const toggle=document.getElementById('opt-codex-click-to-copy') as HTMLInputElement;
    expect(toggle.checked).toBe(false);expect(toggle.className).toBe('form-check-input');expect(toggle.parentElement!.className).toBe('form-switch');
    expect(toggle.getAttribute('aria-label')).toBe('单击公式复制 LaTeX');
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Unsaved instructions';instructions.dispatchEvent(new Event('input'));
    toggle.checked=true;toggle.dispatchEvent(new Event('change'));await flush();panel.update();
    expect(actions.setCodexClickToCopy).toHaveBeenCalledExactlyOnceWith(true);expect(toggle.checked).toBe(true);
    expect(document.getElementById('opt-codex-instructions')).toBe(instructions);expect(instructions.value).toBe('Unsaved instructions');
    expect(model.codex).toBeUndefined();
    model.codexClickToCopy=false;panel.update();expect(toggle.checked).toBe(false);
  });

  it('does not reset a pending formula preference and restores its saved value after failure', async () => {
    let reject!: (reason: Error)=>void;
    model.codexClickToCopy=true;actions.setCodexClickToCopy=vi.fn(()=>new Promise<void>((_resolve, fail)=>{reject=fail;}));
    nativeDialog();await flush();openCodex();
    const toggle=document.getElementById('opt-codex-click-to-copy') as HTMLInputElement;
    toggle.checked=false;toggle.dispatchEvent(new Event('change'));panel.update();
    expect(toggle.disabled).toBe(true);expect(toggle.checked).toBe(false);
    reject(new Error('Storage unavailable'));await flush();expect(toggle.checked).toBe(true);expect(toggle.disabled).toBe(false);
    expect(document.getElementById('opt-settings-panel')!.textContent).toContain('Storage unavailable');
  });

  it('offers a separately opt-in formula copied notice without replacing unsaved instructions', async () => {
    actions.setCodexCopyToast=vi.fn(async enabled=>{model.codexCopyToast=enabled;});
    model.codexClickToCopy=true;nativeDialog();await flush();openCodex();
    const toggle=document.getElementById('opt-codex-copy-toast') as HTMLInputElement;
    expect(toggle.checked).toBe(false);expect(toggle.getAttribute('aria-label')).toBe('显示公式复制提示');
    expect(toggle.className).toBe('form-check-input');expect(toggle.parentElement!.className).toBe('form-switch');
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Keep this draft';instructions.dispatchEvent(new Event('input'));
    toggle.checked=true;toggle.dispatchEvent(new Event('change'));await flush();panel.update();
    expect(actions.setCodexCopyToast).toHaveBeenCalledExactlyOnceWith(true);expect(toggle.checked).toBe(true);
    expect(instructions.value).toBe('Keep this draft');expect(model.codexClickToCopy).toBe(true);
    actions.setCodexCopyToast=vi.fn(async()=>{throw new Error('Storage unavailable');});
    toggle.checked=false;toggle.dispatchEvent(new Event('change'));await flush();expect(toggle.checked).toBe(true);
  });

  it('can initialize against an already invalid runtime without leaving observers or UI', async () => {
    panel.destroy();
    vi.stubGlobal('chrome',{get runtime(){throw new Error('Extension context invalidated.');}});
    nativeDialog();
    expect(()=>{panel=mountNativeSettings(()=>model,actions);}).not.toThrow();
    await flush();
    expect(document.getElementById('opt-settings-tab')).toBeNull();
    document.body.append(document.createElement('div'));await flush();
    panel.update();panel.refreshForm();panel.destroy();
    expect(document.getElementById('opt-settings-panel')).toBeNull();
  });

  it('retires before opening settings when a reload removes the runtime identity', async () => {
    const getURL=vi.fn(()=>{throw new Error('Extension context invalidated.');});
    vi.stubGlobal('chrome',{runtime:{id:undefined,getURL}});
    const dialog=nativeDialog();await flush();
    expect(document.getElementById('opt-settings-tab')).toBeNull();
    expect(getURL).not.toHaveBeenCalled();
    for(let i=0;i<3;i++){dialog.append(document.createElement('p'));await flush();}
    panel.update();panel.refreshForm();
    expect(document.getElementById('opt-settings-tab')).toBeNull();
    expect(getURL).not.toHaveBeenCalled();
    expect(document.getElementById('editor-tab')?.getAttribute('aria-selected')).toBe('true');
  });

  it('contains getURL failure from a queued mount and never retries it on later DOM mutations', async () => {
    const getURL=vi.fn(()=>{throw new Error('Extension context invalidated.');});
    vi.stubGlobal('chrome',{runtime:{id:'test',getURL}});
    let dialog=nativeDialog();await flush();
    expect(getURL).toHaveBeenCalledTimes(1);
    expect(document.getElementById('opt-settings-tab')).toBeNull();
    dialog.remove();await flush();dialog=nativeDialog();await flush();
    document.documentElement.lang='en';await flush();
    panel.update();panel.refreshForm();
    expect(getURL).toHaveBeenCalledTimes(1);
    expect(dialog.querySelector('#opt-settings-panel')).toBeNull();
  });

  it('restores the native settings after context loss while Extension is selected', async () => {
    const dialog=nativeDialog();await flush();openPreview();
    expect(dialog.querySelector('.opt-settings-active')).not.toBeNull();
    vi.stubGlobal('chrome',{runtime:{id:undefined}});
    dialog.append(document.createElement('p'));await flush();
    expect(document.getElementById('opt-settings-tab')).toBeNull();
    expect(document.getElementById('opt-settings-panel')).toBeNull();
    expect(dialog.querySelector('.opt-settings-active')).toBeNull();
    expect(document.getElementById('editor-tab')?.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('editor-tab')?.getAttribute('tabindex')).toBe('0');
    expect((document.getElementById('editor-panel') as HTMLElement).hidden).toBe(false);
    panel.destroy();panel.destroy();
  });

  it('ignores completion and stale change events from an autosave after context loss', async () => {
    let reject!: (error:Error)=>void;
    actions.save=vi.fn(()=>new Promise<void>((_resolve,no)=>{reject=no;}));
    const dialog=nativeDialog();await flush();openPreview();
    const completion=document.getElementById('opt-completion') as HTMLInputElement;
    completion.checked=false;completion.dispatchEvent(new Event('change'));await flush();
    expect(actions.save).toHaveBeenCalledTimes(1);
    vi.stubGlobal('chrome',{runtime:{id:undefined}});
    reject(new Error('Extension context invalidated.'));await flush();
    expect(document.getElementById('opt-settings-panel')).toBeNull();
    expect(dialog.querySelector('.opt-settings-active')).toBeNull();
    completion.checked=true;completion.dispatchEvent(new Event('change'));await flush();
    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(document.getElementById('opt-settings-panel')).toBeNull();
  });
  it('mounts exactly one extra tab inside the native tablist after opening', async () => {
    const dialog = nativeDialog(); await flush();
    expect(document.querySelectorAll('#opt-settings-tab')).toHaveLength(1);
    expect(dialog.querySelector('.ide-settings-tab-nav #opt-settings-tab')).not.toBeNull();
    expect(document.getElementById('opt-settings-tab')?.textContent).toBe('Extension');
    expect(document.querySelector('#opt-settings-tab .material-symbols')).toBeNull();
    expect(document.querySelector<HTMLImageElement>('#opt-settings-tab img')?.src).toBe('chrome-extension://test/assets/zero-two-avatar.png');
    const avatar=document.querySelector<HTMLElement>('#opt-settings-tab .opt-tab-avatar')!;
    expect(getComputedStyle(avatar).width).toBe('20px');
    expect(getComputedStyle(avatar).overflow).toBe('hidden');
    expect(getComputedStyle(avatar.querySelector('img')!).width).toBe('36px');
    dialog.append(document.createElement('p')); await flush();
    expect(document.querySelectorAll('#opt-settings-tab')).toHaveLength(1);
  });
  it('returns control to a native tab without resetting its selected state', async () => {
    const dialog = nativeDialog(); await flush();
    openPreview();
    expect(dialog.querySelector('.opt-settings-active')).not.toBeNull();
    expect(document.getElementById('editor-tab')?.getAttribute('aria-selected')).toBe('false');
    (document.getElementById('project-tab') as HTMLButtonElement).click();
    expect(dialog.querySelector('.opt-settings-active')).toBeNull();
    expect(document.getElementById('project-tab')?.getAttribute('aria-selected')).toBe('true');
    expect((document.getElementById('project-panel') as HTMLElement).hidden).toBe(false);
    expect((document.getElementById('opt-settings-panel') as HTMLElement).hidden).toBe(true);
  });
  it('supports close/reopen without leaving duplicate UI or modified native tabs', async () => {
    let dialog = nativeDialog(); await flush();
    openPreview();
    dialog.remove(); await flush();
    dialog = nativeDialog(); await flush();
    expect(document.querySelectorAll('#opt-settings-tab')).toHaveLength(1);
    expect(document.getElementById('editor-tab')?.getAttribute('aria-selected')).toBe('true');
    expect((document.getElementById('opt-settings-panel') as HTMLElement).hidden).toBe(true);
    openPreview();
    expect(document.querySelectorAll('#opt-extra-mode')).toHaveLength(1);
  });

  it('opens preview settings without writing and keeps reload available beside collapsed support details', async () => {
    document.documentElement.lang='en';nativeDialog();await flush();openPreview();await flush();
    expect(actions.save).not.toHaveBeenCalled();
    expect(document.querySelector('[data-opt-action="save"]')).toBeNull();
    const defaults=document.querySelector<HTMLButtonElement>('[data-opt-action="defaults"]')!;
    expect(defaults.textContent).toBe('Set as defaults');
    expect(document.getElementById(defaults.getAttribute('aria-describedby')!)?.textContent).toContain('projects without their own settings');
    const details=document.getElementById('opt-support-details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    const reload=details.parentElement!.querySelector<HTMLButtonElement>('[data-opt-action="refresh"]')!;
    expect(details.contains(reload)).toBe(false);
    expect(reload.textContent).toBe('Reload commands and packages');
    const hint=document.getElementById(reload.getAttribute('aria-describedby')!)!;
    expect(details.contains(hint)).toBe(false);
    expect(hint.textContent).toContain('Reload for missing commands');
    expect(hint.textContent).toContain('Reconnect if preview');
    panel.update();panel.update();
    expect(details.parentElement!.querySelector('[data-opt-action="refresh"]')).toBe(reload);
    reload.click();await flush();expect(actions.refresh).toHaveBeenCalledOnce();expect(details.open).toBe(false);
    expect(document.querySelectorAll('[data-opt-action="refresh"]')).toHaveLength(1);
  });

  it.each([
    ['en','Reconnect editor','Reconnecting editor…','Editor reconnected. Click a formula to preview it.'],
    ['zh','重新连接编辑器','正在重新连接编辑器…','编辑器已重新连接，点击公式即可预览。'],
  ])('reconnects independently of indexing, preserves focus and waits for acknowledgement in %s', async (language,label,pending,success) => {
    let finish!:()=>void;
    actions.reconnectEditor=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve;}));
    model.busy=true;document.documentElement.lang=language;
    nativeDialog();await flush();openPreview();
    const details=document.getElementById('opt-support-details') as HTMLDetailsElement;
    const button=document.querySelector<HTMLButtonElement>('[data-opt-action="reconnect-editor"]')!;
    const note=document.getElementById('opt-editor-connection-status')!;
    expect(button.textContent).toBe(label);expect(button.classList.contains('btn-primary')).toBe(true);
    expect(details.contains(button)).toBe(false);expect(details.open).toBe(false);expect(button.disabled).toBe(false);
    expect(note.getAttribute('role')).toBe('status');expect(note.getAttribute('aria-live')).toBe('polite');expect(note.textContent).toBe('');
    button.focus();button.click();button.click();await flush();
    expect(actions.reconnectEditor).toHaveBeenCalledOnce();expect(actions.refresh).not.toHaveBeenCalled();expect(actions.save).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');expect(button.getAttribute('aria-busy')).toBe('true');
    expect(note.textContent).toBe(pending);expect(note.textContent).not.toBe(success);
    model.status='An unrelated index update';panel.update();expect(note.textContent).toBe(pending);
    finish();await flush();
    expect(note.textContent).toBe(success);expect(button.getAttribute('aria-disabled')).toBe('false');expect(button.getAttribute('aria-busy')).toBe('false');
    expect(document.activeElement).toBe(button);expect(details.open).toBe(false);
    panel.update();expect(note.textContent).toBe(success);
  });

  it.each([
    ['en','editor-reconnect-timeout','Could not reconnect. Refresh this page and try again.'],
    ['zh','editor-reconnect-timeout','未能重新连接，请刷新页面后重试。'],
    ['en','editor-unavailable','Open a project file, then try again.'],
    ['zh','editor-unavailable','请先打开一个项目文件，再重试。'],
  ])('shows a localized reconnect failure in %s for %s and allows retry', async (language,reason,message) => {
    actions.reconnectEditor=vi.fn().mockRejectedValueOnce(new Error(reason)).mockResolvedValue(undefined);
    document.documentElement.lang=language;nativeDialog();await flush();openPreview();
    const button=document.querySelector<HTMLButtonElement>('[data-opt-action="reconnect-editor"]')!;
    const note=document.getElementById('opt-editor-connection-status')!;
    button.click();await flush();
    expect(note.textContent).toBe(message);expect(note.textContent).not.toContain(reason);
    expect(button.getAttribute('aria-disabled')).toBe('false');expect(button.getAttribute('aria-busy')).toBe('false');
    model.status='Compilation finished';panel.update();expect(note.textContent).toBe(message);
    button.click();await flush();expect(actions.reconnectEditor).toHaveBeenCalledTimes(2);
    expect(note.textContent).toBe(language==='en'?'Editor reconnected. Click a formula to preview it.':'编辑器已重新连接，点击公式即可预览。');
    document.documentElement.lang=language==='en'?'zh':'en';await flush();
    expect(document.getElementById('opt-editor-connection-status')!.textContent).toBe(language==='en'?'编辑器已重新连接，点击公式即可预览。':'Editor reconnected. Click a formula to preview it.');
  });

  it('serializes preview changes with immutable snapshots and retains the latest choices', async () => {
    let finish!:()=>void;
    actions.save=vi.fn(async next=>{
      if(vi.mocked(actions.save).mock.calls.length===1)await new Promise<void>(resolve=>{finish=resolve;});
      model.settings=structuredClone(next);
    });
    nativeDialog();await flush();openPreview();
    const completion=document.getElementById('opt-completion') as HTMLInputElement;
    completion.checked=false;completion.dispatchEvent(new Event('change'));await flush();
    const preview=document.getElementById('opt-preview') as HTMLInputElement;
    preview.checked=false;preview.dispatchEvent(new Event('change'));
    completion.checked=true;completion.dispatchEvent(new Event('change'));await flush();
    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(vi.mocked(actions.save).mock.calls[0][0]).toMatchObject({completion:false,preview:true});
    finish();await flush();
    expect(actions.save).toHaveBeenCalledTimes(2);
    expect(model.settings).toMatchObject({completion:true,preview:false});
    expect(document.getElementById('opt-completion')).toBe(completion);
    expect(document.getElementById('opt-preview')).toBe(preview);
  });

  it('keeps the last valid file name and explains how to choose a path without silently reverting on save', async () => {
    model.settings.autoFileName='defs.sty';
    nativeDialog();await flush();openPreview();
    const filename=()=>document.getElementById('opt-auto-name') as HTMLInputElement;
    const hint=()=>document.getElementById(filename().getAttribute('aria-describedby')!)!;
    for (const bad of ['', 'config/notation.sty']) {
      filename().focus();filename().value='config';filename().dispatchEvent(new Event('input'));
      filename().value=bad;filename().dispatchEvent(new Event('input'));filename().blur();await flush();
      expect(filename().getAttribute('aria-invalid')).toBe('true');
      expect(hint().textContent).toContain('手动指定');
      expect(actions.save).not.toHaveBeenCalled();
    }
    document.documentElement.lang='en';await flush();
    expect(filename().value).toBe('config/notation.sty');
    expect(hint().textContent).toContain('Not saved');
    document.querySelector<HTMLButtonElement>('[data-opt-action="defaults"]')!.click();await flush();
    expect(actions.defaults).not.toHaveBeenCalled();
    expect(model.settings.autoFileName).toBe('defs.sty');
    filename().focus();filename().value='notation.sty';filename().dispatchEvent(new Event('input'));filename().blur();await flush();
    expect(filename().getAttribute('aria-invalid')).toBe('false');
    expect(hint().textContent).not.toContain('Not saved');
    expect(model.settings.autoFileName).toBe('notation.sty');
  });

  it('never saves a paused folder prefix and retains the previous name after reopening', async () => {
    model.files.push({id:'3',path:'defs/extra.tex',kind:'doc'});
    const dialog=nativeDialog();await flush();openPreview();
    const filename=()=>document.getElementById('opt-auto-name') as HTMLInputElement;
    filename().focus();vi.useFakeTimers();
    try {
      filename().value='defs';filename().dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(420);
      expect(actions.save).not.toHaveBeenCalled();
      filename().value='defs/extra.tex';filename().dispatchEvent(new Event('input'));filename().blur();
      await vi.advanceTimersByTimeAsync(420);
      expect(filename().getAttribute('aria-invalid')).toBe('true');
      expect(actions.save).not.toHaveBeenCalled();
    } finally {vi.useRealTimers();}
    dialog.remove();await flush();nativeDialog();await flush();openPreview();
    expect(filename().value).toBe('macros.sty');
  });

  it('restores the pre-edit name even after a dot-containing prefix has been written', async () => {
    nativeDialog();await flush();openPreview();
    const input=document.getElementById('opt-auto-name') as HTMLInputElement;
    input.focus();vi.useFakeTimers();
    try {
      input.value='something.tex';input.dispatchEvent(new Event('input'));await vi.advanceTimersByTimeAsync(420);
      expect(model.settings.autoFileName).toBe('something.tex');
      input.value='something.tex/defs.tex';input.dispatchEvent(new Event('input'));input.blur();
      await vi.advanceTimersByTimeAsync(0);
      expect(model.settings.autoFileName).toBe('macros.sty');
      expect(input.validationMessage).toContain('未保存');
    } finally {vi.useRealTimers();}
  });

  it('reports missing or ambiguous filenames and clears the hint after rediscovery', async () => {
    document.documentElement.lang='en';nativeDialog();await flush();openPreview();
    const hint=document.getElementById('opt-auto-name-hint')!;
    expect(hint.textContent).toContain('No matching file');
    model.files=[...model.files,{id:'3',path:'defs/macros.sty',kind:'doc'}];panel.update();
    expect(hint.textContent).toContain('Enter a file name');
    model.files=[...model.files,{id:'4',path:'macros.sty',kind:'doc'}];panel.update();
    expect(hint.textContent).toContain('Several files');
    expect(actions.save).not.toHaveBeenCalled();
  });

  it('debounces the filename while preserving focus and flushes it on blur', async () => {
    nativeDialog();await flush();openPreview();
    const filename=document.getElementById('opt-auto-name') as HTMLInputElement;
    filename.focus();
    vi.useFakeTimers();
    try {
      filename.value='defs';filename.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(200);
      filename.value='defs.sty';filename.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(349);
      expect(actions.save).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(actions.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({autoFileName:'defs.sty'}));
      expect(document.activeElement).toBe(filename);
      filename.value='macros.tex';filename.dispatchEvent(new Event('input'));filename.blur();
      await vi.advanceTimersByTimeAsync(0);
      expect(actions.save).toHaveBeenLastCalledWith(expect.objectContaining({autoFileName:'macros.tex'}));
    } finally {vi.useRealTimers();}
  });

  it.each(['native tab','Codex tab','close dialog'] as const)('flushes a pending filename before leaving via %s', async destination=>{
    const dialog=nativeDialog();await flush();openPreview();
    const filename=document.getElementById('opt-auto-name') as HTMLInputElement;
    filename.value='definitions.sty';filename.dispatchEvent(new Event('input'));
    expect(actions.save).not.toHaveBeenCalled();
    if(destination==='native tab')document.getElementById('editor-tab')!.click();
    else if(destination==='Codex tab')openCodex();
    else dialog.remove();
    await flush();
    expect(actions.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({autoFileName:'definitions.sty'}));
  });

  it('preserves the latest filename when the dialog reopens before its save completes', async () => {
    let finish!:()=>void;
    actions.save=vi.fn(async next=>{await new Promise<void>(resolve=>{finish=resolve;});model.settings=structuredClone(next);});
    const dialog=nativeDialog();await flush();openPreview();
    const filename=document.getElementById('opt-auto-name') as HTMLInputElement;
    filename.value='pending.sty';filename.dispatchEvent(new Event('input'));
    dialog.remove();await flush();expect(actions.save).toHaveBeenCalledTimes(1);
    nativeDialog();await flush();openPreview();
    expect((document.getElementById('opt-auto-name') as HTMLInputElement).value).toBe('pending.sty');
    finish();await flush();
    expect(model.settings.autoFileName).toBe('pending.sty');
  });

  it.each(['defaults','refresh'] as const)('flushes a pending filename before %s', async action=>{
    const order:string[]=[];
    actions.save=vi.fn(async next=>{model.settings=structuredClone(next);order.push('save');});
    actions[action]=vi.fn(async()=>{order.push(action);expect(model.settings.autoFileName).toBe('shared.sty');});
    nativeDialog();await flush();openPreview();
    const filename=document.getElementById('opt-auto-name') as HTMLInputElement;
    filename.value='shared.sty';filename.dispatchEvent(new Event('input'));
    document.querySelector<HTMLButtonElement>(`[data-opt-action="${action}"]`)!.click();await flush();
    expect(order).toEqual(['save',action]);
    if(action==='defaults')expect(actions.defaults).toHaveBeenCalledWith(expect.objectContaining({autoFileName:'shared.sty'}));
  });

  it('keeps failed changes visible, blocks defaults and retries the latest draft on the next edit', async () => {
    document.documentElement.lang='en';actions.save=vi.fn(async()=>{throw new Error('Storage unavailable');});
    const dialog=nativeDialog();await flush();openPreview();
    const completion=document.getElementById('opt-completion') as HTMLInputElement;
    completion.checked=false;completion.dispatchEvent(new Event('change'));await flush();panel.update();
    expect(completion.checked).toBe(false);expect(model.settings.completion).toBe(true);
    expect(document.getElementById('opt-settings-panel')?.textContent).toContain('Could not save changes: Storage unavailable');
    dialog.remove();await flush();nativeDialog();await flush();openPreview();await flush();
    expect((document.getElementById('opt-completion') as HTMLInputElement).checked).toBe(false);
    expect(document.getElementById('opt-settings-panel')?.textContent).toContain('Could not save changes: Storage unavailable');
    document.querySelector<HTMLButtonElement>('[data-opt-action="defaults"]')!.click();await flush();
    expect(actions.defaults).not.toHaveBeenCalled();
    actions.save=vi.fn(async next=>{model.settings=structuredClone(next);});
    const preview=document.getElementById('opt-preview') as HTMLInputElement;
    preview.checked=false;preview.dispatchEvent(new Event('change'));await flush();
    expect(model.settings).toMatchObject({completion:false,preview:false});
    expect(document.getElementById('opt-settings-panel')?.textContent).not.toContain('Storage unavailable');
  });

  it('shows retry only after a failed autosave and hides it after recovery', async () => {
    actions.save=vi.fn(async()=>{throw new Error('Storage unavailable');});
    nativeDialog();await flush();openPreview();
    const retry=()=>document.querySelector<HTMLButtonElement>('[data-opt-action="retry-save"]')!;
    expect(retry().hidden).toBe(true);
    const preview=document.getElementById('opt-preview') as HTMLInputElement;
    preview.checked=false;preview.dispatchEvent(new Event('change'));await flush();
    expect(retry().hidden).toBe(false);
    actions.save=vi.fn(async next=>{model.settings=structuredClone(next);});
    retry().click();await flush();
    expect(actions.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({preview:false}));
    expect(retry().hidden).toBe(true);expect(model.settings.preview).toBe(false);
  });

  it('saves configurable discovery mode and a user-selected project file', async () => {
    nativeDialog(); await flush();
    openPreview();
    const mode = document.getElementById('opt-extra-mode') as HTMLSelectElement;
    expect(mode.value).toBe('auto');
    expect((document.getElementById('opt-auto-name') as HTMLInputElement).value).toBe('macros.sty');
    mode.value = 'manual'; mode.dispatchEvent(new Event('change'));
    const picker = document.getElementById('opt-file-picker-menu') as HTMLDetailsElement;
    expect(picker.open).toBe(false);
    picker.open = true;
    const search = document.getElementById('opt-file-search') as HTMLInputElement;
    search.value = 'notation'; search.dispatchEvent(new Event('input'));
    expect(document.querySelector('#opt-file-options input[value="main.tex"]')).toBeNull();
    const checkbox = document.querySelector<HTMLInputElement>('input[value="config/notation.sty"]')!;
    checkbox.checked = true; checkbox.dispatchEvent(new Event('change'));
    expect(document.getElementById('opt-selected-files')?.textContent).toContain('config/notation.sty');
    await flush();
    expect(actions.save).toHaveBeenCalledWith(expect.objectContaining({ extraFilesMode: 'manual', extraFiles: ['config/notation.sty'] }));
    document.querySelector<HTMLButtonElement>('[aria-label="移除 config/notation.sty"]')!.click();
    await flush();
    expect(actions.save).toHaveBeenLastCalledWith(expect.objectContaining({ extraFiles: [] }));
  });

  it('uses native switch and select structure without repeating the known main file setting', async () => {
    model.rootPath = 'main.tex';model.rootCandidates=['main.tex','other.tex'];
    nativeDialog(); await flush();
    openPreview();
    expect(document.querySelector('.ide-setting-input > .form-switch > #opt-completion')).not.toBeNull();
    expect(document.querySelector('label.ide-setting-title[for="opt-completion"]')).not.toBeNull();
    expect(document.querySelector('#opt-preview-engine.ide-dropdown-setting.form-select.form-select-sm')).not.toBeNull();
    expect(document.getElementById('opt-root')).toBeNull();
    expect(document.getElementById('opt-root-advanced')).toBeNull();
    expect(document.getElementById('opt-root-status')?.textContent).toBe('主文件：main.tex');
  });

  it('asks for a main file only when native detection is ambiguous and keeps an override cancellable', async () => {
    model.rootCandidates=['main.tex','other.tex'];
    nativeDialog(); await flush();
    openPreview();
    const root=document.getElementById('opt-root') as HTMLSelectElement;
    expect([...root.options].map(option=>option.value)).toEqual(['','main.tex','other.tex']);
    root.value='other.tex';root.dispatchEvent(new Event('change'));
    await flush();
    expect(actions.save).toHaveBeenCalledWith(expect.objectContaining({rootFile:'other.tex'}));
    model.settings.rootFile='other.tex';model.rootPath='other.tex';panel.refreshForm();
    expect(document.getElementById('opt-root')).toBeNull();
    expect((document.getElementById('opt-root-advanced') as HTMLDetailsElement).open).toBe(false);
    document.getElementById('opt-root-reset')!.click();
    await flush();
    expect(actions.save).toHaveBeenLastCalledWith(expect.objectContaining({rootFile:undefined}));
  });
  it('restores native aria state and removes its own nodes on teardown', async () => {
    const dialog = nativeDialog(); await flush();
    openPreview();
    panel.destroy();
    expect(document.getElementById('opt-settings-tab')).toBeNull();
    expect(document.getElementById('opt-settings-panel')).toBeNull();
    expect(document.getElementById('editor-tab')?.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('editor-tab')?.getAttribute('tabindex')).toBe('0');
    expect(dialog.querySelector('.opt-settings-active')).toBeNull();
  });

  it('keeps refresh disabled while busy or pending and retains an action failure message', async () => {
    let reject!: (error: Error) => void;
    actions.refresh=vi.fn(()=>new Promise<void>((_resolve,rejectPromise)=>{reject=rejectPromise;}));
    model.busy=true;
    nativeDialog();await flush();
    openPreview();
    const refresh=document.querySelector<HTMLButtonElement>('[data-opt-action="refresh"]')!;
    expect(refresh.disabled).toBe(true);
    model.busy=false;panel.update();refresh.click();panel.update();refresh.click();await flush();
    expect(refresh.disabled).toBe(true);
    expect(actions.refresh).toHaveBeenCalledTimes(1);
    reject(new Error('读取失败，请重试'));await flush();
    expect(refresh.disabled).toBe(false);
    expect(document.querySelector('#opt-settings-panel > .ide-settings-section > .opt-status')?.textContent).toBe('读取失败，请重试');
  });

  it('uses a two-level engine/backend choice and keeps TeX controls hidden for MathJax', async () => {
    nativeDialog(); await flush();
    openPreview();
    const engine = document.getElementById('opt-preview-engine') as HTMLSelectElement;
    expect([...engine.options].map(option => option.value)).toEqual(['mathjax', 'tex']);
    expect(engine.value).toBe('mathjax');
    expect((document.getElementById('opt-tex-settings') as HTMLElement).hidden).toBe(true);
    expect(getComputedStyle(document.getElementById('opt-tex-settings')!).display).toBe('none');
    expect((document.getElementById('opt-mathjax-note') as HTMLElement).hidden).toBe(false);
    engine.value = 'tex'; engine.dispatchEvent(new Event('change'));
    expect((document.getElementById('opt-tex-settings') as HTMLElement).hidden).toBe(false);
    expect((document.getElementById('opt-mathjax-note') as HTMLElement).hidden).toBe(true);
    expect((document.getElementById('opt-cloud-settings') as HTMLElement).hidden).toBe(false);
    expect((document.getElementById('opt-local-settings') as HTMLElement).hidden).toBe(true);
    expect(getComputedStyle(document.getElementById('opt-local-settings')!).display).toBe('none');
  });

  it('saves the local backend and chosen compiler without invoking either backend on selection', async () => {
    actions.checkLocal = vi.fn(async () => {});
    actions.createCloudProject = vi.fn(async () => {});
    nativeDialog(); await flush();
    openPreview();
    const engine = document.getElementById('opt-preview-engine') as HTMLSelectElement;
    engine.value = 'tex'; engine.dispatchEvent(new Event('change'));
    const backend = document.getElementById('opt-tex-backend') as HTMLSelectElement;
    backend.value = 'local'; backend.dispatchEvent(new Event('change'));
    const compiler = document.getElementById('opt-tex-compiler') as HTMLSelectElement;
    expect([...compiler.options].map(option => option.value)).toEqual(['pdflatex', 'xelatex', 'lualatex']);
    compiler.value = 'xelatex'; compiler.dispatchEvent(new Event('change'));
    expect((document.getElementById('opt-local-settings') as HTMLElement).hidden).toBe(false);
    expect((document.getElementById('opt-cloud-settings') as HTMLElement).hidden).toBe(true);
    expect(getComputedStyle(document.getElementById('opt-cloud-settings')!).display).toBe('none');
    expect(actions.checkLocal).not.toHaveBeenCalled();
    expect(actions.createCloudProject).not.toHaveBeenCalled();
    await flush();
    expect(actions.save).toHaveBeenCalledWith(expect.objectContaining({ previewEngine: 'tex', texBackend: 'local', texCompiler: 'xelatex' }));
  });

  it('checks the local connection on demand and updates its status without losing form edits', async () => {
    actions.checkLocal = vi.fn(async () => { model.localStatus = '已连接：pdfLaTeX、XeLaTeX 可用'; });
    model.settings.previewEngine = 'tex'; model.settings.texBackend = 'local';
    nativeDialog(); await flush();
    openPreview();
    const compiler = document.getElementById('opt-tex-compiler') as HTMLSelectElement;
    compiler.value = 'lualatex'; compiler.dispatchEvent(new Event('change'));
    expect(document.getElementById('opt-local-status')?.textContent).toContain('尚未检查');
    (document.getElementById('opt-check-local') as HTMLButtonElement).click(); await flush();
    expect(actions.checkLocal).toHaveBeenCalledTimes(1);
    expect(document.getElementById('opt-local-status')?.textContent).toBe(model.localStatus);
    expect((document.getElementById('opt-tex-compiler') as HTMLSelectElement).value).toBe('lualatex');
  });

  it('preserves saved preview choices and adopts the new cloud identity for subsequent edits', async () => {
    actions.createCloudProject = vi.fn(async () => {
      model.settings.cloudProjectId = 'abcdef0123456789abcdef01';
      model.settings.cloudProjectName = 'Formula preview clone';
      model.settings.cloudCompiler = 'xelatex';
    });
    nativeDialog(); await flush();
    openPreview();
    const engine = document.getElementById('opt-preview-engine') as HTMLSelectElement;
    engine.value = 'tex'; engine.dispatchEvent(new Event('change'));
    const mode = document.getElementById('opt-extra-mode') as HTMLSelectElement;
    mode.value = 'none'; mode.dispatchEvent(new Event('change'));
    (document.getElementById('opt-create-cloud') as HTMLButtonElement).click(); await flush();
    expect((document.getElementById('opt-preview-engine') as HTMLSelectElement).value).toBe('tex');
    expect((document.getElementById('opt-extra-mode') as HTMLSelectElement).value).toBe('none');
    const link = document.querySelector<HTMLAnchorElement>('#opt-cloud-settings a')!;
    expect(link.href).toBe('https://www.overleaf.com/project/abcdef0123456789abcdef01');
    expect(link.rel).toBe('noopener');
    const completion=document.getElementById('opt-completion') as HTMLInputElement;
    completion.checked=false;completion.dispatchEvent(new Event('change'));await flush();
    expect(actions.save).toHaveBeenCalledWith(expect.objectContaining({ previewEngine: 'tex', texBackend: 'overleaf', extraFilesMode: 'none', cloudProjectId: model.settings.cloudProjectId, cloudCompiler: 'xelatex' }));
  });

  it('explains each engine boundary and the retained cloud scratch files inside the native panel', async () => {
    nativeDialog(); await flush();
    openPreview();
    expect(document.getElementById('opt-mathjax-note')?.textContent).toContain('已适配');
    expect(document.getElementById('opt-mathjax-note')?.parentElement?.classList.contains('ide-setting-description')).toBe(true);
    expect(document.getElementById('opt-tex-settings')?.textContent).toContain('引用与编号');
    expect(document.getElementById('opt-local-settings')?.textContent).toContain('不启动本机网络服务');
    expect(document.getElementById('opt-cloud-settings')?.textContent).toContain('临时 .tex 文件');
    expect(document.getElementById('opt-cloud-settings')?.textContent).toContain('不写入原项目');
    for(const help of document.querySelectorAll<HTMLDetailsElement>('#opt-tex-settings .opt-usage')) {
      expect(help.open).toBe(false);
      expect(help.querySelector('summary')?.textContent).toBe('使用说明');
    }
    expect(document.querySelector('#opt-cloud-settings .opt-usage')?.textContent).toContain('TeX Live');
    expect((document.getElementById('opt-check-local') as HTMLButtonElement).disabled).toBe(true);
    expect((document.getElementById('opt-create-cloud') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a retained clone after metadata failure without discarding the unsaved engine choice', async () => {
    actions.createCloudProject = vi.fn(async () => {
      model.settings.cloudProjectId = 'abcdef0123456789abcdef01';
      model.settings.cloudProjectName = 'Retained preview';
      throw new Error('副本已保留，暂时无法读取目录');
    });
    nativeDialog(); await flush();
    openPreview();
    const engine = document.getElementById('opt-preview-engine') as HTMLSelectElement;
    engine.value = 'tex'; engine.dispatchEvent(new Event('change'));
    (document.getElementById('opt-create-cloud') as HTMLButtonElement).click(); await flush();
    expect((document.getElementById('opt-preview-engine') as HTMLSelectElement).value).toBe('tex');
    expect(document.querySelector<HTMLAnchorElement>('#opt-cloud-settings a')?.href).toContain('abcdef0123456789abcdef01');
    expect(document.getElementById('opt-create-cloud')?.textContent).toBe('检查共享项目连接');
    expect(document.querySelector('#opt-settings-panel > .ide-settings-section > .opt-status')?.textContent).toContain('副本已保留');
  });

  it('renders English controls, accessible labels and support details for an English site', async () => {
    document.documentElement.lang='en';
    model.settings.extraFilesMode='manual';model.settings.extraFiles=['config/notation.sty'];
    model.settings.previewEngine='tex';model.rootPath='main.tex';model.editorReady=false;
    nativeDialog();await flush();openPreview();
    const content=document.getElementById('opt-settings-panel')!;
    expect(content.textContent).not.toMatch(/[\p{Script=Han}]/u);
    expect(content.querySelector('label[for="opt-completion"]')?.textContent).toBe('Project command completion');
    expect(content.querySelector('[data-opt-action="save"]')).toBeNull();
    expect(content.querySelector('[data-opt-action="defaults"]')?.textContent).toBe('Set as defaults');
    expect(content.querySelector('.opt-support > .opt-actions [data-opt-action="refresh"]')?.textContent).toBe('Reload commands and packages');
    expect((document.getElementById('opt-file-search') as HTMLInputElement).placeholder).toBe('Search file names or paths');
    expect(document.querySelector('[aria-label="Remove config/notation.sty"]')).not.toBeNull();
    expect(document.getElementById('opt-root-status')?.textContent).toBe('Main file: main.tex');
    expect(content.textContent).toContain('0 completions · 0 packages · 0 files');
    expect(content.textContent).toContain('Waiting for the editor connection…');
    expect(document.getElementById('opt-settings-tab')?.textContent).toBe('Extension');
  });

  it('preserves settings, search, expanded details, focus and scroll when the site language changes', async () => {
    const dialog=nativeDialog();await flush();openPreview();
    const engine=document.getElementById('opt-preview-engine') as HTMLSelectElement;
    engine.value='tex';engine.dispatchEvent(new Event('change'));
    const mode=document.getElementById('opt-extra-mode') as HTMLSelectElement;
    mode.value='manual';mode.dispatchEvent(new Event('change'));
    (document.getElementById('opt-file-picker-menu') as HTMLDetailsElement).open=true;
    (document.getElementById('opt-cloud-help') as HTMLDetailsElement).open=true;
    (document.getElementById('opt-support-details') as HTMLDetailsElement).open=true;
    const search=document.getElementById('opt-file-search') as HTMLInputElement;
    search.value='notation';search.dispatchEvent(new Event('input'));
    const selected=document.querySelector<HTMLInputElement>('#opt-file-options input')!;
    selected.checked=true;selected.dispatchEvent(new Event('change'));
    search.focus();search.setSelectionRange(1,4);
    const scrollContainer=dialog.querySelector<HTMLElement>('.ide-settings-tab-content')!;
    scrollContainer.scrollTop=120;document.getElementById('opt-file-options')!.scrollTop=36;
    document.documentElement.lang='en';await flush();
    expect((document.getElementById('opt-preview-engine') as HTMLSelectElement).value).toBe('tex');
    expect((document.getElementById('opt-extra-mode') as HTMLSelectElement).value).toBe('manual');
    for(const id of ['opt-file-picker-menu','opt-cloud-help','opt-support-details'])expect((document.getElementById(id) as HTMLDetailsElement).open).toBe(true);
    const restoredSearch=document.getElementById('opt-file-search') as HTMLInputElement;
    expect(restoredSearch.value).toBe('notation');expect(document.activeElement).toBe(restoredSearch);
    expect([restoredSearch.selectionStart,restoredSearch.selectionEnd]).toEqual([1,4]);
    expect(scrollContainer.scrollTop).toBe(120);expect(document.getElementById('opt-file-options')!.scrollTop).toBe(36);
    expect(document.querySelector('#opt-file-options input[value="main.tex"]')).toBeNull();
    expect(document.querySelector('[aria-label="Remove config/notation.sty"]')).not.toBeNull();
    expect(model.settings.previewEngine).toBe('tex');
    expect(actions.save).toHaveBeenCalledWith(expect.objectContaining({previewEngine:'tex',extraFilesMode:'manual',extraFiles:['config/notation.sty']}));
  });

  it('lists highest priority first but keeps the stored loading order and completion unchanged', async () => {
    model.index.previewSources=[
      {id:'package:physics',kind:'package',name:'physics',packageName:'physics'},
      {id:'file:config/notation.sty',kind:'file',name:'config/notation.sty',path:'config/notation.sty',packageName:'config/notation'},
    ];
    nativeDialog();await flush();openPreview();
    const details=document.getElementById('opt-preview-sources') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.previousElementSibling?.querySelector('#opt-preview-engine')).not.toBeNull();
    details.open=true;
    const rows=()=>[...details.querySelectorAll<HTMLElement>('[data-preview-source]')];
    expect(rows().map(row=>row.dataset.previewSource)).toEqual(['file:config/notation.sty','package:physics']);
    expect(rows().every(row=>row.querySelector<HTMLInputElement>('input')!.checked)).toBe(true);
    expect(rows()[0].querySelector<HTMLButtonElement>('button')!.disabled).toBe(true);
    expect(rows()[1].querySelectorAll<HTMLButtonElement>('button')[1].disabled).toBe(true);
    expect(actions.save).not.toHaveBeenCalled();
    const checkbox=rows()[1].querySelector<HTMLInputElement>('input')!;
    checkbox.checked=false;checkbox.dispatchEvent(new Event('change'));
    const up=rows()[1].querySelector<HTMLButtonElement>('button')!;
    expect(up.getAttribute('aria-label')).toContain('提高优先级');up.focus();up.click();
    expect(rows().map(row=>row.dataset.previewSource)).toEqual(['package:physics','file:config/notation.sty']);
    expect(document.activeElement).toBe(rows()[0].querySelector('input'));
    await flush();
    expect(actions.save).toHaveBeenLastCalledWith(expect.objectContaining({
      completion:true,extraFiles:[],previewSources:[
        {id:'file:config/notation.sty',enabled:true},{id:'package:physics',enabled:false},
      ],
    }));
    expect(model.settings.previewSources).toEqual([{id:'file:config/notation.sty',enabled:true},{id:'package:physics',enabled:false}]);
    expect(document.getElementById('opt-preview-sources-description')?.textContent).toContain('不影响命令补全');
  });

  it('preserves preview source drafts through language and catalog updates while enabling new sources in natural order', async () => {
    model.index.previewSources=[
      {id:'package:physics',kind:'package',name:'physics'},
      {id:'file:macros.sty',kind:'file',name:'macros.sty',path:'macros.sty'},
    ];
    model.settings.previewSources=[{id:'package:physics',enabled:true},{id:'file:macros.sty',enabled:true}];
    nativeDialog();await flush();openPreview();
    (document.getElementById('opt-preview-sources') as HTMLDetailsElement).open=true;
    const rows=()=>[...document.querySelectorAll<HTMLElement>('#opt-preview-source-list [data-preview-source]')];
    const checkbox=rows()[1].querySelector<HTMLInputElement>('input')!;
    checkbox.checked=false;checkbox.dispatchEvent(new Event('change'));
    rows()[1].querySelector<HTMLButtonElement>('button')!.click();
    model.index.previewSources=[model.index.previewSources[0],
      {id:'package:amsmath',kind:'package',name:'amsmath'},model.index.previewSources[1],
      {id:'file:defs/extra.tex',kind:'file',name:'defs/extra.tex',path:'defs/extra.tex'},
    ];
    panel.update();
    expect(rows().map(row=>row.dataset.previewSource)).toEqual(['file:defs/extra.tex','package:amsmath','package:physics','file:macros.sty']);
    expect(rows().map(row=>row.querySelector<HTMLInputElement>('input')!.checked)).toEqual([true,true,false,true]);
    const focused=rows()[2].querySelector<HTMLInputElement>('input')!;focused.focus();
    document.getElementById('opt-preview-source-list')!.scrollTop=24;
    document.documentElement.lang='en';await flush();
    expect((document.getElementById('opt-preview-sources') as HTMLDetailsElement).open).toBe(true);
    expect(document.getElementById('opt-preview-source-list')!.scrollTop).toBe(24);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Use physics in formula previews');
    expect(rows()[3].querySelector('button')?.getAttribute('aria-label')).toBe('Move macros.sty up · higher priority');
    expect(document.getElementById('opt-preview-sources')?.textContent).not.toMatch(/[\p{Script=Han}]/u);
    document.querySelector<HTMLButtonElement>('[data-opt-action="defaults"]')!.click();await flush();
    expect(actions.defaults).toHaveBeenCalledWith(expect.objectContaining({previewSources:[
      {id:'file:macros.sty',enabled:true},{id:'package:physics',enabled:false},
    ]}));
    expect(model.settings.previewSources).toEqual([{id:'file:macros.sty',enabled:true},{id:'package:physics',enabled:false}]);
  });

  it('remembers manual priority after moving a source back and preserves exclusions when returning to document order', async()=>{
    model.index.previewSources=[
      {id:'file:main.tex',kind:'file',name:'main.tex'},
      {id:'file:part.tex',kind:'file',name:'part.tex'},
    ];
    const dialog=nativeDialog();await flush();openPreview();
    const mode=()=>document.getElementById('opt-preview-order') as HTMLSelectElement;
    const rows=()=>[...document.querySelectorAll<HTMLElement>('#opt-preview-source-list [data-preview-source]')];
    expect(mode().value).toBe('document');
    for(let i=0;i<2;i++)rows()[1].querySelector('button')!.click();
    await flush();
    expect(model.settings.previewOrder).toBe('manual');
    expect(rows()[0].dataset.previewSource).toBe('file:part.tex');
    dialog.remove();await flush();nativeDialog();await flush();openPreview();
    expect(mode().value).toBe('manual');
    rows()[0].querySelector('input')!.click();
    mode().value='document';mode().dispatchEvent(new Event('change'));await flush();
    expect(model.settings.previewOrder).toBe('document');
    expect(model.settings.previewSources?.[1].enabled).toBe(false);
    mode().value='manual';mode().dispatchEvent(new Event('change'));await flush();
    expect(model.settings.previewOrder).toBe('manual');
    document.getElementById('opt-reset-preview-sources')!.click();await flush();
    expect(model.settings.previewOrder).toBeUndefined();
    expect(mode().value).toBe('document');
  });

  it('automatically saves reset preview sources without changing file discovery',async()=>{
    model.index.previewSources=[{id:'package:physics',kind:'package',name:'physics'}];
    model.settings.previewSources=[{id:'file:removed.sty',enabled:false},{id:'package:physics',enabled:false}];
    model.settings.extraFilesMode='manual';model.settings.extraFiles=['config/notation.sty'];
    nativeDialog();await flush();openPreview();
    const reset=document.getElementById('opt-reset-preview-sources') as HTMLButtonElement;
    expect(reset.textContent).toBe('恢复默认来源');reset.click();
    expect(document.querySelector<HTMLInputElement>('#opt-preview-source-list input')!.checked).toBe(true);
    document.documentElement.lang='en';await flush();
    expect(document.getElementById('opt-reset-preview-sources')?.textContent).toBe('Reset preview sources');
    expect(actions.save).toHaveBeenCalledWith(expect.objectContaining({previewSources:undefined,extraFilesMode:'manual',extraFiles:['config/notation.sty']}));
  });

  it('expands two child rows without changing the active native settings page',async()=>{
    nativeDialog();await flush();
    const parent=document.getElementById('opt-settings-tab')!;
    const children=document.getElementById('opt-settings-children')!;
    expect(parent.getAttribute('role')).not.toBe('tab');
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    expect(children.hidden).toBe(true);
    parent.click();
    expect(parent.getAttribute('aria-expanded')).toBe('true');expect(children.hidden).toBe(false);
    expect([...children.querySelectorAll('[role=tab]')].map(node=>node.textContent)).toEqual(['LaTeX Tools','Codex Assistant']);
    expect(document.getElementById('editor-tab')?.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('opt-settings-panel')!.hidden).toBe(true);
    expect(document.getElementById('opt-preview-engine')).toBeNull();
    openCodex();
    expect(document.getElementById('opt-settings-codex-tab')?.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('opt-settings-panel')?.getAttribute('aria-labelledby')).toBe('opt-settings-codex-tab');
    parent.click();
    expect(children.hidden).toBe(true);expect(document.getElementById('opt-settings-panel')!.hidden).toBe(true);
    expect(document.getElementById('editor-tab')?.getAttribute('aria-selected')).toBe('true');
  });

  it('automatically saves project Codex preferences independently from Preview settings',async()=>{
    model.codex={enabled:true,model:'',effort:'',contextMode:'project',instructions:''};
    model.codexModels=[{id:'model-one',displayName:'First model'}];
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    expect(document.getElementById('opt-preview-engine')).toBeNull();
    expect(document.querySelector('[data-opt-action=codex-save]')).toBeNull();
    const enabled=document.getElementById('opt-codex-enabled') as HTMLInputElement;
    const modelSelect=document.getElementById('opt-codex-model') as HTMLSelectElement;
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    const scope=document.getElementById('opt-codex-context') as HTMLSelectElement;
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    expect(modelSelect.options[0].textContent).toBe('跟随 Codex');
    enabled.checked=false;enabled.dispatchEvent(new Event('change'));
    modelSelect.value='model-one';modelSelect.dispatchEvent(new Event('change'));
    effort.value='high';effort.dispatchEvent(new Event('change'));
    scope.value='selection';scope.dispatchEvent(new Event('change'));
    instructions.value='保留符号约定';instructions.dispatchEvent(new Event('input'));
    instructions.dispatchEvent(new Event('blur'));await flush();
    expect(actions.saveCodex).toHaveBeenLastCalledWith({enabled:false,model:'model-one',effort:'high',contextMode:'selection',cacheMode:'normal',instructions:'保留符号约定'});
    expect(actions.save).not.toHaveBeenCalled();expect(actions.defaults).not.toHaveBeenCalled();
    expect(model.codex.enabled).toBe(false);
    expect(document.getElementById('opt-settings-panel')?.textContent).not.toMatch(/API key|localhost|端口/);
  });

  it('puts a native access selector immediately under effort, updates its description, and saves only explicit choices',async()=>{
    document.documentElement.lang='en';
    model.codex={enabled:true,model:'astro',effort:'high',instructions:'Use local notation',contextMode:'selection'};
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    const dialog=nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-access-mode') as HTMLSelectElement;
    const effort=document.getElementById('opt-codex-effort')!;
    expect(select.className).toEqual(effort.className);
    expect(effort.closest('.ide-setting')!.nextElementSibling).toBe(select.closest('.ide-setting'));
    expect(select.labels![0].textContent).toBe('Access mode');
    expect([...select.options].map(option=>option.text)).toEqual(['Project only','Research','Full Codex']);
    expect(select.value).toBe('project');
    const hint=document.getElementById(select.getAttribute('aria-describedby')!)!;
    expect(hint.textContent).toContain('Web search and local commands stay off');
    expect(actions.saveCodex).not.toHaveBeenCalled();
    chooseAccess('research');await panel.flushCodexSettings();
    expect(hint.textContent).toContain('search providers');
    expect(model.codex).toMatchObject({accessMode:'research',model:'astro',effort:'high',instructions:'Use local notation',contextMode:'selection'});
    chooseAccess('full');await panel.flushCodexSettings();
    expect(model.codex.accessMode).toBe('full');
    expect(hint.textContent).toContain('trusted projects');expect(hint.textContent).toContain('edit files and run commands');
    dialog.remove();await flush();nativeDialog();await flush();openCodex();
    expect((document.getElementById('opt-codex-access-mode') as HTMLSelectElement).value).toBe('full');
    document.documentElement.lang='zh';await flush();
    const translated=document.getElementById('opt-codex-access-mode') as HTMLSelectElement;
    expect(translated.labels![0].textContent).toBe('访问模式');
    expect(translated.value).toBe('full');
    expect([...translated.options].map(option=>option.text)).toEqual(['仅限项目','联网研究','完整 Codex']);
    expect(document.getElementById('opt-codex-access-mode-description')!.textContent).toContain('修改文件、执行命令');
    chooseAccess('project');await panel.flushCodexSettings();
    expect(model.codex).not.toHaveProperty('accessMode');
    expect(actions.saveCodex).toHaveBeenCalledTimes(3);
  });

  it('restores a saved Antigravity variant and only offers exact matching effort IDs',async()=>{
    document.documentElement.lang='en';
    model.codex={enabled:true,providerId:ANTIGRAVITY_PROVIDER_ID,apiModel:'synth-a-xhigh',
      model:'codex-saved',effort:'max',instructions:'',contextMode:'selection'};
    model.codexModels=[
      {id:'synth-a-xhigh',displayName:'Sample A (XHigh)'},{id:'synth-a-medium',displayName:'Sample A (Medium)'},
      {id:'synth-a-low',displayName:'Sample A (Low)'},{id:'synth-b-low',displayName:'Sample B (Low)'},
      {id:'synth-b-high',displayName:'Sample B (High)'},{id:'orchestrator',displayName:'Orchestrator (Carbon)'},
    ];
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    const dialog=nativeDialog();await flush();openCodex();
    const models=document.getElementById('opt-codex-model') as HTMLSelectElement;
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    expect(models.closest('.ide-setting')!.nextElementSibling?.nextElementSibling).toBe(effort.closest('.ide-setting'));
    expect(effort.labels![0].textContent).toBe('Reasoning effort');
    expect(effort.getAttribute('aria-describedby')).toBe('opt-codex-effort-description');
    expect([...models.options].map(o=>o.text)).toEqual(['Follow Antigravity','Sample A','Sample B','Orchestrator (Carbon)']);
    expect(models.selectedOptions[0].text).toBe('Sample A');
    expect([...effort.options].map(o=>o.value)).toEqual(['low','medium','xhigh']);
    expect(effort.value).toBe('xhigh');
    expect(actions.saveCodex).not.toHaveBeenCalled();
    effort.value='low';effort.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).toMatchObject({apiModel:'synth-a-low',effort:'max',model:'codex-saved'});
    expect(model.codex).not.toHaveProperty('apiEffort');
    expect(models.selectedOptions[0].text).toBe('Sample A');
    models.value='synth-b-high';models.dispatchEvent(new Event('change'));
    expect([...effort.options].map(o=>o.value)).toEqual(['low','high']);
    effort.value='low';effort.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex?.apiModel).toBe('synth-b-low');
    models.value='orchestrator';models.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(effort.disabled).toBe(true);expect(effort.selectedOptions[0].text).toBe('Fixed');
    expect(model.codex?.apiModel).toBe('orchestrator');
    models.value='synth-a-medium';models.dispatchEvent(new Event('change'));
    expect(effort.value).toBe('low');expect(effort.disabled).toBe(false);
    await panel.flushCodexSettings();expect(model.codex?.apiModel).toBe('synth-a-low');
    effort.value='xhigh';effort.dispatchEvent(new Event('change'));dialog.remove();await panel.flushCodexSettings();
    expect(model.codex?.apiModel).toBe('synth-a-xhigh');
    nativeDialog();await flush();openCodex();
    expect((document.getElementById('opt-codex-effort') as HTMLSelectElement).value).toBe('xhigh');
  });

  it('keeps the exact saved variant if the CLI no longer advertises it',async()=>{
    model.codex={enabled:true,providerId:ANTIGRAVITY_PROVIDER_ID,apiModel:'test-high',model:'',effort:'',instructions:'',contextMode:'project'};
    model.codexModels=[{id:'test-low',displayName:'Test (Low)'}];
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-model') as HTMLSelectElement;
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    expect(select.value).toBe('test-high');expect(effort.disabled).toBe(true);
    model.codexModels.push({id:'test-high',displayName:'Test (High)'});panel.update();
    expect(select.selectedOptions[0].text).toBe('Test');
    expect(effort.value).toBe('high');expect(effort.disabled).toBe(false);
    expect(actions.saveCodex).not.toHaveBeenCalled();
  });

  it('scopes DeepSeek and compatible API effort to a single source and model',async()=>{
    const id='11111111-2222-3333-4444-555555555555',other='22222222-2222-3333-4444-555555555555';
    model.codexProviders=[{id,name:'DS',baseUrl:'https://api.deepseek.com/v1',model:'flash',hasKey:true},
      {id:other,name:'Other',baseUrl:'https://example.invalid/v1',model:'reasoner',hasKey:true}];
    model.codex={enabled:true,providerId:id,model:'codex-model',effort:'xhigh',instructions:'',contextMode:'project'};
    model.codexModels=[{id:'flash',displayName:'Flash'},{id:'pro',displayName:'Pro'}];
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    const provider=document.getElementById('opt-codex-provider') as HTMLSelectElement;
    const select=document.getElementById('opt-codex-model') as HTMLSelectElement;
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    expect(effort.labels![0].textContent).toBe('思考强度');
    expect([...effort.options].map(o=>o.value)).toEqual(['','none','low','high','max']);
    expect(effort.value).toBe('');
    effort.value='none';effort.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).toMatchObject({apiEffort:'none',effort:'xhigh'});
    select.value='pro';select.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(effort.value).toBe('');expect(model.codex).not.toHaveProperty('apiEffort');
    effort.value='max';effort.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).toMatchObject({apiModel:'pro',apiEffort:'max',effort:'xhigh'});
    select.value='';select.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(effort.value).toBe('none');expect(model.codex).not.toHaveProperty('apiModel');
    select.value='pro';select.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(effort.value).toBe('max');
    provider.value=other;provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).not.toHaveProperty('apiEffort');
    model.codexModels=[{id:'reasoner',displayName:'Reasoner',efforts:['high','low']}];panel.update();
    expect([...effort.options].map(o=>o.value)).toEqual(['','low','high']);
    effort.value='high';effort.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex?.apiEffort).toBe('high');
    effort.value='';effort.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).not.toHaveProperty('apiEffort');
    provider.value='';provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(effort.value).toBe('xhigh');
  });

  it('uses an exact API model variant instead of an additional effort parameter',async()=>{
    const id='11111111-2222-3333-4444-555555555555';
    model.codexProviders=[{id,name:'Other',baseUrl:'https://example.invalid/v1',model:'sample-low',hasKey:true}];
    model.codex={enabled:true,providerId:id,model:'',effort:'',instructions:'',contextMode:'project'};
    model.codexModels=['sample-low','sample-high','other'].map(id=>({id,displayName:id}));
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-model') as HTMLSelectElement;
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    expect(select.value).toBe('');expect(effort.value).toBe('low');
    expect([...effort.options].map(o=>o.value)).toEqual(['low','high']);
    effort.value='high';effort.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(select.selectedOptions[0].text).toBe('sample');
    expect(model.codex?.apiModel).toBe('sample-high');
    expect(model.codex).not.toHaveProperty('apiEffort');
    select.value='other';select.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(effort.value).toBe('');
    expect(document.getElementById('opt-codex-effort-description')!.textContent).toContain('API 支持');
    effort.value='max';effort.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).toMatchObject({apiModel:'other',apiEffort:'max'});
  });

  it('offers Antigravity without an API profile and keeps Codex as the default with its own preferences',async()=>{
    document.documentElement.lang='en';
    model.codex={enabled:true,model:'codex-model',effort:'high',instructions:'Preserve notation',contextMode:'project',accessMode:'research'};
    model.codexModels=[{id:'codex-model',displayName:'Codex model'}];
    actions.saveCodex=vi.fn(async next=>{
      if(next.providerId!==model.codex?.providerId){model.codexModels=[];model.codexModelsLoading=true;}
      model.codex={...next};
    });
    nativeDialog();await flush();openCodex();
    const provider=document.getElementById('opt-codex-provider') as HTMLSelectElement;
    const select=document.getElementById('opt-codex-model') as HTMLSelectElement;
    expect(provider.value).toBe('');
    expect([...provider.options].map(option=>option.text)).toEqual(['Codex (default)','Antigravity']);
    expect(actions.saveCodex).not.toHaveBeenCalled();
    provider.value=ANTIGRAVITY_PROVIDER_ID;provider.dispatchEvent(new Event('change'));
    expect([...select.options].map(option=>option.text)).toEqual(['Follow Antigravity']);
    await panel.flushCodexSettings();
    expect(select.disabled).toBe(true);
    expect(model.codex).not.toHaveProperty('accessMode');
    expect(model.codex).not.toHaveProperty('apiModel');
    expect(provider.closest('.ide-setting')?.nextElementSibling).toBe(select.closest('.ide-setting'));
    expect(provider.getAttribute('aria-describedby')).toContain('opt-codex-api-details');
    expect(document.getElementById('opt-codex-api-details')!.textContent).toContain('official Antigravity CLI (agy)');
    expect(document.getElementById('opt-codex-api-details')!.textContent).toContain('selection with nearby text or the complete project text');
    expect(document.getElementById('opt-codex-setup')!.textContent).toContain('do not sync to Codex Desktop');
    expect((document.getElementById('opt-codex-effort') as HTMLSelectElement).disabled).toBe(true);
    expect(document.getElementById('opt-codex-effort')!.closest('[hidden]')).toBeNull();
    for(const id of ['access-mode','api-model-id','api-budget'])expect(document.getElementById('opt-codex-'+id)!.closest('[hidden]')).not.toBeNull();
    for(const id of ['context','ask-for-title','instructions'])expect(document.getElementById('opt-codex-'+id)!.closest('[hidden]')).toBeNull();
    model.codexModels=[{id:'model-fast',displayName:'Fast'},{id:'model-pro',displayName:'Pro'}];
    model.codexModelsLoading=false;panel.update();
    expect(select.disabled).toBe(false);
    expect([...select.options].map(option=>option.text)).toEqual(['Follow Antigravity','Fast','Pro']);
    select.value='model-pro';select.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).toMatchObject({providerId:ANTIGRAVITY_PROVIDER_ID,apiModel:'model-pro',model:'codex-model',effort:'high',instructions:'Preserve notation'});
    const enabled=document.getElementById('opt-codex-enabled') as HTMLInputElement;
    model.codexBusy=true;panel.update();
    expect(enabled.disabled).toBe(true);expect(provider.disabled).toBe(true);
    model.codexBusy=false;panel.update();
    enabled.click();await panel.flushCodexSettings();
    expect(model.codex).toMatchObject({enabled:false,providerId:ANTIGRAVITY_PROVIDER_ID,apiModel:'model-pro'});
    enabled.click();await panel.flushCodexSettings();
    expect(model.codex).toMatchObject({enabled:true,providerId:ANTIGRAVITY_PROVIDER_ID,apiModel:'model-pro'});
    select.value='';select.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).not.toHaveProperty('apiModel');
    select.value='model-fast';select.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    provider.value='';provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).not.toHaveProperty('providerId');
    expect(model.codex).not.toHaveProperty('apiModel');
    expect(select.value).toBe('codex-model');
    expect((document.getElementById('opt-codex-effort') as HTMLSelectElement).value).toBe('high');
    expect(document.getElementById('opt-codex-effort')!.closest('[hidden]')).toBeNull();
  });

  it('separates Antigravity from custom API settings and ignores conflicting profiles',async()=>{
    const id='11111111-2222-3333-4444-555555555555';
    const profile={id,name:'DeepSeek',baseUrl:'https://api.deepseek.com',model:'test',hasKey:true};
    model.codexProviders=[profile,{...profile,id:ANTIGRAVITY_PROVIDER_ID,name:'Duplicate'}];
    model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'project',providerId:id,
      apiModel:'custom-api-model',apiMaxReadRounds:12,apiMaxToolCalls:20,apiTimeoutSeconds:120};
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    const provider=document.getElementById('opt-codex-provider') as HTMLSelectElement;
    const select=document.getElementById('opt-codex-model') as HTMLSelectElement;
    expect([...provider.options].map(option=>option.text)).toEqual(['Codex（默认）','Antigravity','DeepSeek']);
    expect(select.value).toBe('__custom__');
    provider.value=ANTIGRAVITY_PROVIDER_ID;provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).toEqual({enabled:true,model:'',effort:'',instructions:'',contextMode:'project',providerId:ANTIGRAVITY_PROVIDER_ID,
      providerPreferences:{external:{[id]:{apiModel:'custom-api-model',apiMaxReadRounds:12,apiMaxToolCalls:20,apiTimeoutSeconds:120}}}});
    expect([...select.options].map(option=>option.text)).toEqual(['跟随 Antigravity']);
    expect(document.getElementById('opt-codex-api-details')!.textContent).toContain('无需填写 API 密钥');
    expect(document.getElementById('opt-codex-setup')!.textContent).toContain('保存在本机');
    expect((document.getElementById('opt-codex-api-model-id') as HTMLInputElement).disabled).toBe(true);
    expect((document.getElementById('opt-codex-api-read-rounds') as HTMLInputElement).disabled).toBe(true);
    provider.value=id;provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(document.getElementById('opt-codex-api-details')!.textContent).toContain(profile.baseUrl);
    expect(document.getElementById('opt-codex-api-details')!.textContent).toContain('本项目使用 custom-api-model');
    expect(document.getElementById('opt-codex-api-details')!.textContent).toContain('连接默认');
    expect((document.getElementById('opt-codex-api-read-rounds') as HTMLInputElement).value).toBe('12');
    expect(model.codex).toMatchObject({providerId:id,apiModel:'custom-api-model',apiMaxReadRounds:12,apiMaxToolCalls:20,apiTimeoutSeconds:120});
    expect([...select.options].map(option=>option.value)).toContain('__custom__');
    expect(document.getElementById('opt-codex-api-budget')!.hidden).toBe(false);
  });

  it.each([
    ['api_unavailable','Antigravity CLI (agy) is not installed.'],
    ['auth_required','Sign in to the Antigravity CLI (agy) and try again.'],
  ])('shows the Antigravity status error and retries discovery without changing a saved model (%s)',async(errorCode,message)=>{
    document.documentElement.lang='en';
    model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'selection',providerId:ANTIGRAVITY_PROVIDER_ID,apiModel:'model-pro'};
    const request=vi.fn<()=>Promise<CodexEvent>>()
      .mockResolvedValueOnce({id:'first',type:'status',available:false,authenticated:false,models:[],retryable:false,errorCode,message})
      .mockResolvedValueOnce({id:'retry',type:'status',available:true,authenticated:true,models:[{id:'model-pro',displayName:'Pro'}]});
    const catalogue=new CodexCatalogue(request,()=>false,state=>{
      model.codexModels=state.models;model.codexModelsLoading=state.loading;model.codexModelsError=state.error;panel.update();
    });
    actions.saveCodex=vi.fn();
    actions.openCodex=()=>catalogue.refresh();
    actions.checkCodex=()=>catalogue.refresh(true);
    nativeDialog();await flush();openCodex();await flush();
    const retry=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-check]')!;
    const select=document.getElementById('opt-codex-model') as HTMLSelectElement;
    expect(request).toHaveBeenCalledOnce();
    expect(document.getElementById('opt-codex-model-description')!.textContent).toBe(message);
    expect(document.getElementById('opt-codex-status')!.textContent).toBe(message);
    expect(select.value).toBe('model-pro');
    expect(retry.textContent).toBe('Retry connection');expect(retry.disabled).toBe(false);
    retry.click();expect(retry.disabled).toBe(true);await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(retry.textContent).toBe('Check connection');expect(retry.disabled).toBe(false);
    expect(select.selectedOptions[0].text).toBe('Pro');
    expect(document.getElementById('opt-codex-model-description')!.textContent).not.toContain(message);
    expect(actions.saveCodex).not.toHaveBeenCalled();
    catalogue.destroy();
  });

  it('keeps the saved Antigravity choice when missing from an updated list and ignores API connection errors',async()=>{
    model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'selection',providerId:ANTIGRAVITY_PROVIDER_ID,apiModel:'model-pro'};
    model.codexProvidersError='No API profile';
    model.codexModels=[{id:'model-fast',displayName:'Fast'}];
    actions.saveCodex=vi.fn();
    nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-model') as HTMLSelectElement;
    expect(select.value).toBe('model-pro');
    expect(document.getElementById('opt-codex-api-details')!.textContent).not.toContain('No API profile');
    expect(document.getElementById('opt-codex-model-description')!.textContent).toContain('不在当前列表中');
    model.codexModels=[{id:'model-pro',displayName:'Pro'}];panel.update();
    expect(select.selectedOptions[0].text).toBe('Pro');
    expect(document.getElementById('opt-codex-model-description')!.textContent).toContain('Antigravity');
    expect(actions.saveCodex).not.toHaveBeenCalled();
  });

  it.each(['research','full'] as const)('isolates %s access from external sources and restores it when returning to Codex',async(mode)=>{
    const id='11111111-2222-3333-4444-555555555555';
    model.codexProviders=[{id,name:'DeepSeek',baseUrl:'https://api.deepseek.com',model:'test',hasKey:true}];
    model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'project',accessMode:mode};
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-access-mode') as HTMLSelectElement;
    const provider=document.getElementById('opt-codex-provider') as HTMLSelectElement;
    provider.value=id;provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(select.disabled).toBe(true);expect(select.closest<HTMLElement>('.ide-setting')!.hidden).toBe(true);
    expect(model.codex).not.toHaveProperty('accessMode');
    expect(document.getElementById('opt-codex-provider-description')!.textContent).toContain(mode==='research'?'联网研究':'完整 Codex');
    chooseAccess('research');expect(actions.saveCodex).toHaveBeenCalledTimes(1);
    provider.value='';provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(select.disabled).toBe(false);expect(select.closest<HTMLElement>('.ide-setting')!.hidden).toBe(false);
    expect(select.value).toBe(mode);expect(model.codex?.accessMode).toBe(mode);
    chooseAccess('project');await panel.flushCodexSettings();
    provider.value=id;provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    provider.value='';provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(select.value).toBe('project');expect(model.codex).not.toHaveProperty('accessMode');
  });

  it('rejects synthetic permission changes and prevents a synthetic click from broadening account defaults',async()=>{
    model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'project'};
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    actions.defaultsCodex=vi.fn(async()=>{});
    nativeDialog();await flush();openCodex();
    const select=document.getElementById('opt-codex-access-mode') as HTMLSelectElement;
    select.value='full';select.dispatchEvent(new Event('change'));await flush();
    expect(select.value).toBe('project');expect(actions.saveCodex).not.toHaveBeenCalled();
    chooseAccess('research');await panel.flushCodexSettings();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='untrusted';instructions.dispatchEvent(new Event('input'));
    expect(instructions.value).toBe('');
    const defaults=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-defaults]')!;
    defaults.click();await flush();expect(actions.defaultsCodex).not.toHaveBeenCalled();
    defaults.onclick!.call(defaults,{isTrusted:true} as PointerEvent);await flush();
    expect(actions.defaultsCodex).toHaveBeenCalledTimes(1);
    expect(actions.saveCodex).toHaveBeenCalledTimes(1);
  });

  it('ignores synthetic project instructions, source changes and saved defaults in the extension before any access opt-in',async()=>{
    panel.destroy();
    vi.stubGlobal('chrome',{runtime:{id:'test',getURL:(path:string)=>'chrome-extension://test/'+path,getManifest:()=>({})}});
    const id='11111111-2222-3333-4444-555555555555';
    model.codexProviders=[{id,name:'DeepSeek',baseUrl:'https://api.deepseek.com',model:'test',hasKey:true}];
    model.codex={enabled:true,model:'',effort:'',instructions:'Keep notation',contextMode:'project'};
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    actions.defaultsCodex=vi.fn(async()=>{});
    panel=mountNativeSettings(()=>model,actions);
    nativeDialog();await flush();openCodex();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='untrusted';instructions.dispatchEvent(new Event('input'));
    expect(instructions.value).toBe('Keep notation');
    const provider=document.getElementById('opt-codex-provider') as HTMLSelectElement;
    provider.value=id;provider.dispatchEvent(new Event('change'));expect(provider.value).toBe('');
    document.querySelector<HTMLButtonElement>('[data-opt-action=codex-defaults]')!.click();
    await panel.flushCodexSettings();
    expect(actions.saveCodex).not.toHaveBeenCalled();expect(actions.defaultsCodex).not.toHaveBeenCalled();
  });

  it('flushes Codex instructions when switching tabs while preserving the Preview draft',async()=>{
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openPreview();
    const engine=document.getElementById('opt-preview-engine') as HTMLSelectElement;
    engine.value='tex';engine.dispatchEvent(new Event('change'));
    openCodex();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Use the definitions from section 1.';instructions.dispatchEvent(new Event('input'));
    openPreview();
    expect((document.getElementById('opt-preview-engine') as HTMLSelectElement).value).toBe('tex');
    await flush();
    expect(actions.save).toHaveBeenCalledWith(expect.objectContaining({previewEngine:'tex'}));
    expect(actions.saveCodex).toHaveBeenCalledWith(expect.objectContaining({instructions:'Use the definitions from section 1.'}));
    openCodex();
    expect((document.getElementById('opt-codex-instructions') as HTMLTextAreaElement).value).toBe('Use the definitions from section 1.');
    expect(model.settings.previewEngine).toBe('tex');
  });

  it('serializes rapid changes and persists the latest model and effort after an earlier write',async()=>{
    model.codex={enabled:true,model:'',effort:'',contextMode:'project',instructions:''};
    model.codexModels=[{id:'one',displayName:'One'},{id:'two',displayName:'Two'}];
    let finish!:()=>void;
    actions.saveCodex=vi.fn(async next=>{
      if(next.model==='one')await new Promise<void>(resolve=>{finish=resolve;});
      model.codex={...next};
    });
    nativeDialog();await flush();openCodex();
    const selected=document.getElementById('opt-codex-model') as HTMLSelectElement;
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    selected.value='one';selected.dispatchEvent(new Event('change'));await flush();
    expect(actions.saveCodex).toHaveBeenCalledTimes(1);
    selected.value='two';selected.dispatchEvent(new Event('change'));
    effort.value='high';effort.dispatchEvent(new Event('change'));panel.update();await flush();
    expect(actions.saveCodex).toHaveBeenCalledTimes(1);
    expect(selected.value).toBe('two');expect(effort.value).toBe('high');
    finish();await flush();
    expect(actions.saveCodex).toHaveBeenLastCalledWith(expect.objectContaining({model:'two',effort:'high'}));
    expect(model.codex).toMatchObject({model:'two',effort:'high'});
  });

  it('retains the latest draft and a visible save error until another change succeeds',async()=>{
    model.codex={enabled:true,model:'',effort:'',contextMode:'project',instructions:''};
    actions.saveCodex=vi.fn(async()=>{throw new Error('Storage unavailable');});
    nativeDialog();await flush();openCodex();
    const scope=document.getElementById('opt-codex-context') as HTMLSelectElement;
    scope.value='selection';scope.dispatchEvent(new Event('change'));await flush();panel.update();
    expect(scope.value).toBe('selection');expect(model.codex.contextMode).toBe('project');
    expect(document.getElementById('opt-codex-status')!.textContent).toContain('Storage unavailable');
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    effort.value='high';effort.dispatchEvent(new Event('change'));await flush();panel.update();
    expect(model.codex).toMatchObject({contextMode:'selection',effort:'high'});
    expect(document.getElementById('opt-codex-status')!.textContent).not.toContain('Storage unavailable');
  });

  it('flushes model and effort changes after closing the dialog before allowing a request',async()=>{
    model.codex={enabled:true,model:'',effort:'',contextMode:'project',instructions:''};
    model.codexModels=[{id:'gpt-6-astra',displayName:'Astra',efforts:['high','ultra']}];
    let finish!:()=>void,started=false;
    actions.saveCodex=vi.fn(async next=>{if(!started){started=true;await new Promise<void>(resolve=>{finish=resolve;});}model.codex={...next};});
    nativeDialog();await flush();openCodex();
    const selected=document.getElementById('opt-codex-model') as HTMLSelectElement;
    selected.value='gpt-6-astra';selected.dispatchEvent(new Event('change'));await flush();
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    effort.value='ultra';effort.dispatchEvent(new Event('change'));
    document.querySelector('[role=dialog]')!.remove();await flush();
    let ready=false;const saving=panel.flushCodexSettings().then(()=>{ready=true;});await flush();
    expect(ready).toBe(false);expect(model.codex.model).toBe('');
    finish();await saving;expect(model.codex).toMatchObject({model:'gpt-6-astra',effort:'ultra'});
  });

  it('rejects the request settings barrier while autosave still fails after dialog closure',async()=>{
    model.codex={enabled:true,model:'',effort:'',contextMode:'project',instructions:''};
    actions.saveCodex=vi.fn(async()=>{throw new Error('Storage unavailable');});
    nativeDialog();await flush();openCodex();
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    effort.value='high';effort.dispatchEvent(new Event('change'));await flush();
    document.querySelector('[role=dialog]')!.remove();await flush();
    await expect(panel.flushCodexSettings()).rejects.toThrow('Storage unavailable');
    expect(model.codex.effort).toBe('');
  });

  it('shows accessible API reading limits after Context and explains the extra cost before editing',async()=>{
    document.documentElement.lang='en';
    model.codex={enabled:true,providerId:'11111111-2222-3333-4444-555555555555',model:'',effort:'',contextMode:'project',instructions:''};
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    const budget=document.getElementById('opt-codex-api-budget')!;
    expect(budget.hidden).toBe(false);expect(budget.getAttribute('role')).toBe('group');
    const retention=document.getElementById('opt-codex-context')!.closest('.ide-setting')!.nextElementSibling!;
    expect(retention.textContent).toContain('On-demand');expect(retention.nextElementSibling).toBe(budget);
    expect(budget.textContent).toContain('may increase API requests, token usage, costs and waiting time');
    expect(budget.textContent).toContain('upper limits, not a fixed number of calls');
    expect(budget.textContent).toContain('future messages');expect(budget.textContent).toContain('partial answer');
    for(const [id,label,value,min,max] of [
      ['opt-codex-api-read-rounds','Read rounds','64','1','256'],
      ['opt-codex-api-tool-calls','Tool calls','128','1','512'],
      ['opt-codex-api-timeout','Total time (seconds)','580','90','580'],
    ]){
      const field=document.getElementById(id) as HTMLInputElement;
      expect(field.labels?.[0]?.textContent).toBe(label);expect(field.type).toBe('number');
      expect(field.value).toBe(value);expect(field.min).toBe(min);expect(field.max).toBe(max);
      expect(field.required).toBe(true);expect(field.step).toBe('1');expect(field.classList.contains('form-control-sm')).toBe(true);
      expect(field.getAttribute('aria-describedby')).toContain('opt-codex-api-budget-description');
    }
    expect(actions.saveCodex).not.toHaveBeenCalled();
  });

  it.each([
    ['apiMaxReadRounds','opt-codex-api-read-rounds',1,256],
    ['apiMaxToolCalls','opt-codex-api-tool-calls',1,512],
    ['apiTimeoutSeconds','opt-codex-api-timeout',90,580],
  ] as const)('saves %s only on blur and restores both allowed endpoints after reopening',async(key,id,min,max)=>{
    model.codex={enabled:true,providerId:'11111111-2222-3333-4444-555555555555',model:'',effort:'',contextMode:'project',instructions:''};
    const save=vi.fn(async next=>{model.codex={...next};});actions.saveCodex=save;
    let dialog=nativeDialog();await flush();openCodex();
    for(const value of [min,max]){
      const field=document.getElementById(id) as HTMLInputElement;
      const previousCalls=save.mock.calls.length;
      field.value=String(value);field.dispatchEvent(new Event('input'));await flush();
      expect(save).toHaveBeenCalledTimes(previousCalls);
      field.dispatchEvent(new Event('blur'));await flush();
      expect(save).toHaveBeenCalledTimes(previousCalls+1);
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({[key]:value}));
      expect(field.getAttribute('aria-invalid')).toBe('false');
      dialog.remove();await flush();dialog=nativeDialog();await flush();openCodex();
      expect((document.getElementById(id) as HTMLInputElement).value).toBe(String(value));
    }
  });

  it.each([
    ['apiMaxReadRounds','opt-codex-api-read-rounds',64,1,256],
    ['apiMaxToolCalls','opt-codex-api-tool-calls',128,1,512],
    ['apiTimeoutSeconds','opt-codex-api-timeout',580,90,580],
  ] as const)('keeps invalid %s drafts out of autosave and defaults while allowing correction',async(key,id,original,min,max)=>{
    model.codex={enabled:true,providerId:'11111111-2222-3333-4444-555555555555',model:'',effort:'',contextMode:'project',instructions:'',[key]:original};
    const save=vi.fn(async next=>{model.codex={...next};});actions.saveCodex=save;
    actions.defaultsCodex=vi.fn(async()=>{expect(model.codex?.[key]).toBe(original);});
    nativeDialog();await flush();openCodex();
    const field=document.getElementById(id) as HTMLInputElement;
    for(const value of ['',String(min-1),String(max+1),String(min+0.5)]){
      field.value=value;field.dispatchEvent(new Event('input'));field.dispatchEvent(new Event('blur'));await flush();
      expect(save).not.toHaveBeenCalled();expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(document.getElementById(id+'-error')!.hidden).toBe(false);
      model.codexStatus='Connected';panel.update();expect(field.value).toBe(value);
    }
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Use the paper notation';instructions.dispatchEvent(new Event('input'));instructions.dispatchEvent(new Event('blur'));await flush();
    expect(save).toHaveBeenCalledTimes(1);expect(save).toHaveBeenLastCalledWith(expect.objectContaining({[key]:original,instructions:'Use the paper notation'}));
    document.querySelector<HTMLButtonElement>('[data-opt-action=codex-defaults]')!.click();await flush();
    expect(actions.defaultsCodex).toHaveBeenCalledTimes(1);expect(field.getAttribute('aria-invalid')).toBe('true');
    field.value=String(min+1);field.dispatchEvent(new Event('input'));field.dispatchEvent(new Event('blur'));await flush();
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({[key]:min+1}));
    expect(field.getAttribute('aria-invalid')).toBe('false');expect(document.getElementById(id+'-error')!.hidden).toBe(true);
  });

  it('allows API budget preferences for future messages to change during an active reply',async()=>{
    model.codex={enabled:true,providerId:'11111111-2222-3333-4444-555555555555',model:'',effort:'',contextMode:'project',instructions:''};
    model.codexBusy=true;
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    const field=document.getElementById('opt-codex-api-read-rounds') as HTMLInputElement;
    expect(field.disabled).toBe(false);
    expect(document.getElementById('opt-codex-api-budget')!.textContent).toContain('可能增加 API 请求次数');
    expect(document.getElementById('opt-codex-api-budget')!.textContent).toContain('用于之后发送的消息');
    field.value='96';field.dispatchEvent(new Event('input'));field.dispatchEvent(new Event('blur'));await flush();
    expect(actions.saveCodex).toHaveBeenLastCalledWith(expect.objectContaining({apiMaxReadRounds:96}));
    expect(model.codexBusy).toBe(true);expect(field.disabled).toBe(false);
  });

  it('preserves invalid and uncommitted API budget drafts when the website language changes',async()=>{
    model.codex={enabled:true,providerId:'11111111-2222-3333-4444-555555555555',model:'',effort:'',contextMode:'project',instructions:''};
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    let field=document.getElementById('opt-codex-api-read-rounds') as HTMLInputElement;
    field.value='0';field.dispatchEvent(new Event('input'));field.dispatchEvent(new Event('blur'));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    document.documentElement.lang='en';await flush();
    field=document.getElementById('opt-codex-api-read-rounds') as HTMLInputElement;
    let error=document.getElementById('opt-codex-api-read-rounds-error')!;
    expect(field.value).toBe('0');expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(error.hidden).toBe(false);expect(error.textContent).toContain('whole number from 1 to 256');
    expect(field.getAttribute('aria-describedby')).toContain(error.id);expect(actions.saveCodex).not.toHaveBeenCalled();
    field.value='96';field.dispatchEvent(new Event('input'));
    document.documentElement.lang='zh';await flush();
    field=document.getElementById('opt-codex-api-read-rounds') as HTMLInputElement;
    error=document.getElementById('opt-codex-api-read-rounds-error')!;
    expect(field.value).toBe('96');expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(error.hidden).toBe(true);expect(error.textContent).toContain('1 到 256 之间的整数');
    expect(actions.saveCodex).not.toHaveBeenCalled();expect(model.codex?.apiMaxReadRounds).toBeUndefined();
    field.dispatchEvent(new Event('blur'));await flush();
    expect(actions.saveCodex).toHaveBeenCalledTimes(1);expect(model.codex?.apiMaxReadRounds).toBe(96);
  });

  it('debounces instructions while typing and flushes them when the native dialog closes',async()=>{
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    const dialog=nativeDialog();await flush();openCodex();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='A';instructions.dispatchEvent(new Event('input'));
    instructions.value='A complete preference';instructions.dispatchEvent(new Event('input'));
    expect(actions.saveCodex).not.toHaveBeenCalled();
    dialog.remove();await flush();
    expect(actions.saveCodex).toHaveBeenCalledTimes(1);
    expect(model.codex?.instructions).toBe('A complete preference');
    nativeDialog();await flush();openCodex();
    expect((document.getElementById('opt-codex-instructions') as HTMLTextAreaElement).value).toBe('A complete preference');
  });

  it('keeps the latest instructions when settings reopen before the closing save completes',async()=>{
    let finish!:()=>void;
    actions.saveCodex=vi.fn(async next=>{await new Promise<void>(resolve=>{finish=resolve;});model.codex={...next};});
    const dialog=nativeDialog();await flush();openCodex();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Latest instruction';instructions.dispatchEvent(new Event('input'));
    dialog.remove();await flush();expect(actions.saveCodex).toHaveBeenCalledTimes(1);
    nativeDialog();await flush();openCodex();
    const restored=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    expect(restored.value).toBe('Latest instruction');
    finish();await flush();expect(model.codex?.instructions).toBe('Latest instruction');expect(restored.value).toBe('Latest instruction');
  });

  it('saves instructions after typing pauses without requiring blur or a confirmation',async()=>{
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    nativeDialog();await flush();openCodex();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.focus();instructions.value='Use the paper notation';instructions.dispatchEvent(new Event('input'));
    expect(actions.saveCodex).not.toHaveBeenCalled();
    await vi.waitFor(()=>expect(model.codex?.instructions).toBe('Use the paper notation'));
    expect(document.activeElement).toBe(instructions);expect(actions.saveCodex).toHaveBeenCalledTimes(1);
  });

  it('groups native controls by task with connection actions before conversation preferences',async()=>{
    document.documentElement.lang='en';
    actions.inspectProjectCache=vi.fn(async()=>'Empty');
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    const id='11111111-2222-3333-4444-555555555555';
    model.codexProviders=[{id,name:'Example API',baseUrl:'https://example.invalid',model:'demo',hasKey:true}];
    nativeDialog();await flush();openCodex();
    const connection=document.getElementById('opt-codex-connection')!;
    expect(connection.querySelector('legend')?.textContent).toBe('Model and connection');
    expect(connection.querySelector('[data-opt-action=codex-check]')?.classList.contains('btn-primary')).toBe(true);
    const provider=document.getElementById('opt-codex-provider') as HTMLSelectElement;
    expect(provider.closest('.ide-setting')?.querySelector('[data-opt-action=codex-manage-providers]')).toBeTruthy();
    const refresh=connection.querySelector<HTMLElement>('[data-opt-action=codex-refresh-providers]')!;
    expect(refresh.hidden).toBe(true);
    expect((document.getElementById('opt-codex-conversation') as HTMLDetailsElement).open).toBe(false);
    expect((document.getElementById('opt-codex-project') as HTMLDetailsElement).open).toBe(true);
    expect((document.getElementById('opt-codex-diagnostics') as HTMLDetailsElement).open).toBe(false);
    provider.value=id;provider.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(refresh.hidden).toBe(false);
    const budget=document.getElementById('opt-codex-api-budget') as HTMLDetailsElement;
    expect(budget.hidden).toBe(false);expect(budget.open).toBe(false);
    budget.open=true;
    const summary=document.getElementById('opt-codex-defaults-summary')!;
    expect(summary.textContent).toContain('Example API');expect(summary.textContent).toContain('64 rounds');
    const rounds=document.getElementById('opt-codex-api-read-rounds') as HTMLInputElement;
    rounds.value='15';rounds.dispatchEvent(new Event('blur'));await panel.flushCodexSettings();
    expect(summary.textContent).toContain('15 rounds');
    document.documentElement.lang='zh';await flush();
    expect((document.getElementById('opt-codex-api-budget') as HTMLDetailsElement).open).toBe(true);
    expect(document.getElementById('opt-codex-defaults-summary')!.textContent).toContain('15 轮');
  });

  it('restores saved defaults on a trusted click and replaces the draft without leaking project instructions',async()=>{
    const instructions='Only for this project';
    model.codex={enabled:true,model:'old',effort:'low',instructions,contextMode:'project'};
    model.codexModels=[{id:'old',displayName:'Old model'},{id:'new',displayName:'New model'}];
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    actions.restoreCodexDefaults=vi.fn(async()=>{
      model.codex={...model.codex!,model:'new',effort:'high',contextMode:'selection'};
      model.codexPanelPosition='right';
    });
    nativeDialog();await flush();openCodex();
    const button=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-restore-defaults]')!;
    const summary=()=>document.getElementById('opt-codex-defaults-summary')!.textContent;
    expect(summary()).toContain('Old model');expect(summary()).not.toContain(instructions);
    button.click();await flush();expect(actions.restoreCodexDefaults).not.toHaveBeenCalled();
    const conversation=document.getElementById('opt-codex-conversation') as HTMLDetailsElement;
    conversation.open=true;
    button.onclick!.call(button,{isTrusted:true} as PointerEvent);await flush();
    expect(actions.restoreCodexDefaults).toHaveBeenCalledOnce();
    expect(summary()).toContain('New model');expect(summary()).toContain('普通上下文');
    expect((document.getElementById('opt-codex-conversation') as HTMLDetailsElement).open).toBe(true);
    expect((document.getElementById('opt-codex-instructions') as HTMLTextAreaElement).value).toBe(instructions);
    expect((document.getElementById('opt-codex-position') as HTMLSelectElement).value).toBe('right');
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    expect(effort.value).toBe('high');
    effort.value='medium';effort.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    expect(model.codex).toMatchObject({model:'new',instructions,effort:'medium',contextMode:'selection'});
  });

  it('offers translated helper installation guidance only for missing native hosts',async()=>{
    model.codexModelsError='Codex/API helper not detected. See installation instructions in assistant settings.';
    nativeDialog();await flush();openCodex();
    const guide=()=>document.getElementById('opt-codex-helper-guide')!;
    expect(guide().hidden).toBe(false);
    expect(guide().textContent).toContain('安装 Codex/API 连接程序');
    expect(guide().textContent).toContain('native/install_codex.py');
    expect(guide().textContent).toContain('scripts/windows-acceptance.py --setup --workspace "C:\\path\\to\\Overleaf"');
    expect(guide().textContent).toContain('--api-only');
    expect(document.getElementById('opt-codex-status')?.textContent).toContain('未检测到本机');
    document.documentElement.lang='en';await flush();
    expect(guide().textContent).toContain('Install the Codex/API helper');
    expect(guide().textContent).toContain('--setup --workspace "C:\\path\\to\\Overleaf"');
    expect(guide().textContent).toContain('--api-only');
    model.codexModelsError='Other error';panel.update();
    expect(guide().hidden).toBe(true);
  });

  it('keeps a raw diagnostic in collapsed details and clears it as soon as the connection recovers',async()=>{
    model.codexModelsError='Codex account/read failed: {"code":-32603,"message":"synthetic detail"}';
    nativeDialog();await flush();openCodex();
    const details=document.getElementById('opt-codex-connection-error') as HTMLDetailsElement;
    expect(details.open).toBe(false);expect(details.hidden).toBe(false);
    expect(details.querySelector('pre')?.textContent).toBe(model.codexModelsError);
    expect(document.getElementById('opt-codex-status')?.textContent).toContain('未能加载模型');
    expect(document.getElementById('opt-codex-model-description')?.textContent).not.toContain('synthetic detail');
    details.open=true;panel.update();expect(details.open).toBe(true);
    model.codexModelsError=undefined;panel.update();
    expect(details.hidden).toBe(true);expect(details.querySelector('pre')?.textContent).toBe('');
  });

  it('keeps defaults unavailable while an independent interaction preference is being saved',async()=>{
    let finish!:()=>void;
    actions.setCodexPosition=vi.fn(async position=>{await new Promise<void>(resolve=>{finish=resolve;});model.codexPanelPosition=position;});
    actions.defaultsCodex=vi.fn(async()=>{});
    nativeDialog();await flush();openCodex();
    const position=document.getElementById('opt-codex-position') as HTMLSelectElement;
    const defaults=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-defaults]')!;
    position.value='right';position.dispatchEvent(new Event('change'));
    expect(defaults.disabled).toBe(true);defaults.click();expect(actions.defaultsCodex).not.toHaveBeenCalled();
    finish();await flush();expect(defaults.disabled).toBe(false);
    defaults.click();await flush();expect(actions.defaultsCodex).toHaveBeenCalledTimes(1);
    expect(model.codexPanelPosition).toBe('right');
  });

  it('does not set defaults when the pending project save fails',async()=>{
    actions.saveCodex=vi.fn(async()=>{throw new Error('Storage unavailable');});
    actions.defaultsCodex=vi.fn(async()=>{});
    nativeDialog();await flush();openCodex();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Keep the draft';instructions.dispatchEvent(new Event('input'));
    document.querySelector<HTMLButtonElement>('[data-opt-action=codex-defaults]')!.click();await flush();
    expect(actions.defaultsCodex).not.toHaveBeenCalled();expect(instructions.value).toBe('Keep the draft');
    expect(document.getElementById('opt-codex-status')!.textContent).toContain('Storage unavailable');
  });

  it('sets defaults separately after flushing pending project instructions',async()=>{
    document.documentElement.lang='en';
    const order:string[]=[];
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};order.push('save');});
    actions.defaultsCodex=vi.fn(async()=>{order.push('defaults');expect(model.codex?.instructions).toBe('Project-only notation');});
    nativeDialog();await flush();openCodex();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Project-only notation';instructions.dispatchEvent(new Event('input'));
    expect(actions.defaultsCodex).not.toHaveBeenCalled();
    const defaults=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-defaults]')!;
    expect(defaults.textContent).toBe('Set as default');defaults.click();await flush();
    expect(order).toEqual(['save','defaults']);
    expect(actions.save).not.toHaveBeenCalled();expect(actions.defaults).not.toHaveBeenCalled();
  });

  it('updates available models and connection status without overwriting unsaved Codex controls',async()=>{
    model.codex={enabled:true,model:'saved-unlisted-model',effort:'high',instructions:'',contextMode:'project'};
    actions.checkCodex=vi.fn(async()=>{
      model.codexStatus='Connected';model.codexModels=[{id:'available-model',displayName:'Available model'}];
    });
    nativeDialog();await flush();openCodex();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Draft preference';instructions.dispatchEvent(new Event('input'));
    const selected=document.getElementById('opt-codex-model') as HTMLSelectElement;
    expect(selected.value).toBe('saved-unlisted-model');
    document.querySelector<HTMLButtonElement>('[data-opt-action=codex-check]')!.click();await flush();
    expect(actions.checkCodex).toHaveBeenCalledTimes(1);expect(document.getElementById('opt-codex-status')?.textContent).toBe('Connected');
    expect(selected.value).toBe('saved-unlisted-model');
    expect([...selected.options].map(option=>option.value)).toEqual(['','available-model','saved-unlisted-model']);
    expect(instructions.value).toBe('Draft preference');
    expect((document.getElementById('opt-codex-effort') as HTMLSelectElement).value).toBe('high');
  });

  it('preserves the Codex textarea caret and draft through a website language change',async()=>{
    nativeDialog();await flush();openCodex();
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Use local notation';instructions.dispatchEvent(new Event('input'));instructions.focus();instructions.setSelectionRange(4,9);
    document.documentElement.lang='en';await flush();
    expect(document.getElementById('opt-settings-preview-tab')?.textContent).toBe('LaTeX Tools');
    const restored=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    expect(restored.value).toBe('Use local notation');expect(document.activeElement).toBe(restored);
    expect([restored.selectionStart,restored.selectionEnd]).toEqual([4,9]);
    expect(document.getElementById('opt-settings-panel')?.textContent).not.toMatch(/[\p{Script=Han}]/u);
    expect(document.getElementById('opt-settings-codex-tab')?.getAttribute('aria-selected')).toBe('true');
  });

  it('uses independent busy state, prevents duplicate Codex actions and retains errors',async()=>{
    let reject!: (error:Error)=>void;
    actions.checkCodex=vi.fn(()=>new Promise<void>((_resolve,no)=>{reject=no;}));
    model.busy=true;
    nativeDialog();await flush();openCodex();
    const check=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-check]')!;
    expect(check.disabled).toBe(false);check.click();check.click();
    expect(actions.checkCodex).toHaveBeenCalledTimes(1);expect(check.disabled).toBe(true);
    reject(new Error('Connection unavailable'));await flush();
    expect(document.getElementById('opt-codex-status')?.textContent).toBe('Connection unavailable');
    expect(check.disabled).toBe(false);model.codexBusy=true;panel.update();expect(check.disabled).toBe(true);
  });

  it('syncs project cache with a native secondary action, preserves settings and reports the result',async()=>{
    document.documentElement.lang='en';
    model.codex={enabled:true,model:'',effort:'',instructions:'Keep notation',contextMode:'project'};
    let finish!:(message:string)=>void;
    actions.onSyncProjectCache=vi.fn(()=>new Promise<string>(resolve=>{finish=resolve;}));
    actions.saveCodex=vi.fn(async()=>{});actions.checkCodex=vi.fn(async()=>{});actions.defaultsCodex=vi.fn(async()=>{});
    nativeDialog();await flush();openCodex();
    const sync=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-sync-project]')!;
    expect(sync.closest('#opt-codex-project')).toBeTruthy();
    expect(document.querySelector('#opt-codex-connection [data-opt-action=codex-check]')?.textContent).toBe('Check connection');
    expect(document.querySelector('#opt-codex-default-row [data-opt-action=codex-defaults]')?.textContent).toBe('Set as default');
    expect(sync.className).toBe('btn btn-sm btn-secondary');expect(sync.type).toBe('button');
    expect(sync.disabled).toBe(false);sync.click();sync.click();panel.update();
    expect(actions.onSyncProjectCache).toHaveBeenCalledTimes(1);expect(sync.disabled).toBe(true);expect(sync.getAttribute('aria-busy')).toBe('true');
    finish('Project cache synchronized: 4 source files.');await flush();panel.update();
    expect(sync.disabled).toBe(false);expect(sync.getAttribute('aria-busy')).toBe('false');
    expect(document.getElementById('opt-codex-status')?.textContent).toBe('Project cache synchronized: 4 source files.');
    expect(actions.saveCodex).not.toHaveBeenCalled();expect(actions.checkCodex).not.toHaveBeenCalled();expect(actions.defaultsCodex).not.toHaveBeenCalled();
    expect(model.codex.instructions).toBe('Keep notation');
  });

  it('keeps project cache sync errors visible and restores the action for an explicit retry',async()=>{
    model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'project'};
    actions.onSyncProjectCache=vi.fn(async()=>{throw new Error('Project export unavailable');});
    nativeDialog();await flush();openCodex();
    const sync=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-sync-project]')!;
    expect(sync.textContent).toBe('同步项目缓存');sync.click();await flush();panel.update();
    expect(document.getElementById('opt-codex-status')?.textContent).toBe('Project export unavailable');
    expect(sync.disabled).toBe(false);expect(sync.getAttribute('aria-busy')).toBe('false');
    actions.onSyncProjectCache=vi.fn(async()=>'项目缓存已同步。');sync.click();await flush();
    expect(document.getElementById('opt-codex-status')?.textContent).toBe('项目缓存已同步。');
  });

  it('updates project cache sync availability from external settings and never reenables a disabled context after completion',async()=>{
    model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'project'};
    nativeDialog();await flush();openCodex();
    const sync=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-sync-project]')!;
    expect(sync.disabled).toBe(true);
    let finish!:(message:string)=>void;
    actions.onSyncProjectCache=vi.fn(()=>new Promise<string>(resolve=>{finish=resolve;}));panel.update();
    expect(sync.disabled).toBe(false);
    model.codex.enabled=false;panel.update();expect(sync.disabled).toBe(true);sync.click();expect(actions.onSyncProjectCache).not.toHaveBeenCalled();
    model.codex.enabled=true;model.codex.contextMode='selection';panel.update();expect(sync.disabled).toBe(true);
    model.codex.contextMode='project';panel.update();expect(sync.disabled).toBe(false);sync.click();
    model.codex.contextMode='selection';panel.update();finish('Cache synchronized');await flush();
    expect(sync.disabled).toBe(true);expect(sync.getAttribute('aria-busy')).toBe('false');
    model.codex.contextMode='project';panel.update();expect(sync.disabled).toBe(false);
    delete actions.onSyncProjectCache;panel.update();expect(sync.disabled).toBe(true);
  });

  it('blocks project cache sync while a context change is saving and after it saves selection-only mode',async()=>{
    model.codex={enabled:true,model:'',effort:'',instructions:'',contextMode:'project'};
    let finish!:()=>void;
    actions.saveCodex=vi.fn(async next=>{await new Promise<void>(resolve=>{finish=resolve;});model.codex={...next};});
    actions.onSyncProjectCache=vi.fn(async()=>'Cache synchronized');
    nativeDialog();await flush();openCodex();
    const sync=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-sync-project]')!;
    const scope=document.getElementById('opt-codex-context') as HTMLSelectElement;
    scope.value='selection';scope.dispatchEvent(new Event('change'));await flush();
    expect(sync.disabled).toBe(true);sync.click();expect(actions.onSyncProjectCache).not.toHaveBeenCalled();
    finish();await flush();expect(sync.disabled).toBe(true);
  });

  it('uses native compact typography instead of inheriting the larger dialog parent size',async()=>{
    const nativeStyle=document.createElement('style');
    nativeStyle.textContent=`
      .ide-settings-modal-body{font-family:"Noto Sans",sans-serif;font-size:16px;line-height:24px}
      .ide-settings-tab-link{font-size:14px;line-height:20px;font-weight:400}
      .ide-setting-title,.ide-setting-description,.form-select-sm,.form-control-sm{font-family:"Noto Sans",sans-serif;font-size:14px;line-height:21px}
    `;
    document.head.append(nativeStyle);
    try{
      nativeDialog();await flush();openCodex();
      for(const id of ['opt-settings-tab','opt-settings-preview-tab','opt-settings-codex-tab']){
        expect(getComputedStyle(document.getElementById(id)!).fontSize).toBe('14px');
        expect(getComputedStyle(document.getElementById(id)!).lineHeight).toBe('20px');
      }
      for(const id of ['opt-codex-model','opt-codex-effort','opt-codex-context','opt-codex-instructions']){
        const computed=getComputedStyle(document.getElementById(id)!);
        expect(computed.fontSize).toBe('14px');expect(computed.lineHeight).toBe('21px');
        expect(computed.fontFamily).toContain('Noto Sans');
      }
    }finally{nativeStyle.remove();}
  });

  it('loads models on Codex activation once without update or locale loops and preserves drafts',async()=>{
    let finish!:()=>void;
    actions.openCodex=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve;}));
    nativeDialog();await flush();openCodex();
    const modelSelect=document.getElementById('opt-codex-model') as HTMLSelectElement;
    expect(actions.openCodex).toHaveBeenCalledTimes(1);
    expect(modelSelect.disabled).toBe(true);expect(modelSelect.getAttribute('aria-busy')).toBe('true');
    expect(modelSelect.closest('.ide-setting')?.textContent).toContain('正在加载可用模型');
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    instructions.value='Keep this unsaved preference';instructions.dispatchEvent(new Event('input'));
    panel.update();panel.refreshForm();openCodex();
    document.documentElement.lang='en';await flush();
    expect(actions.openCodex).toHaveBeenCalledTimes(1);
    // Explicit refreshForm intentionally reloads saved controls; type a new draft
    // before the asynchronous catalogue completes to check update preservation.
    const current=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    current.value='Preserve after load';current.dispatchEvent(new Event('input'));
    model.codexModels=[{id:'model-one',displayName:'Model one',efforts:['low','high','max']}];
    finish();await flush();
    const loaded=document.getElementById('opt-codex-model') as HTMLSelectElement;
    expect(loaded.disabled).toBe(false);expect([...loaded.options].map(o=>o.value)).toEqual(['','model-one']);
    expect(current.value).toBe('Preserve after load');
    openPreview();openCodex();expect(actions.openCodex).toHaveBeenCalledTimes(2);
    finish();await flush();
  });

  it('shows model load errors with a retry and recovers without replacing the form',async()=>{
    actions.openCodex=vi.fn(async()=>{throw new Error('Local Codex unavailable');});
    actions.checkCodex=vi.fn(async()=>{model.codexModels=[{id:'ready',displayName:'Ready model'}];model.codexStatus='Connected';});
    nativeDialog();await flush();openCodex();await flush();
    const selected=document.getElementById('opt-codex-model') as HTMLSelectElement;
    const instructions=document.getElementById('opt-codex-instructions') as HTMLTextAreaElement;
    expect(selected.closest('.ide-setting')?.textContent).toContain('Local Codex unavailable');
    const retry=document.querySelector<HTMLButtonElement>('[data-opt-action=codex-check]')!;
    expect(retry.textContent).toBe('重试连接');expect(retry.disabled).toBe(false);
    instructions.value='Do not lose this';instructions.dispatchEvent(new Event('input'));
    retry.click();await flush();
    expect(document.getElementById('opt-codex-model')).toBe(selected);
    expect(instructions.value).toBe('Do not lose this');
    expect(selected.closest('.ide-setting')?.textContent).not.toContain('Local Codex unavailable');
    expect(retry.textContent).toBe('检查连接');
  });

  it('shows an existing unavailable effort on load but does not carry it to a different model',async()=>{
    model.codex={enabled:true,model:'model-one',effort:'xhigh',instructions:'',contextMode:'project'};
    model.codexModels=[{id:'model-one',displayName:'One',efforts:['low','high','max']},{id:'model-two',displayName:'Two',efforts:['minimal','medium']}];
    nativeDialog();await flush();openCodex();
    const effort=document.getElementById('opt-codex-effort') as HTMLSelectElement;
    expect([...effort.options].map(o=>o.value)).toEqual(['','low','high','max','xhigh']);
    expect(effort.selectedOptions[0].textContent).toContain('此模型不支持');
    const selected=document.getElementById('opt-codex-model') as HTMLSelectElement;
    selected.value='model-two';selected.dispatchEvent(new Event('change'));
    expect([...effort.options].map(o=>o.value)).toEqual(['','minimal','medium']);
    expect(effort.value).toBe('');
    expect(document.getElementById('opt-codex-effort-description')!.textContent).toContain('不支持原档位');
  });

  it('remembers model-specific reasoning across settings reloads without changing access',async()=>{
    model.codex={enabled:true,model:'one',effort:'high',instructions:'',contextMode:'project',accessMode:'research'};
    model.codexModels=[{id:'one',displayName:'One',efforts:['low','high']},{id:'two',displayName:'Two',efforts:['low']}];
    actions.saveCodex=vi.fn(async next=>{model.codex={...next};});
    const dialog=nativeDialog();await flush();openCodex();
    const pick=async(id:string,value:string)=>{
      const control=document.getElementById('opt-codex-'+id) as HTMLSelectElement;
      control.value=value;control.dispatchEvent(new Event('change'));await panel.flushCodexSettings();
    };
    await pick('model','two');
    expect(model.codex.effort).toBe('');
    await pick('effort','low');
    expect(document.getElementById('opt-codex-effort-description')!.textContent).not.toContain('不支持原档位');
    dialog.remove();await flush();nativeDialog();await flush();openCodex();
    await pick('model','one');expect(model.codex).toMatchObject({model:'one',effort:'high',accessMode:'research'});
    await pick('model','two');expect(model.codex).toMatchObject({model:'two',effort:'low',accessMode:'research'});
  });

  it('supports keyboard navigation in the disclosure and returns to native tabs',async()=>{
    nativeDialog();await flush();
    const parent=document.getElementById('opt-settings-tab')!;parent.focus();
    parent.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    parent.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
    const preview=document.getElementById('opt-settings-preview-tab')!;
    expect(document.activeElement).toBe(preview);expect(preview.getAttribute('aria-selected')).toBe('true');
    preview.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
    const codex=document.getElementById('opt-settings-codex-tab')!;
    expect(document.activeElement).toBe(codex);expect(codex.getAttribute('aria-selected')).toBe('true');
    codex.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
    expect(document.activeElement).toBe(document.getElementById('editor-tab'));
    expect(document.getElementById('editor-tab')?.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('opt-settings-panel')!.hidden).toBe(true);
    panel.destroy();expect(document.getElementById('opt-settings-children')).toBeNull();
  });
});
