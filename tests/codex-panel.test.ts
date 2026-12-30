// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountCodexAssistant, type CodexPanelOptions, type CodexConversationPage } from '../src/codex/panel';
import { renderAssistantMessage, safeMathSvg } from '../src/codex/message-renderer';
import * as messageRenderer from '../src/codex/message-renderer';
import { readRenderedSelection } from '../src/codex/clipboard';
import type { QueuedPrompt } from '../src/codex/prompt-queue';
import type { CodexSettings } from '../src/codex/types';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
async function selectAnswerRange(range?: Range) {
  const selected = document.getSelection()!; selected.removeAllRanges(); if (range) selected.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); await flush();
}
function contentsRange(element: Element) { const range = document.createRange(); range.selectNodeContents(element); return range; }
const selection = { path: 'sections/example.tex', text: '\\phi = 0', from: 10, to: 18, startLine: 3, endLine: 3, before: 'Assume ', after: ' in this vacuum.' };
function nativeRail() {
  const layout = document.createElement('div'); layout.className = 'ide-redesign-inner';
  layout.innerHTML = `<nav class="ide-rail"><div class="ide-rail-tabs-nav"><div class="ide-rail-tabs-wrapper">
    <button id="ide-rail-tabs-tab-file-tree" class="ide-rail-tab-link">Files</button>
    <button id="ide-rail-tabs-tab-workbench" class="ide-rail-tab-link open-rail">AI assistant</button>
  </div></div></nav><div id="ide-redesign-sidebar-panel-workbench"><div class="ide-rail-content">Native AI assistant</div></div><div id="ide-redesign-editor-and-pdf-panel">Editor</div>`;
  const native = layout.querySelector<HTMLButtonElement>('#ide-rail-tabs-tab-workbench')!;
  native.onclick = () => native.classList.toggle('open-rail');
  document.body.append(layout); return layout;
}
describe('Codex Assistant in the Overleaf rail', () => {
  let panel: ReturnType<typeof mountCodexAssistant>;
  let settings: ReturnType<CodexPanelOptions['getSettings']>;
  let send: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    document.body.replaceChildren(); document.documentElement.lang = 'en';
    vi.stubGlobal('chrome', { runtime: { id: 'test', getURL: (path: string) => 'chrome-extension://test/' + path } });
    settings = { enabled: true }; send = vi.fn(async () => {});
    panel = mountCodexAssistant({ projectId: 'project', getSettings: () => settings, onSend: send, onCancel: vi.fn(), onNewChat: vi.fn(async () => {}) });
  });
  afterEach(() => { panel.destroy(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  function remount(extra: Partial<CodexPanelOptions>) {
    panel.destroy();
    panel = mountCodexAssistant({ projectId: 'project', getSettings: () => settings, onSend: send, onCancel: vi.fn(), onNewChat: vi.fn(async () => {}), ...extra });
  }

  it('streams visible process separately and collapses it once final output begins', async () => {
    nativeRail(); await flush(); panel.open(); panel.setBusy(true); panel.appendMessage('assistant', '');
    panel.setAssistantResponse({text:'',activity:'Checking the source.\n\nThen compare \\(x^2\\).',activityStatus:'active'});
    await new Promise(resolve => setTimeout(resolve, 120));
    const details = document.querySelector<HTMLDetailsElement>('.opt-codex-process')!;
    const process = details.querySelector<HTMLElement>('.opt-codex-process-body')!;
    const answer = document.querySelector<HTMLElement>('.opt-codex-message-body')!;
    expect(details.open).toBe(true); expect(details.hidden).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe('Thinking…');
    expect(process.textContent).toContain('Checking the source'); expect(answer.hidden).toBe(true);
    panel.setAssistantResponse({text:'The final answer.',activity:'Checking the source.',activityStatus:'completed'});
    await new Promise(resolve => setTimeout(resolve, 120));
    expect(details.open).toBe(false); expect(details.querySelector('summary')!.textContent).toBe('Completed');
    expect(answer.textContent).toBe('The final answer.'); expect(answer.textContent).not.toContain('Checking');
    details.querySelector('summary')!.click(); expect(details.open).toBe(true);
    const preservedProcess = process.firstChild;
    panel.setAssistantResponse({text:'The final answer. More detail.',activity:'Checking the source.',activityStatus:'completed'});
    panel.setBusy(false);
    expect(details.open).toBe(true); expect(process.firstChild).toBe(preservedProcess);
    expect(answer.textContent).toBe('The final answer. More detail.');
  });

  it('restores collapsed history, preserves disclosure choices during polling, and labels interruptions', async () => {
    nativeRail(); await flush(); panel.open();
    const completed = {role:'assistant' as const,messageId:'turn:assistant',text:'Answer',activity:'Visible progress',activityStatus:'completed' as const};
    panel.setMessages([completed]);
    const details = document.querySelector<HTMLDetailsElement>('.opt-codex-process')!;
    expect(details.open).toBe(false); details.querySelector('summary')!.click();
    const process = details.querySelector('.opt-codex-process-body')!.firstChild;
    panel.syncMessages([{...completed,text:'Answer updated'}]);
    expect(document.querySelector('.opt-codex-process')).toBe(details); expect(details.open).toBe(true);
    expect(details.querySelector('.opt-codex-process-body')!.firstChild).toBe(process);
    panel.setMessages([{...completed,text:'',activityStatus:'interrupted'}]);
    expect(document.querySelector('details.opt-codex-process summary')!.textContent).toBe('Stopped');
    expect(document.querySelector<HTMLDetailsElement>('details.opt-codex-process')!.open).toBe(false);
    document.documentElement.lang='zh'; panel.update();
    expect(document.querySelector('details.opt-codex-process summary')!.textContent).toBe('已停止');
    panel.syncMessages([{...completed}]);
    expect(document.querySelector('details.opt-codex-process summary')!.textContent).toBe('已完成');
  });

  it('copies only the final answer and keeps old final-only replies free of empty process rows', async () => {
    const writeText=vi.fn(async()=>{}); Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true});
    nativeRail(); await flush(); panel.open();
    panel.setMessages([{role:'assistant',text:'Final \\(x\\)',activity:'Progress that is not the answer',activityStatus:'completed'}]);
    document.querySelector<HTMLButtonElement>('.opt-codex-message-copy')!.click(); await flush();
    expect(writeText).toHaveBeenCalledWith('Final \\(x\\)');
    panel.setMessages([{role:'assistant',text:'Legacy final'}]);
    expect(document.querySelector<HTMLElement>('.opt-codex-process')!.hidden).toBe(true);
    expect(document.querySelector('.opt-codex-message-body')!.textContent).toBe('Legacy final');
  });

  it('quotes visible process and reopens its source without mixing it into the final answer', async () => {
    nativeRail(); await flush(); panel.open();
    panel.setMessages([{role:'assistant',messageId:'source',text:'Final answer',activity:'The visible source check.',activityStatus:'completed'}]);
    const details=document.querySelector<HTMLDetailsElement>('.opt-codex-process')!; details.open=true;
    await selectAnswerRange(contentsRange(details.querySelector('.opt-codex-process-body p')!));
    document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!.click();
    expect(document.querySelector('.opt-codex-answer-quote')!.textContent).toContain('The visible source check.');
    details.open=false;
    document.querySelector<HTMLButtonElement>('.opt-codex-answer-quote .opt-codex-source-button')!.click(); await flush();
    expect(details.open).toBe(true); expect(details.querySelector('.opt-codex-source-highlight')).not.toBeNull();
    expect(document.querySelector('.opt-codex-message-body')!.textContent).toBe('Final answer');
  });

  it('keeps an upward reader in place as process collapses and final tokens arrive', async () => {
    nativeRail(); await flush(); panel.open();
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!;
    let height=1400, top=0;
    Object.defineProperties(transcript,{scrollHeight:{get:()=>height},clientHeight:{get:()=>400},scrollTop:{get:()=>top,set:(value:number)=>{top=Math.max(0,Math.min(value,height-400));}}});
    panel.setMessages([{role:'assistant',text:'Earlier answer'},{role:'user',text:'Next'},{role:'assistant',text:'',activity:'Working',activityStatus:'active'}]);
    transcript.dispatchEvent(new WheelEvent('wheel',{deltaY:-20}));top=180;transcript.dispatchEvent(new Event('scroll'));
    height=1100;panel.setAssistantResponse({text:'Final answer',activity:'Working',activityStatus:'completed'});
    expect(top).toBe(180);
    panel.setAssistantResponse({text:'Final answer continues',activity:'Working',activityStatus:'completed'});
    expect(top).toBe(180);
    document.querySelector<HTMLButtonElement>('.opt-codex-latest')!.click();expect(top).toBe(700);
  });

  it('clears the quote action when polling removes its selected process message', async () => {
    nativeRail(); await flush(); panel.open();
    panel.setMessages([{role:'assistant',messageId:'source',text:'Answer',activity:'Visible progress',activityStatus:'completed'}]);
    document.querySelector<HTMLDetailsElement>('.opt-codex-process')!.open=true;
    await selectAnswerRange(contentsRange(document.querySelector('.opt-codex-process-body p')!));
    const quote=document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!;expect(quote.hidden).toBe(false);
    panel.syncMessages([]);expect(quote.hidden).toBe(true);
  });

  it('shows connection status beside send and keeps reconnect separate from the draft and submission', async () => {
    let finish!: () => void;
    const reconnect = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    remount({ onReconnect: reconnect }); nativeRail(); await flush(); panel.open(); panel.setSelection(selection);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    input.value = 'Keep my unsent question'; input.dispatchEvent(new Event('input'));
    const badge = document.querySelector<HTMLButtonElement>('.opt-codex-connection')!;
    expect(badge.type).toBe('button'); expect(badge.textContent).toBe('Codex · Not checked');
    const actionChildren = [...badge.parentElement!.children];
    expect(actionChildren.indexOf(badge)).toBeLessThan(actionChildren.indexOf(document.querySelector('.opt-codex-submit-actions')!));
    panel.setConnection({ state: 'offline', message: 'Timed out', detail: 'Account discovery timed out. Your question was not resent.' });
    badge.focus(); expect(document.querySelector('.opt-codex-tooltip')!.textContent).toContain('Account discovery timed out');
    expect(badge.getAttribute('aria-describedby')).toBe('opt-codex-tooltip');
    badge.click(); badge.click(); expect(reconnect).toHaveBeenCalledOnce();
    expect(badge.getAttribute('aria-disabled')).toBe('true');
    expect(input.disabled).toBe(false); expect(input.value).toBe('Keep my unsent question'); expect(send).not.toHaveBeenCalled();
    expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    input.value = 'A newer draft'; panel.setConnection({ state: 'connected' }); finish(); await flush();
    expect(badge.getAttribute('aria-disabled')).toBe('false'); expect(input.value).toBe('A newer draft');
    expect(badge.textContent).toBe('Codex · Local service checked'); expect(send).not.toHaveBeenCalled();
  });

  it('keeps the connection visible while replying and announces only settled state changes', async () => {
    remount({ onReconnect: vi.fn() }); nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant', 'Working');
    panel.setBusy(true); panel.setStatus('Thinking…'); panel.setConnection({ state: 'reconnecting', detail: 'Retry 1' });
    const badge = document.querySelector<HTMLButtonElement>('.opt-codex-connection')!;
    const announcement = document.querySelector<HTMLElement>('.opt-codex-connection-announcement')!;
    expect(badge.hidden).toBe(false); expect(badge.getAttribute('aria-disabled')).toBe('true');
    expect(announcement.getAttribute('aria-live')).toBe('polite'); expect(announcement.textContent).toBe('');
    expect(document.querySelector('.opt-codex-activity')!.textContent).toBe('Thinking…');
    panel.setConnection({ state: 'connected' }); expect(announcement.textContent).toBe('Codex · Local service checked');
    const settledText = announcement.firstChild;
    panel.setConnection({ state: 'connected', detail: 'A newer check' }); panel.update();
    expect(announcement.firstChild).toBe(settledText);
    panel.setConnection({ state: 'reconnecting', detail: 'Retry 2' }); expect(announcement.firstChild).toBe(settledText);
    panel.setConnection({ state: 'offline' }); expect(announcement.textContent).toBe('Codex · Disconnected');
  });

  it('resets an old provider connection and uses the new provider name and interface language', async () => {
    remount({ onReconnect: vi.fn() }); nativeRail(); await flush(); panel.open(); panel.setConnection({ state: 'connected' });
    settings.providerId = 'deepseek'; settings.providerName = 'DeepSeek'; panel.update();
    const badge = document.querySelector<HTMLButtonElement>('.opt-codex-connection')!;
    expect(badge.textContent).toBe('DeepSeek · Not checked');
    document.documentElement.lang = 'zh'; panel.update(); panel.setConnection({ state: 'auth-required' });
    expect(badge.textContent).toBe('DeepSeek · 请登录');
    expect(badge.getAttribute('aria-label')).toBe(badge.textContent);
  });
  it('describes the independent local service check without claiming desktop linkage or inference success',async()=>{
    settings.contextMode='project';remount({onReconnect:vi.fn()});nativeRail();await flush();panel.open();
    panel.setConnection({state:'connected',connectionKind:'standalone',projectReaderReady:true,checkedAt:1800000000000});
    const badge=document.querySelector<HTMLButtonElement>('.opt-codex-connection')!;
    expect(badge.textContent).toBe('Codex · Local service checked');expect(badge.dataset.tooltip).toContain('independent Codex CLI');
    expect(badge.dataset.tooltip).toContain('does not depend on the Codex desktop window');expect(badge.dataset.tooltip).toContain('did not run model inference');expect(badge.dataset.tooltip).toContain('Last checked:');
    settings.providerId='api';settings.providerName='Synthetic API';panel.update();panel.setConnection({state:'connected'});
    expect(badge.textContent).toBe('Synthetic API · Connected');expect(badge.dataset.tooltip).not.toContain('Codex CLI');
  });
  it('identifies project access in the localized connection tooltip without changing the badge or API details',async()=>{
    nativeRail();await flush();panel.open();
    const badge=document.querySelector<HTMLButtonElement>('.opt-codex-connection')!;
    expect(badge.dataset.tooltip).toContain('Access mode · Project only');
    settings.accessMode='research';panel.update();
    expect(badge.dataset.tooltip).toContain('Access mode · Research');
    expect(badge.textContent).toBe('Codex · Not checked');
    settings.activeAccessMode='project';panel.update();
    expect(badge.dataset.tooltip).toContain('Current turn · Project only\nNext turn · Research');
    settings.activeAccessMode=undefined;
    document.documentElement.lang='zh';settings.accessMode='full';panel.update();
    expect(badge.dataset.tooltip).toContain('访问模式 · 完整 Codex');
    settings.providerId='custom-api';panel.update();
    expect(badge.dataset.tooltip).not.toContain('访问模式');
  });
  it.each(['project','research','full'] as const)('rejects synthetic sends, follow-ups and queue actions with the installed runtime (%s)',async accessMode=>{
    vi.stubGlobal('chrome',{runtime:{id:'installed',getURL:(path:string)=>path,getManifest:()=>({manifest_version:3})}});
    const onQueue=vi.fn(),onSteer=vi.fn(),onSteerQueued=vi.fn(),onResumeQueue=vi.fn(),onRemoveQueued=vi.fn();
    settings.accessMode=accessMode;
    remount({onQueue,onSteer,onSteerQueued,onResumeQueue,onRemoveQueued});
    nativeRail();await flush();panel.open();
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    const button=document.querySelector<HTMLButtonElement>('[aria-label="Send"]')!;
    input.value='Injected question';input.dispatchEvent(new Event('input'));
    const attempt=()=>{
      button.click();
      input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      input.form!.requestSubmit(button);
      input.form!.dispatchEvent(new Event('submit',{cancelable:true}));
    };
    attempt();panel.setBusy(true);attempt();settings.busyMessageBehavior='steer';panel.setSteering(true);attempt();
    const prompt={question:'Genuine draft',files:[],note:'',settings:{enabled:true,model:'',effort:'',instructions:'',contextMode:'selection' as const,accessMode}};
    panel.setQueue([{id:'item',state:'queued',prompt}],true);
    document.querySelectorAll<HTMLButtonElement>('.opt-codex-queue button').forEach(control=>control.click());
    panel.setBusy(false);
    document.querySelectorAll<HTMLButtonElement>('.opt-codex-queue button').forEach(control=>control.click());
    await flush();
    for(const callback of [send,onQueue,onSteer,onSteerQueued,onResumeQueue,onRemoveQueued])expect(callback).not.toHaveBeenCalled();
  });
  it('keeps a verified draft if the page overwrites the textarea before a genuine send',async()=>{
    vi.stubGlobal('chrome',{runtime:{id:'installed',getURL:(path:string)=>path,getManifest:()=>({manifest_version:3})}});
    settings.accessMode='research';remount({});nativeRail();await flush();panel.open();
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    const button=document.querySelector<HTMLButtonElement>('[aria-label="Send"]')!;
    // jsdom cannot generate trusted user interaction, so invoke the installed
    // handler directly for these two browser-authorized actions.
    input.value='Original question';input.oninput!({isTrusted:true} as InputEvent);
    input.value='Replaced by page';input.dispatchEvent(new Event('input'));
    const click=()=>button.onclick!({isTrusted:true,preventDefault:vi.fn()} as unknown as PointerEvent);
    click();expect(send).not.toHaveBeenCalled();expect(input.value).toBe('Original question');
    click();expect(send).toHaveBeenCalledExactlyOnceWith('Original question',undefined);
  });
  it('identifies an unavailable Desktop conversation separately from the service, cache and sign-in',async()=>{
    settings.contextMode='project';remount({onReconnect:vi.fn()});nativeRail();await flush();panel.open();
    const badge=document.querySelector<HTMLButtonElement>('.opt-codex-connection')!;
    const checked={state:'connected' as const,connectionKind:'standalone' as const,projectReaderReady:true,desktopBlocked:true};
    panel.setConnection(checked);
    expect(badge.dataset.state).toBe('blocked');expect(badge.textContent).toBe('Codex · Desktop chat unavailable');
    expect(badge.dataset.tooltip).toContain('Continue there');
    expect(badge.getAttribute('aria-disabled')).toBe('false');
    expect(document.querySelector('.opt-codex-connection-announcement')!.textContent).toBe(badge.textContent);
    panel.setStatus('Newer warning');panel.setStatus('','Previous warning');
    expect(document.querySelector('.opt-codex-status')!.textContent).toBe('Newer warning');
    panel.setStatus('','Newer warning');expect(document.querySelector<HTMLElement>('.opt-codex-status')!.hidden).toBe(true);
    panel.setConnection({...checked,state:'auth-required'});expect(badge.textContent).toBe('Codex · Sign in');
    document.documentElement.lang='zh';panel.setConnection(checked);
    expect(badge.textContent).toBe('Codex · 桌面对话暂不可用');expect(badge.dataset.tooltip).toContain('此对话正被占用');
    panel.setCacheNotice('error');panel.setConnection({...checked,desktopBlocked:false});
    expect(badge.textContent).toBe('Codex · 项目同步失败');
    panel.setCacheNotice(null);panel.setConnection(checked);settings.providerId='api';settings.providerName='Other';panel.update();
    expect(badge.textContent).toBe('Other · 未检查');expect(badge.dataset.tooltip).not.toContain('桌面');
    expect(send).not.toHaveBeenCalled();
  });
  it('keeps project synchronization visibly blocked after dismissal or later successful connection checks',async()=>{
    settings.contextMode='project';remount({onReconnect:vi.fn()});nativeRail();await flush();panel.open();panel.setSelection(selection);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;input.value='Preserve this draft';
    const healthy={state:'connected' as const,connectionKind:'standalone' as const,projectReaderReady:true};panel.setConnection(healthy);panel.setCacheNotice('error');
    const badge=document.querySelector<HTMLButtonElement>('.opt-codex-connection')!;
    expect(badge.dataset.state).toBe('blocked');expect(badge.textContent).toBe('Codex · Project sync failed');
    document.querySelector<HTMLButtonElement>('.opt-codex-cache-dismiss')!.click();panel.setConnection({...healthy,checkedAt:1800000000000});
    expect(document.querySelector<HTMLElement>('.opt-codex-cache-notice')!.hidden).toBe(true);expect(badge.dataset.state).toBe('blocked');
    expect(document.querySelector('.opt-codex-connection-announcement')!.textContent).toBe('Codex · Project sync failed');
    expect(input.disabled).toBe(false);expect(input.value).toBe('Preserve this draft');expect(send).not.toHaveBeenCalled();
    settings.contextMode='selection';panel.update();expect(badge.dataset.state).toBe('connected');
    settings.contextMode='project';panel.update();expect(badge.dataset.state).toBe('blocked');
    panel.setCacheNotice(null);expect(badge.dataset.state).toBe('connected');
  });
  it.each([false,undefined])('blocks unverified project reading (%s) while keeping Normal context available',async projectReaderReady=>{
    settings.contextMode='project';nativeRail();await flush();panel.open();panel.setConnection({state:'connected',connectionKind:'standalone',projectReaderReady,readerError:projectReaderReady===false?'Missing manuscript tools':undefined});
    const badge=document.querySelector<HTMLElement>('.opt-codex-connection')!;
    expect(badge.dataset.state).toBe('blocked');expect(badge.textContent).toContain(projectReaderReady===false?'Project reader unavailable':'Project reader not verified');
    settings.contextMode='selection';panel.update();expect(badge.dataset.state).toBe('connected');expect(document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!.disabled).toBe(false);
    settings.contextMode='project';panel.update();panel.setConnection({state:'connected',connectionKind:'standalone',projectReaderReady:true});expect(badge.dataset.state).toBe('connected');
  });

  it('reports reconnect failures without submitting or replacing the draft and ignores completion after disposal', async () => {
    let reject!: (error: Error) => void;
    const reconnect = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
    remount({ onReconnect: reconnect }); nativeRail(); await flush(); panel.open();
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!; input.value = 'Preserve me';
    const badge = document.querySelector<HTMLButtonElement>('.opt-codex-connection')!; badge.click(); reject(new Error('Service unavailable')); await flush();
    expect(badge.textContent).toBe('Codex · Disconnected'); expect(badge.dataset.tooltip).toContain('Service unavailable');
    expect(input.value).toBe('Preserve me'); expect(send).not.toHaveBeenCalled();
    badge.click(); const priorText = badge.textContent; panel.destroy(); reject(new Error('Late failure')); await flush();
    expect(badge.textContent).toBe(priorText); expect(document.querySelector('#opt-codex-panel')).toBeNull();
  });

  it('does not apply a late reconnect failure to a newly selected provider', async () => {
    let reject!: (error: Error) => void;
    remount({ onReconnect: () => new Promise<void>((_, fail) => { reject = fail; }) }); nativeRail(); await flush(); panel.open();
    document.querySelector<HTMLButtonElement>('.opt-codex-connection')!.click();
    settings.providerId = 'other'; settings.providerName = 'Other API'; panel.update(); panel.setConnection({ state: 'connected' });
    reject(new Error('Old provider timeout')); await flush();
    expect(document.querySelector('.opt-codex-connection')!.textContent).toBe('Other API · Connected');
  });

  it('queues a follow-up without stopping or replacing the current answer and retains a new draft',async()=>{
    let accept!:()=>void;const queue=vi.fn(()=>new Promise<void>(resolve=>{accept=resolve;})),cancel=vi.fn();remount({onQueue:queue,onCancel:cancel});nativeRail();await flush();panel.open();panel.appendMessage('assistant','Existing streamed answer');panel.setBusy(true);panel.setSelection(selection);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;input.value='Follow-up';input.dispatchEvent(new Event('input'));
    const submit=document.querySelector<HTMLButtonElement>('[aria-label="Queue"]')!;expect(submit.type).toBe('submit');expect(submit.hidden).toBe(false);submit.click();submit.click();input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));expect(queue).toHaveBeenCalledExactlyOnceWith('Follow-up',selection,undefined);expect(input.value).toBe('Follow-up');
    expect(document.querySelector('.opt-codex-followup-actions')).toBeNull();
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Stop generating"]')!.disabled).toBe(false);input.value='Another draft';accept();await flush();
    expect(input.value).toBe('Another draft');expect(cancel).not.toHaveBeenCalled();expect(document.querySelector('.opt-codex-message-body')!.textContent).toContain('Existing streamed answer');
  });
  it('separates an interrupted enqueue and its source from the next draft',async()=>{
    let reject!:(e:Error)=>void;
    const queue=vi.fn(()=>new Promise<void>((_,fail)=>{reject=fail;}));
    remount({onQueue:queue});nativeRail();await flush();panel.open();panel.setBusy(true);panel.setSelection(selection);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    input.value='Original';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    input.value='New';reject(new Error('Storage unavailable'));await flush();
    expect(input.value).toBe('New');
    expect(document.querySelector<HTMLElement>('.opt-codex-selection')!.hidden).toBe(true);
    document.querySelector<HTMLButtonElement>('.opt-codex-recovery .opt-codex-sync-now')!.click();
    expect(input.value).toBe('Original');expect(document.querySelector<HTMLElement>('.opt-codex-selection')!.hidden).toBe(false);
    expect(queue).toHaveBeenCalledOnce();
  });
  it('keeps a failed enqueue draft and selected passage, and enables steering only with capability',async()=>{
    settings.busyMessageBehavior='steer';const queue=vi.fn(async()=>{throw new Error('Storage unavailable');}),steer=vi.fn(async()=>{});remount({onQueue:queue,onSteer:steer});nativeRail();await flush();panel.open();panel.setBusy(true);panel.setSelection(selection);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;input.value='Question';input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await flush();expect(input.value).toBe('Question');expect(document.querySelector<HTMLElement>('.opt-codex-selection')!.hidden).toBe(false);
    expect(queue).toHaveBeenCalledExactlyOnceWith('Question',selection,undefined);expect(steer).not.toHaveBeenCalled();
    panel.setSteering(true);document.querySelector<HTMLButtonElement>('[aria-label="Steer now"]')!.click();await flush();expect(steer).toHaveBeenCalledExactlyOnceWith('Question',selection,undefined);expect(input.value).toBe('');
  });
  it('uses the saved preference for Enter and leaves IME confirmation and Shift+Enter unsent',async()=>{
    const queue=vi.fn(async()=>{}),steer=vi.fn(async()=>{});remount({onQueue:queue,onSteer:steer});nativeRail();await flush();panel.open();panel.setBusy(true);panel.setSteering(true);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;input.value='正在转换';
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true}));
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',shiftKey:true,bubbles:true}));expect(queue).not.toHaveBeenCalled();expect(steer).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await flush();expect(queue).toHaveBeenCalledWith('正在转换',undefined,undefined);
    settings.busyMessageBehavior='steer';panel.update();input.value='Clarify the proof';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await flush();expect(steer).toHaveBeenCalledWith('Clarify the proof',undefined,undefined);
    panel.setBusy(false);input.value='Next turn';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await flush();expect(send).toHaveBeenCalledExactlyOnceWith('Next turn',undefined);
  });
  it('queues instead of steering for remote activity and API connections, and blocks unknown sync',async()=>{
    settings.busyMessageBehavior='steer';const queue=vi.fn(async()=>{}),steer=vi.fn(async()=>{});remount({onQueue:queue,onSteer:steer});nativeRail();await flush();panel.open();panel.setRemoteState('active');panel.setSteering(true);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;input.value='Remote follow-up';input.dispatchEvent(new Event('input'));document.querySelector<HTMLButtonElement>('[aria-label="Queue"]')!.click();await flush();
    expect(queue).toHaveBeenCalledWith('Remote follow-up',undefined,undefined);expect(steer).not.toHaveBeenCalled();
    panel.setRemoteState('idle');panel.setBusy(true);settings.providerId='custom-api';panel.update();input.value='API follow-up';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await flush();expect(queue).toHaveBeenCalledWith('API follow-up',undefined,undefined);expect(steer).not.toHaveBeenCalled();
    panel.setBusy(false);panel.setRemoteState('unknown');input.value='Keep this draft';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await flush();expect(queue).toHaveBeenCalledTimes(2);expect(input.value).toBe('Keep this draft');
  });
  it('promotes a queued item by id without changing the current draft, and prevents duplicate promotion',async()=>{
    let finish!:()=>void;const promote=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve;}));remount({onQueue:vi.fn(async()=>{}),onSteerQueued:promote});nativeRail();await flush();panel.open();
    const item:QueuedPrompt={id:'queued-one',state:'queued',prompt:{question:'Captured follow-up',selection,files:[],note:'',settings:{enabled:true,model:'',effort:'',instructions:'',contextMode:'selection'}}};
    panel.setQueue([item]);panel.setBusy(true);
    const promoteButton=()=>document.querySelector<HTMLButtonElement>('.opt-codex-queue-steer')!;expect(promoteButton().disabled).toBe(true);panel.setSteering(true);expect(promoteButton().disabled).toBe(false);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;input.value='Unsent draft';panel.setSelection({...selection,text:'New selection'});
    const oldButton=promoteButton();oldButton.click();oldButton.click();expect(promote).toHaveBeenCalledExactlyOnceWith('queued-one');expect(promoteButton().disabled).toBe(true);expect(document.querySelector<HTMLButtonElement>('.opt-codex-queued-controls button:nth-child(2)')!.disabled).toBe(true);
    panel.setQueue([]);finish();await flush();expect(input.value).toBe('Unsent draft');expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe('New selection');
  });
  it('never promotes sending or failed rows and retains a rejected promotion for review',async()=>{
    const promote=vi.fn(async()=>{throw new Error('Turn ended');});remount({onQueue:vi.fn(async()=>{}),onSteerQueued:promote});nativeRail();await flush();panel.open();panel.setBusy(true);panel.setSteering(true);
    const prompt={question:'Queued question',files:[],note:'',settings:{enabled:true,model:'',effort:'',instructions:'',contextMode:'selection' as const}};
    panel.setQueue([{id:'failed',state:'failed',prompt},{id:'sending',state:'sending',prompt},{id:'ready',state:'queued',prompt}]);
    const buttons=[...document.querySelectorAll<HTMLButtonElement>('.opt-codex-queue-steer')];expect(buttons.map(x=>x.disabled)).toEqual([true,true,false]);buttons[2].click();await flush();expect(promote).toHaveBeenCalledExactlyOnceWith('ready');expect(document.querySelectorAll('.opt-codex-queued-item')).toHaveLength(3);
    panel.setSteering(false);expect([...document.querySelectorAll<HTMLButtonElement>('.opt-codex-queue-steer')].every(x=>x.disabled)).toBe(true);
  });
  it('collapses long user messages while preserving full text and offers an accessible expansion',async()=>{
    nativeRail();await flush();panel.open();const content='Long user context. '.repeat(100);panel.appendMessage('user',content);panel.appendMessage('assistant','Assistant answer remains fully visible');await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));await flush();
    const body=document.querySelector<HTMLElement>('.opt-codex-message[data-role=user] .opt-codex-message-body')!,expand=document.querySelector<HTMLButtonElement>('.opt-codex-user-expand')!;
    expect(body.textContent).toBe(content);expect(body.dataset.expanded).toBe('false');expect(expand.hidden).toBe(false);expect(expand.getAttribute('aria-controls')).toBe(body.id);
    expand.click();expect(body.dataset.expanded).toBe('true');expect(expand.getAttribute('aria-expanded')).toBe('true');expect(expand.textContent).toBe('Show less');expand.click();expect(body.dataset.expanded).toBe('false');
    expect(document.querySelector('.opt-codex-message[data-role=assistant] .opt-codex-message-body')!.hasAttribute('data-expanded')).toBe(false);
  });
  it('waits for the native rail, inserts below AI, and reserves real layout space', async () => {
    expect(document.getElementById('opt-codex-tab')).toBeNull();
    const layout = nativeRail(); await flush();
    const button = document.getElementById('opt-codex-tab')!;
    expect(layout.querySelector('#ide-rail-tabs-tab-workbench')!.nextElementSibling).toBe(button);
    button.click();
    const aside = document.getElementById('opt-codex-panel')!;
    expect(layout.querySelector('nav')!.nextElementSibling).toBe(aside);
    expect(aside.parentElement).toBe(layout);
    expect(aside.hidden).toBe(false);
    expect(layout.querySelector('#ide-rail-tabs-tab-workbench')!.classList.contains('open-rail')).toBe(false);
    expect(button.getAttribute('aria-selected')).toBe('true');
    (layout.querySelector('#ide-rail-tabs-tab-file-tree') as HTMLButtonElement).click();
    expect(aside.hidden).toBe(true);
    expect(layout.querySelector('#ide-redesign-editor-and-pdf-panel')!.textContent).toBe('Editor');
  });

  it('captures exact selection across focus loss and sends once on Enter', async () => {
    nativeRail(); await flush(); panel.open();
    panel.setSelection(selection); panel.setSelection(undefined);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;
    input.focus(); input.value = 'Why is this zero?'; input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(send).toHaveBeenCalledExactlyOnceWith('Why is this zero?', selection);
    expect(input.value).toBe('');
    expect(document.querySelector<HTMLElement>('.opt-codex-selection')!.hidden).toBe(true);
    await flush();
  });

  it('can explicitly clear a stale selection when its source is no longer valid', async () => {
    nativeRail(); await flush(); panel.setSelection(selection); panel.clearSelection();
    expect(document.querySelector<HTMLElement>('.opt-codex-selection')!.hidden).toBe(true);
  });

  it('keeps a new draft when an outstanding send finishes', async () => {
    let finish!: () => void; send.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    nativeRail(); await flush(); panel.open();
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;
    input.value = 'First question'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.value = 'Next question'; panel.setStatus('Connected'); panel.setBusy(true);
    finish(); await flush();
    expect(input.value).toBe('Next question');
  });

  it('restores a failed question and selection without erasing a new draft', async () => {
    send.mockRejectedValue(new Error('Connection unavailable'));
    nativeRail(); await flush(); panel.setSelection(selection); panel.open();
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;
    input.value = 'Question'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush();
    expect(input.value).toBe('Question');
    expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    expect(document.querySelector('.opt-codex-status')!.textContent).toBe('Connection unavailable');
  });

  it('does not send IME or Shift+Enter and supports an explicit removed reference', async () => {
    nativeRail(); await flush(); panel.open(); panel.setSelection(selection);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Question';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }));
    expect(send).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>('[aria-label="Remove selected passage"]')!.click();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(send).toHaveBeenCalledExactlyOnceWith('Question', undefined);
  });

  it('streams into one assistant message and retains the composer', async () => {
    nativeRail(); await flush(); panel.open(); panel.appendMessage('user', 'Explain this'); panel.setBusy(true);
    panel.setAssistantText('First'); panel.setAssistantText('First paragraph'); panel.setAssistantText('First paragraph.\n\n**Second** paragraph.');
    panel.setBusy(false);
    expect(document.querySelectorAll('[data-role="assistant"]')).toHaveLength(1);
    expect(document.querySelector('[data-role="assistant"] strong')!.textContent).toBe('Second');
    expect(document.querySelectorAll('#opt-codex-panel textarea')).toHaveLength(1);
  });

  it('follows site locale and keeps text while controls change', async () => {
    nativeRail(); await flush(); panel.open(); const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;
    input.value = 'Draft'; document.documentElement.lang = 'zh-CN'; await flush();
    expect(input.placeholder).toBe('向 Codex 提问…'); expect(input.value).toBe('Draft');
    expect(document.querySelector('[aria-label="新建对话"]')).not.toBeNull();
  });


  it('shows actual hover and keyboard tooltips for rail and icon controls', async () => {
    nativeRail(); await flush(); panel.open();
    const newConversation = document.querySelector<HTMLButtonElement>('[aria-label="New conversation"]')!;
    newConversation.focus();
    expect(document.querySelector<HTMLElement>('[role=tooltip]')!.hidden).toBe(false);
    expect(document.querySelector('[role=tooltip]')!.textContent).toBe('New conversation');
    expect(newConversation.getAttribute('aria-describedby')).toBe('opt-codex-tooltip');
    newConversation.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}));
    expect(document.querySelector<HTMLElement>('[role=tooltip]')!.hidden).toBe(true);
    vi.useFakeTimers();
    const rail = document.querySelector<HTMLElement>('#opt-codex-tab')!;
    rail.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(251);
    expect(document.querySelector('[role=tooltip]')!.textContent).toBe('Codex Assistant');
    expect(document.querySelector<HTMLElement>('[role=tooltip]')!.hidden).toBe(false);
    rail.dispatchEvent(new Event('pointerleave'));
    expect(document.querySelector<HTMLElement>('[role=tooltip]')!.hidden).toBe(true);
  });

  it('places thinking next to the active Codex label and not below the draft', async () => {
    nativeRail(); await flush(); panel.open();
    panel.appendMessage('assistant', 'Earlier reply'); panel.appendMessage('user', 'Next question'); panel.appendMessage('assistant', '');
    panel.setBusy(true); panel.setStatus('Codex is thinking…');
    const active = document.querySelectorAll<HTMLElement>('.opt-codex-activity');
    expect(active[0].hidden).toBe(true); expect(active[2].hidden).toBe(false);
    expect(active[2].textContent).toBe('Codex is thinking…');
    expect(active[2].parentElement!.querySelector('.opt-codex-role-name')!.textContent).toBe('Codex');
    expect(document.querySelector<HTMLElement>('.opt-codex-status')!.hidden).toBe(true);
    panel.setBusy(false); expect(active[2].hidden).toBe(true);
  });

  it('keeps history operations disabled without presenting them as cancellable generation', async () => {
    const cancel = vi.fn(); remount({ onCancel: cancel }); nativeRail(); await flush(); panel.open();
    panel.appendMessage('assistant', 'Previous answer'); panel.setSelection(selection);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Draft';
    panel.setBusy(true, 'history');
    expect(document.querySelector<HTMLElement>('.opt-codex-activity')!.hidden).toBe(true);
    expect(document.querySelector('[aria-label="Stop generating"]:not([hidden])')).toBeNull();
    const button = document.querySelector<HTMLButtonElement>('[aria-label="Send"]')!; expect(button.disabled).toBe(true); button.click();
    expect(cancel).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Remove selected passage"]')!.disabled).toBe(true);
    panel.setBusy(false); expect(button.disabled).toBe(false);
    panel.setBusy(true); expect(document.querySelector('[aria-label="Stop generating"]')).not.toBeNull();
    expect(document.querySelector<HTMLElement>('.opt-codex-activity')!.hidden).toBe(false);
  });

  it('ignores repeated empty manuscript selections while reading history', async () => {
    nativeRail(); await flush(); panel.open();
    panel.setMessages(Array.from({ length: 32 }, (_, i) => ({ role: 'assistant', text: 'Earlier reply ' + i })));
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!;
    transcript.dispatchEvent(new WheelEvent('wheel', { deltaY: -60 }));
    const paragraph = transcript.querySelector('p:not(.opt-codex-empty)')!;
    const measure = vi.spyOn(paragraph, 'getBoundingClientRect');
    const role = transcript.querySelector('.opt-codex-role-name')!;
    const originalRoleText = role.firstChild;
    for (let i = 0; i < 20; i++) panel.clearSelection();
    // The history poll can finish during typing without bringing new messages.
    panel.setRemoteState('idle');
    panel.setHistoryPaging({ hasOlder: false });
    expect(measure).not.toHaveBeenCalled();
    expect(role.firstChild).toBe(originalRoleText);
  });

  it('updates the draft reference locally and sends the latest occurrence and surrounding text', async () => {
    nativeRail(); await flush(); panel.open();
    panel.appendMessage('assistant', 'Earlier reply');
    const role = document.querySelector('.opt-codex-role-name')!;
    const originalRoleText = role.firstChild;
    panel.setSelection(selection);
    const moved = { ...selection, from: 41, to: 49, before: 'Second occurrence: ', after: '.' };
    panel.setSelection(moved);
    expect(role.firstChild).toBe(originalRoleText);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    input.focus();
    input.value = 'Explain this occurrence';
    input.form!.requestSubmit();
    expect(send).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    expect(send).toHaveBeenCalledExactlyOnceWith('Explain this occurrence', moved);
  });

  it('keeps exact sent selection in the message and expands both draft and history quotes', async () => {
    nativeRail(); await flush(); panel.open(); panel.setSelection(selection);
    const expand = document.querySelector<HTMLButtonElement>('.opt-codex-selection-label')!;
    expand.click(); expect(expand.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    panel.appendMessage('user', 'Explain this', selection); panel.clearSelection();
    const quote = document.querySelector<HTMLDetailsElement>('.opt-codex-message-selection')!;
    expect(quote.querySelector('.opt-codex-quote-full')!.textContent).toBe(selection.text);
    expect(quote.querySelector('summary')!.textContent).toContain('sections/example.tex · 3');
    quote.open = true; panel.setStatus('Connected');
    expect(quote.open).toBe(true);
    panel.setMessages([{role:'user',text:'Restored question',selection}]);
    expect(document.querySelector('.opt-codex-quote-full')!.textContent).toBe(selection.text);
  });

  it('does not pull a reader down after a small upward scroll, and resumes only on request', async () => {
    nativeRail(); await flush(); panel.open();
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!;
    let height = 1000, top = 0;
    Object.defineProperties(transcript, {
      scrollHeight: {get: () => height}, clientHeight: {get: () => 400},
      scrollTop: {get: () => top, set: (value: number) => { top = Math.max(0, Math.min(value, height - 400)); }},
    });
    panel.appendMessage('assistant', 'A long answer');
    expect(top).toBe(600);
    transcript.dispatchEvent(new WheelEvent('wheel', {deltaY:-20})); top = 580; transcript.dispatchEvent(new Event('scroll'));
    height = 1100; panel.setAssistantText('A long answer with more output');
    expect(top).toBe(580);
    const latest = document.querySelector<HTMLButtonElement>('.opt-codex-latest')!;
    expect(latest.hidden).toBe(false);
    height = 1150; panel.setAssistantText('A long answer with more output and another sentence');
    expect(top).toBe(580);
    latest.click(); expect(top).toBe(750); expect(latest.hidden).toBe(true);
    height = 1200; panel.setAssistantText('A long answer with more output and another sentence. Done.');
    expect(top).toBe(800);
  });

  it('streams and hydrates a reply below the reading position without measuring or rewriting older replies', async () => {
    nativeRail(); await flush(); panel.open();
    const renderer = vi.spyOn(messageRenderer, 'renderAssistantMessage');
    panel.setMessages(Array.from({ length: 32 }, (_, i) => ({ role: 'assistant', text: 'Earlier reply ' + i })));
    panel.setBusy(true); panel.appendMessage('assistant', '');
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!;
    const active = transcript.querySelector<HTMLElement>('article:last-child')!;
    const copy = active.querySelector<HTMLButtonElement>('.opt-codex-message-copy')!;
    const role = transcript.querySelector<HTMLElement>('.opt-codex-role-name')!;
    const previousLabel = role.firstChild;
    vi.spyOn(transcript, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 400));
    vi.spyOn(active, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 1200, 300, 80));
    const historyMeasurement = vi.spyOn(transcript.querySelector('.opt-codex-message-body p')!, 'getBoundingClientRect');
    transcript.scrollTop = 280; transcript.dispatchEvent(new Event('scroll'));
    transcript.dispatchEvent(new WheelEvent('wheel', { deltaY: -80 }));
    expect(copy.disabled).toBe(true);

    panel.setAssistantResponse({ text: 'The answer', activity: 'Reading', activityStatus: 'completed' });
    await vi.waitFor(() => expect(active.querySelector('.opt-codex-message-body')!.textContent).toBe('The answer'));
    for (const [target, , options] of renderer.mock.calls) {
      if (active.contains(target)) options!.onLayout!(() => {});
    }
    expect(historyMeasurement).not.toHaveBeenCalled();
    expect(role.firstChild).toBe(previousLabel);
    expect(copy.disabled).toBe(false);
    expect(transcript.scrollTop).toBe(280);
    expect(document.querySelector<HTMLButtonElement>('.opt-codex-latest')!.hidden).toBe(false);
  });

  it('preserves a visible text anchor when asynchronous math above it gains height', async () => {
    nativeRail(); await flush(); panel.open();
    const spy = vi.spyOn(messageRenderer, 'renderAssistantMessage');
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!;
    let height = 1000, top = 0, blockTop = 20;
    Object.defineProperties(transcript, {scrollHeight:{get:()=>height},clientHeight:{get:()=>400},scrollTop:{get:()=>top,set:(v:number)=>{top=v;}}});
    vi.spyOn(transcript,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,300,400));
    panel.appendMessage('assistant','Visible paragraph');
    const paragraph = document.querySelector<HTMLElement>('.opt-codex-message-body p')!;
    vi.spyOn(paragraph,'getBoundingClientRect').mockImplementation(()=>new DOMRect(0,blockTop,300,40));
    transcript.dispatchEvent(new WheelEvent('wheel',{deltaY:-50})); top=450; transcript.dispatchEvent(new Event('scroll'));
    const onLayout = spy.mock.calls.at(-1)![2]!.onLayout!;
    onLayout(()=>{height+=60;blockTop+=60;});
    expect(top).toBe(510);
    expect(document.querySelector<HTMLButtonElement>('.opt-codex-latest')!.hidden).toBe(false);
  });


  it('anchors the visible paragraph inside a tall list item when an earlier formula grows', async () => {
    nativeRail(); await flush(); panel.open();
    const spy = vi.spyOn(messageRenderer, 'renderAssistantMessage');
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!;
    let top = 0, visibleTop = 20, height = 1000;
    Object.defineProperties(transcript, {scrollHeight:{get:()=>height},clientHeight:{get:()=>400},scrollTop:{get:()=>top,set:(v:number)=>{top=v;}}});
    vi.spyOn(transcript,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,300,400));
    panel.appendMessage('assistant','- Earlier formula.\n\n  Paragraph being read.');
    const item = document.querySelector<HTMLElement>('.opt-codex-message-body li')!;
    const paragraphs = item.querySelectorAll<HTMLElement>('p');
    expect(paragraphs).toHaveLength(2);
    // The enclosing li and its long first paragraph both start above the
    // viewport, while the paragraph being read moves when math above grows.
    vi.spyOn(item,'getBoundingClientRect').mockReturnValue(new DOMRect(0,-300,300,800));
    vi.spyOn(paragraphs[0],'getBoundingClientRect').mockReturnValue(new DOMRect(0,-300,300,340));
    vi.spyOn(paragraphs[1],'getBoundingClientRect').mockImplementation(()=>new DOMRect(0,visibleTop,300,80));
    transcript.dispatchEvent(new WheelEvent('wheel',{deltaY:-50})); top=450; transcript.dispatchEvent(new Event('scroll'));
    spy.mock.calls.at(-1)![2]!.onLayout!(()=>{height+=70;visibleTop+=70;});
    expect(top).toBe(520);
    expect(document.querySelector<HTMLButtonElement>('.opt-codex-latest')!.hidden).toBe(false);
  });

  it('isolates drafts and both references by source and conversation while preserving in-progress first turns',async()=>{
    nativeRail(); await flush(); panel.open();
    const field=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    panel.setSelection(selection); panel.setConversation('A');
    panel.setMessages([{role:'assistant',text:'Saved reply',messageId:'answer-1'}]);
    await selectAnswerRange(contentsRange(document.querySelector('[data-role=assistant] p')!));
    document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!.click();
    field.value='Draft A';field.dispatchEvent(new Event('input'));
    panel.setConversation('B');panel.setMessages([]);
    expect(field.value).toBe('');expect(document.querySelectorAll('.opt-codex-selection:not([hidden])')).toHaveLength(0);
    field.value='Draft B';field.dispatchEvent(new Event('input'));
    settings.providerId='other';panel.setConversation(undefined);panel.setConversation('A');
    expect(field.value).toBe('');
    settings.providerId=undefined;panel.setConversation(undefined);panel.setConversation('A');
    expect(field.value).toBe('Draft A');expect(document.querySelectorAll('.opt-codex-selection:not([hidden])')).toHaveLength(2);
    field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await flush();
    expect(send).toHaveBeenCalledExactlyOnceWith('Draft A',selection,{text:'Saved reply',messageId:'answer-1'});
    panel.setConversation('B');expect(field.value).toBe('Draft B');
    panel.setConversation();field.value='Follow-up';field.dispatchEvent(new Event('input'));
    panel.setConversation('C',undefined,true);expect(field.value).toBe('Follow-up');
    panel.setConversation('A');expect(field.value).toBe('');
    panel.setConversation('C');expect(field.value).toBe('Follow-up');
  });

  it('edits in place, preserves composer and supports escape, retry and save during generation',async()=>{
    const editing=vi.fn(()=>true),save=vi.fn().mockRejectedValueOnce(new Error('Save failed')).mockResolvedValue(undefined);
    remount({onQueueEditing:editing,onEditQueued:save});nativeRail();await flush();panel.open();
    const prompt={question:'First in line',selection,files:[],note:'',settings:{enabled:true,model:'',effort:'',instructions:'',contextMode:'selection' as const}};
    panel.setQueue([{id:'one',state:'queued',prompt}]);panel.setBusy(true);
    const field=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;field.value='Independent draft';panel.setSelection(selection);
    const edit=()=>document.querySelector<HTMLButtonElement>('.opt-codex-queued-controls button')!.click();
    const editor=()=>document.querySelector<HTMLTextAreaElement>('.opt-codex-queue-question')!;
    const commit=()=>document.querySelector<HTMLButtonElement>('.opt-codex-queued-controls button:last-child')!.click();
    edit();expect(editor().value).toBe('First in line');
    editor().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',keyCode:229}));expect(editor()).not.toBeNull();
    editor().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));expect(editor()).toBeNull();
    expect(save).not.toHaveBeenCalled();edit();
    editor().value='Amended';editor().dispatchEvent(new Event('input'));panel.setBusy(false);
    commit();await flush();expect(editor().value).toBe('Amended');
    commit();await flush();expect(editor()).toBeNull();
    expect(editing.mock.calls).toEqual([['one'],[],['one'],[]]);expect(save).toHaveBeenLastCalledWith('one','Amended');
    expect(field.value).toBe('Independent draft');expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    expect(send).not.toHaveBeenCalled();
  });

  it('searches local aliases, notes and message matches and previews a different thread while streaming',async()=>{
    const select=vi.fn(),read=vi.fn(async()=>({messages:[{role:'assistant' as const,text:'Read-only answer'}]}));
    const metadata={read:async()=>new Map([['a',{title:'Renamed'},],['b',{note:'Useful note'}]]),write:vi.fn(),subscribe:()=>()=>{}};
    remount({onListConversations:async(_cursor,query)=>({conversations:[
      {id:'a',title:'A',updatedAt:1,current:true},{id:'b',title:'B',updatedAt:2},
      {id:'c',title:'C',updatedAt:3,...(query==='text'?{matchSnippet:'Matching text'}:{})}
    ]}),getConversationMetadata:()=>metadata,onReadConversation:read,onSelectConversation:select});
    nativeRail();await flush();panel.open();panel.setConversation('a');panel.appendMessage('assistant','Generating');panel.setBusy(true);
    const open=document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!;
    expect(open.disabled).toBe(false);open.click();await flush();
    expect(document.querySelector('.opt-codex-history-actions')).toBeNull();
    const search=document.querySelector<HTMLInputElement>('.opt-codex-history-search')!;
    search.value='正在转换';search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229}));await flush();
    expect(document.querySelectorAll('.opt-codex-conversation')).toHaveLength(3);
    for(const [query,title] of [['NAME','Renamed'],['note','B'],['text','C']]){
      search.value=query;search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));await flush();
      expect(document.querySelectorAll('.opt-codex-conversation')).toHaveLength(1);
      expect(document.querySelector('.opt-codex-conversation-title')!.textContent).toBe(title);
    }
    expect(document.querySelector('.opt-codex-history-match')!.textContent).toBe('Matching text');
    document.querySelector<HTMLButtonElement>('.opt-codex-conversation-select')!.click();await flush();
    expect(read).toHaveBeenCalledWith('c',undefined);expect(select).not.toHaveBeenCalled();
    expect(document.querySelector('.opt-codex-history-preview')!.textContent).toContain('Read-only answer');
    panel.setAssistantText('Finished');panel.setBusy(false);
    expect(document.querySelector('.opt-codex-history-preview')!.textContent).toContain('Read-only answer');
    document.querySelector<HTMLButtonElement>('.opt-codex-history-preview button')!.click();
    expect(search.value).toBe('text');
    document.querySelector<HTMLButtonElement>('[aria-label="Back to conversation"]')!.click();
    expect(document.querySelector('.opt-codex-message-body')!.textContent).toBe('Finished');
    expect(select).not.toHaveBeenCalled();
  });

  async function chooseHistoryHit(query = 'needle') {
    document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!.click(); await flush();
    const search = document.querySelector<HTMLInputElement>('.opt-codex-history-search')!;
    search.value = query; search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); await flush();
    expect(document.querySelector('.opt-codex-history-match mark')!.textContent?.toLowerCase()).toBe(query.toLowerCase());
    document.querySelector<HTMLButtonElement>('.opt-codex-conversation-select')!.click(); await flush();
  }

  function resultList(current = false) {
    return async (_cursor?: string, query?: string) => ({ conversations: [
      { id: 'result', title: 'Derivation', updatedAt: 1, current, matchSnippet: query ? '…my Needle here…' : undefined }
    ] });
  }

  it('loads pages up to a body hit, expands a long question and stops following the end', async () => {
    const select = vi.fn(async () => {
      panel.setMessages([{ role: 'assistant', text: 'Recent' }]); panel.setHistoryPaging({ hasOlder: true });
    });
    const load = vi.fn(async () => {
      const hit = load.mock.calls.length === 2;
      panel.prependMessages([{ role: 'user', text: hit ? 'x'.repeat(300) + 'my Needle here' : 'Older' }]);
    });
    remount({ onListConversations: resultList(), onSelectConversation: select, onLoadOlderMessages: load });
    nativeRail(); await flush(); panel.open();
    await chooseHistoryHit();
    expect(select).toHaveBeenCalledExactlyOnceWith('result');
    expect(load.mock.calls).toEqual([['search'], ['search']]);
    const body = document.querySelector<HTMLElement>('.opt-codex-history-hit')!;
    expect(body.dataset.expanded).toBe('true');
    expect(body.textContent).toContain('Needle');
    expect(document.querySelector<HTMLButtonElement>('.opt-codex-latest')!.hidden).toBe(false);
    expect(document.getSelection()?.toString()).toBe('');
    panel.setMessages([{role: 'assistant', text:'Changed'}]);
    expect(body.classList.contains('opt-codex-history-hit')).toBe(false);
  });

  it('uses the newest matching answer and highlights the paragraph without altering Markdown', async () => {
    settings.providerId = 'external';
    const load = vi.fn();
    remount({ onListConversations: resultList(true), onLoadOlderMessages: load, onSelectConversation: async () => {
      panel.setMessages([{role:'user', text:'needle'}, {role:'assistant', text:'First.\n\nThe **Needle** here.'}]);
      panel.setHistoryPaging({hasOlder:true});
    }});
    nativeRail(); await flush(); panel.open();
    await chooseHistoryHit('NEEDLE');
    expect(load).not.toHaveBeenCalled();
    expect(document.querySelector('p.opt-codex-history-hit strong')!.textContent).toBe('Needle');
    expect(document.querySelector('.opt-codex-message-body mark')).toBeNull();
  });

  it('uses local read-only pagination when the current conversation is still generating', async () => {
    const select = vi.fn(), read = vi.fn(async (_id: string, cursor?: string) => cursor
      ? {messages: [{role:'assistant' as const, text:'My Needle here.'}]}
      : {messages: [{role:'user' as const, text:'Recent'}], nextCursor:'older'});
    remount({ onListConversations: resultList(true), onSelectConversation:select, onReadConversation: read });
    nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant','Still working'); panel.setBusy(true);
    await chooseHistoryHit();
    expect(select).not.toHaveBeenCalled();
    expect(read.mock.calls).toEqual([['result',undefined],['result','older']]);
    expect(document.querySelector('.opt-codex-history-preview .opt-codex-history-hit')!.textContent).toBe('My Needle here.');
    expect(document.querySelector('.opt-codex-messages .opt-codex-message-body')!.textContent).toBe('Still working');
    document.querySelector<HTMLButtonElement>('.opt-codex-history-preview button')!.click();
    expect(document.querySelector('.opt-codex-history-hit')).toBeNull();
    expect(document.querySelector<HTMLInputElement>('.opt-codex-history-search')!.value).toBe('needle');
  });

  it('abandons a pending search jump when the reader scrolls away', async () => {
    let finish!: () => void;
    const load = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    remount({onListConversations:resultList(), onSelectConversation:async () => {
      panel.setMessages([{role:'assistant',text:'Recent'}]); panel.setHistoryPaging({hasOlder:true});
    }, onLoadOlderMessages:load});
    nativeRail(); await flush(); panel.open();
    await chooseHistoryHit();
    document.querySelector('.opt-codex-messages')!.dispatchEvent(new WheelEvent('wheel',{deltaY:-10}));
    panel.prependMessages([{role:'user', text:'Needle'}]);
    finish(); await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.opt-codex-history-hit')).toBeNull();
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!.disabled).toBe(false);
  });

  it('explains stale hits and bounds automatic reads when history changes during search', async () => {
    const load = vi.fn(async () => { panel.prependMessages([{role:'user', text:'Older'}]); });
    remount({ onListConversations:resultList(), onSelectConversation:async () => {
      panel.setMessages([{role:'assistant',text:'Updated'}]); panel.setHistoryPaging({hasOlder:true});
    }, onLoadOlderMessages:load });
    nativeRail(); await flush(); panel.open();
    await chooseHistoryHit();
    expect(load).toHaveBeenCalledTimes(10);
    expect(document.querySelector('.opt-codex-source-notice')!.textContent).toContain('Load earlier');
    expect(document.querySelector('.opt-codex-history-hit')).toBeNull();
    load.mockImplementationOnce(async () => { panel.prependMessages([{role:'assistant', text:'Finally a Needle'}]); });
    document.querySelector<HTMLButtonElement>('.opt-codex-earlier button')!.click(); await flush();
    expect(document.querySelector('.opt-codex-history-hit')!.textContent).toContain('Needle');
    expect(document.querySelector<HTMLElement>('.opt-codex-source-notice')!.hidden).toBe(true);
  });

  it('opens project conversation history in the same panel with native-sized rows and clock tooltip', async () => {
    let finish!: (page: CodexConversationPage) => void;
    const list = vi.fn(() => new Promise<CodexConversationPage>(resolve => { finish = resolve; }));
    remount({ onListConversations: list, onSelectConversation: vi.fn(async () => {}) });
    nativeRail(); await flush(); panel.open();
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Unsent draft';
    const historyButton = document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!;
    historyButton.focus(); expect(document.querySelector('[role=tooltip]')!.textContent).toBe('Conversation history');
    historyButton.click(); await flush();
    expect(document.querySelector<HTMLElement>('.opt-codex-conversations')!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('.opt-codex-compose')!.hidden).toBe(true);
    expect(document.querySelector('.opt-codex-conversation-status')!.textContent).toBe('Loading conversations…');
    finish({ conversations: [{ id: 'current', title: 'Current discussion', updatedAt: 1_793_381_000_000, current: true }, { id: 'older', title: '<img src=x onerror=alert(1)>', updatedAt: 1_793_380_000_000 }] }); await flush();
    expect(list).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(document.querySelectorAll('.opt-codex-conversation')).toHaveLength(2);
    expect(document.querySelector('.opt-codex-conversation-current')!.textContent).toBe('Current');
    expect(document.querySelector('.opt-codex-conversation time')!.getAttribute('datetime')).toBe(new Date(1_793_381_000_000).toISOString());
    expect(document.querySelector('.opt-codex-conversations img')).toBeNull();
    expect(getComputedStyle(document.querySelector('.opt-codex-conversations')!).fontSize).toBe('14px');
    document.querySelector<HTMLButtonElement>('[aria-label="Back to conversation"]')!.click();
    expect(input.value).toBe('Unsent draft'); expect(document.querySelector<HTMLElement>('.opt-codex-compose')!.hidden).toBe(false);
    expect(document.querySelectorAll('#opt-codex-panel')).toHaveLength(1);
  });

  it('retries failed history discovery and appends cursor pages without duplicates', async () => {
    const list = vi.fn<NonNullable<CodexPanelOptions['onListConversations']>>()
      .mockRejectedValueOnce(new Error('Connection unavailable'))
      .mockResolvedValueOnce({ conversations: [{ id: 'a', title: 'Recent', updatedAt: 300, current: true }], nextCursor: 'page-2' })
      .mockResolvedValueOnce({ conversations: [{ id: 'a', title: 'Recent', updatedAt: 300, current: true }, { id: 'b', title: 'Earlier', updatedAt: 100 }] });
    remount({ onListConversations: list, onSelectConversation: vi.fn(async () => {}) });
    nativeRail(); await flush(); panel.open(); document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!.click(); await flush();
    expect(document.querySelector('.opt-codex-conversation-status')!.textContent).toBe('Connection unavailable');
    document.querySelector<HTMLButtonElement>('.opt-codex-history-retry')!.click(); await flush();
    document.querySelector<HTMLButtonElement>('.opt-codex-conversations > .opt-codex-history-more')!.click(); await flush();
    expect(list.mock.calls).toEqual([[undefined], [undefined], ['page-2']]);
    expect([...document.querySelectorAll<HTMLElement>('.opt-codex-conversation')].map(row => row.dataset.conversationId)).toEqual(['a', 'b']);
    expect(document.querySelector<HTMLButtonElement>('.opt-codex-conversations > .opt-codex-history-more')!.hidden).toBe(true);
    document.documentElement.lang = 'zh-CN'; await flush();
    expect(document.querySelector('[aria-label="返回对话"]')).not.toBeNull();
    expect(document.querySelector('.opt-codex-conversation-current')!.textContent).toBe('当前');
  });

  it('keeps chat and draft on failed switching, retries, and returns to the successfully selected conversation', async () => {
    let finish!: () => void;
    const select = vi.fn<NonNullable<CodexPanelOptions['onSelectConversation']>>()
      .mockRejectedValueOnce(new Error('Conversation unavailable'))
      .mockImplementationOnce(() => new Promise<void>(resolve => { finish = () => { panel.setMessages([{ role: 'user', text: 'Restored question', selection }, { role: 'assistant', text: 'Restored answer' }]); resolve(); }; }));
    remount({ onListConversations: async () => ({ conversations: [{ id: 'older', title: 'Earlier chat', updatedAt: 100 }] }), onSelectConversation: select });
    nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant', 'Current answer'); panel.setSelection(selection);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Draft';
    document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!.click(); await flush();
    document.querySelector<HTMLButtonElement>('.opt-codex-conversation-select')!.click(); await flush();
    expect(document.querySelector('.opt-codex-conversation-status')!.textContent).toBe('Conversation unavailable');
    expect(document.querySelector('.opt-codex-message-body')!.textContent).toBe('Current answer'); expect(input.value).toBe('Draft');
    document.querySelector<HTMLButtonElement>('.opt-codex-history-retry')!.click();
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Back to conversation"]')!.disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[aria-label="New conversation"]')!.disabled).toBe(true);
    finish(); await flush();
    expect(select.mock.calls).toEqual([['older'], ['older']]);
    expect(document.querySelector<HTMLElement>('.opt-codex-conversations')!.hidden).toBe(true);
    expect(document.querySelector('.opt-codex-quote-full')!.textContent).toBe(selection.text);
    expect(document.querySelector('[data-role=assistant] .opt-codex-message-body')!.textContent).toBe('Restored answer');
    expect(input.value).toBe('Draft'); expect(document.activeElement).toBe(input);
  });

  it('reloads the current conversation for recovery and disallows history operations during generation', async () => {
    const select = vi.fn(async () => {}), open = vi.fn(async () => {}), list = vi.fn(async () => ({ conversations: [{ id: 'current', title: 'Current', updatedAt: 100, current: true }] }));
    remount({ onListConversations: list, onSelectConversation: select, onOpenConversationInCodex: open });
    nativeRail(); await flush(); panel.open(); panel.setBusy(true);
    const historyButton = document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!;
    expect(historyButton.disabled).toBe(true); historyButton.click(); expect(list).not.toHaveBeenCalled();
    panel.setBusy(false); historyButton.click(); await flush();
    const external = document.querySelector<HTMLButtonElement>('[aria-label="Open in Codex"]')!; external.focus();
    expect(document.querySelector('[role=tooltip]')!.textContent).toBe('Open in Codex'); external.click(); await flush();
    expect(open).toHaveBeenCalledExactlyOnceWith('current');
    document.querySelector<HTMLButtonElement>('.opt-codex-conversation-select')!.click(); await flush();
    expect(select).toHaveBeenCalledExactlyOnceWith('current'); expect(document.querySelector<HTMLElement>('.opt-codex-compose')!.hidden).toBe(false);
  });

  it('ignores a late list result after returning to the composer or destroying the panel', async () => {
    let finish!: (page: CodexConversationPage) => void;
    remount({ onListConversations: () => new Promise(resolve => { finish = resolve; }), onSelectConversation: vi.fn(async () => {}) });
    nativeRail(); await flush(); panel.open();
    document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!.click(); await flush();
    document.querySelector<HTMLButtonElement>('[aria-label="Back to conversation"]')!.click();
    finish({ conversations: [{ id: 'late', title: 'Late', updatedAt: 100 }] }); await flush();
    expect(document.querySelector<HTMLElement>('.opt-codex-conversations')!.hidden).toBe(true);
    expect(document.querySelectorAll('.opt-codex-conversation')).toHaveLength(0);
    document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!.click(); await flush(); panel.destroy();
    finish({ conversations: [] }); await flush(); expect(document.querySelector('#opt-codex-panel')).toBeNull();
  });

  it('prepends earlier messages without replacing the visible paragraph or moving the reading anchor', async () => {
    const load = vi.fn(async () => { panel.prependMessages([{ role: 'user', text: 'Older question', selection }, { role: 'assistant', text: 'Older answer' }]); panel.setHistoryPaging({ hasOlder: false }); });
    remount({ onLoadOlderMessages: load }); nativeRail(); await flush(); panel.open();
    panel.setMessages([{ role: 'user', text: 'Recent question' }, { role: 'assistant', text: 'Paragraph being read' }]);
    panel.setHistoryPaging({ hasOlder: true });
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!, paragraph = document.querySelector<HTMLElement>('[data-role=assistant] p')!;
    let top = 200;
    const insertedHeight = () => document.querySelectorAll('.opt-codex-message').length > 2 ? 180 : 0;
    Object.defineProperties(transcript, { scrollHeight: { get: () => 1000 + insertedHeight() }, clientHeight: { get: () => 400 }, scrollTop: { get: () => top, set: (value: number) => { top = value; } } });
    vi.spyOn(transcript, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 400));
    vi.spyOn(paragraph, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 20 + insertedHeight() - (top - 200), 300, 40));
    document.querySelector<HTMLButtonElement>('.opt-codex-earlier button')!.click(); await flush();
    expect(load).toHaveBeenCalledOnce(); expect(top).toBe(380); expect(paragraph.getBoundingClientRect().top).toBe(20);
    expect(document.querySelectorAll('[data-role=assistant] p')[1]).toBe(paragraph);
    expect([...document.querySelectorAll('.opt-codex-message-body')].map(body => body.textContent)).toEqual(['Older question', 'Older answer', 'Recent question', 'Paragraph being read']);
    expect(document.querySelector('.opt-codex-quote-full')!.textContent).toBe(selection.text);
    expect(document.querySelector<HTMLElement>('.opt-codex-earlier')!.hidden).toBe(true);
  });

  it('keeps earlier-message failures retryable and prevents duplicate loads or sending while loading', async () => {
    let finish!: () => void;
    const load = vi.fn<NonNullable<CodexPanelOptions['onLoadOlderMessages']>>().mockRejectedValueOnce(new Error('Read failed')).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    remount({ onLoadOlderMessages: load }); nativeRail(); await flush(); panel.open(); panel.setHistoryPaging({ hasOlder: true });
    const earlier = document.querySelector<HTMLButtonElement>('.opt-codex-earlier button')!;
    earlier.click(); await flush(); expect(earlier.textContent).toBe('Retry'); expect(document.querySelector('.opt-codex-earlier-status')!.textContent).toBe('Read failed');
    earlier.click(); earlier.click();
    expect(load).toHaveBeenCalledTimes(2); expect(earlier.disabled).toBe(true);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'New question'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(send).not.toHaveBeenCalled(); finish(); await flush(); expect(earlier.disabled).toBe(false);
  });

  it('handles disabled settings, native rerenders and context invalidation without duplicates', async () => {
    const layout = nativeRail(); await flush(); panel.open();
    settings.enabled = false; panel.update();
    expect(document.getElementById('opt-codex-tab')!.hidden).toBe(true);
    expect(document.getElementById('opt-codex-panel')!.hidden).toBe(true);
    settings.enabled = true; panel.update();
    layout.querySelector('.ide-rail-tabs-wrapper')!.append(document.createElement('span')); await flush();
    expect(document.querySelectorAll('#opt-codex-tab')).toHaveLength(1);
    vi.stubGlobal('chrome', { runtime: { id: undefined } }); layout.append(document.createElement('span')); await flush();
    expect(document.getElementById('opt-codex-panel')).toBeNull();
    expect(document.querySelector('#ide-redesign-editor-and-pdf-panel')).not.toBeNull();
  });

  it('remounts after the body and head are replaced and follows theme changes on the new body', async () => {
    nativeRail(); await flush(); panel.open(); panel.appendMessage('user', 'Retained question', selection);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Retained draft';
    document.body.replaceWith(document.createElement('body'));
    document.head.replaceWith(document.createElement('head'));
    const layout = nativeRail();
    layout.querySelector<HTMLElement>('.ide-rail-content')!.style.fontFamily = 'Noto Sans';
    document.body.style.backgroundColor = 'rgb(250, 250, 250)'; await flush();
    const restored = document.querySelector<HTMLElement>('#opt-codex-panel')!;
    expect(document.querySelectorAll('#opt-codex-tab')).toHaveLength(1);
    expect(restored.hidden).toBe(false); expect(restored.parentElement).toBe(layout);
    expect(document.head.querySelector('style[data-opt-codex-style]')).not.toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!.value).toBe('Retained draft');
    expect(document.querySelector('.opt-codex-quote-full')!.textContent).toBe(selection.text);
    expect(restored.style.fontFamily).toBe('Noto Sans');
    expect(restored.style.getPropertyValue('--opt-codex-bg')).toBe('rgb(250, 250, 250)');
    document.body.style.backgroundColor = 'rgb(27, 34, 44)'; await flush();
    expect(restored.style.getPropertyValue('--opt-codex-bg')).toBe('rgb(27, 34, 44)');
  });

  it('places a right panel after the editor while keeping its left rail entry and native file navigation', async () => {
    remount({ position: 'right' }); const layout = nativeRail(); await flush(); panel.open();
    const aside = document.querySelector<HTMLElement>('#opt-codex-panel')!;
    expect(layout.lastElementChild).toBe(aside); expect(aside.dataset.position).toBe('right');
    expect(layout.querySelector('#ide-rail-tabs-tab-workbench')!.nextElementSibling!.id).toBe('opt-codex-tab');
    expect(layout.querySelector('#ide-rail-tabs-tab-workbench')!.classList.contains('open-rail')).toBe(true);
    document.querySelector<HTMLButtonElement>('#ide-rail-tabs-tab-file-tree')!.click(); expect(aside.hidden).toBe(false);
    const input = aside.querySelector<HTMLTextAreaElement>('textarea')!; input.value = 'Draft'; panel.setSelection(selection); panel.appendMessage('assistant', 'Answer');
    panel.setPosition('left'); expect(layout.querySelector('nav')!.nextElementSibling).toBe(aside);
    expect(input.value).toBe('Draft'); expect(aside.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    expect(aside.querySelector('.opt-codex-message-body')!.textContent).toBe('Answer');
    panel.setPosition('right'); panel.close(); expect(aside.hidden).toBe(true); panel.open(); expect(layout.lastElementChild).toBe(aside);
  });

  it('reverses keyboard and pointer resize direction on the right and persists only shortcut changes', async () => {
    const change = vi.fn(async () => {}); remount({ position: 'right', onPositionChange: change }); nativeRail(); await flush(); panel.open();
    const aside = document.querySelector<HTMLElement>('#opt-codex-panel')!, handle = aside.querySelector<HTMLElement>('.opt-codex-resize')!;
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' })); expect(handle.getAttribute('aria-valuenow')).toBe('360');
    handle.onpointerdown?.(new MouseEvent('pointerdown', { button: 0, clientX: 500 }) as PointerEvent);
    document.dispatchEvent(new MouseEvent('pointermove', { clientX: 450 })); document.dispatchEvent(new Event('pointerup'));
    expect(handle.getAttribute('aria-valuenow')).toBe('410');
    panel.setPosition('left'); expect(change).not.toHaveBeenCalled();
    const move = document.querySelector<HTMLButtonElement>('[aria-label="Move panel to the right"]')!; move.focus();
    expect(document.querySelector('[role=tooltip]')!.textContent).toBe('Move panel to the right'); move.click(); await flush();
    expect(change).toHaveBeenCalledExactlyOnceWith('right'); expect(aside.dataset.position).toBe('right');
    expect(document.querySelector('[aria-label="Move panel to the left"]')).not.toBeNull();
  });

  it('restores the old panel side when saving the shortcut position fails', async () => {
    remount({ onPositionChange: async () => { throw new Error('Storage unavailable'); } }); const layout = nativeRail(); await flush(); panel.open();
    document.querySelector<HTMLButtonElement>('[aria-label="Move panel to the right"]')!.click(); await flush();
    expect(document.querySelector<HTMLElement>('#opt-codex-panel')!.dataset.position).toBe('left');
    expect(layout.querySelector('nav')!.nextElementSibling!.id).toBe('opt-codex-panel');
    expect(document.querySelector('.opt-codex-status')!.textContent).toBe('Storage unavailable');
  });

  it('copies the complete original assistant source and the latest streamed text without losing LaTeX', async () => {
    const writeText = vi.fn(async () => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
    nativeRail(); await flush(); panel.open();
    const source = '**Result**\n\nInline \\(x=1\\), display \\[x^2=1\\].\n\n```latex\n\\alpha\n```';
    panel.appendMessage('assistant', source);
    document.querySelector<HTMLButtonElement>('[aria-label="Copy source (Markdown / LaTeX)"]')!.click(); await flush();
    expect(writeText).toHaveBeenLastCalledWith(source); expect(document.querySelector('[role=tooltip]')!.textContent).toBe('Copied');
    panel.setAssistantText(source + '\nMore \\(y\\).');
    document.querySelector<HTMLButtonElement>('.opt-codex-message-copy')!.click(); await flush();
    expect(writeText).toHaveBeenLastCalledWith(source + '\nMore \\(y\\).');
  });

  it('copies just one fenced block from either end, preserving its literal source and whitespace', async () => {
    const writeText = vi.fn(async (_value: string) => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
    nativeRail(); await flush(); panel.open();
    const latex = '\n  \\begin{tikzpicture}\n\t\\node {若 $i\\neq k$};  \n\n  \\end{tikzpicture}\n';
    const other = '```latex\n  <tag> & text\n```';
    const source = ['Before `inline`.', '``` latex title="body"', latex, '```', 'Between.', '~~~~md', other, '~~~~', 'After.'].join('\n');
    panel.appendMessage('assistant', source);
    const body = document.querySelector<HTMLElement>('.opt-codex-message-body')!;
    const blocks = body.querySelectorAll<HTMLElement>('.opt-codex-code-block');
    expect(blocks).toHaveLength(2);
    expect(body.querySelectorAll('[aria-label="Copy code"]')).toHaveLength(4);
    for (const [index, block] of [...blocks].entries()) {
      const pre = block.querySelector('pre')!;
      const code = index ? other : latex;
      expect(pre.querySelector('button')).toBeNull();
      expect(block.textContent).toBe(code);
      expect(readRenderedSelection(body, contentsRange(block))).toBe(code);
      for (const row of [pre.previousElementSibling, pre.nextElementSibling]) {
        const control = row!.querySelector<HTMLButtonElement>('button')!;
        expect(control.getAttribute('commandfor')).toBe(pre.id);
        control.click(); await flush();
        expect(writeText).toHaveBeenLastCalledWith(code);
        expect(control.getAttribute('aria-label')).toBe('Copied');
      }
    }
    expect(writeText).toHaveBeenCalledTimes(4);
    document.querySelector<HTMLButtonElement>('.opt-codex-message-copy')!.click(); await flush();
    expect(writeText).toHaveBeenLastCalledWith(source);
  });

  it('keeps code controls and scroll offset during streaming and copies the latest body only once', async () => {
    const writeText = vi.fn(async (_value: string) => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
    nativeRail(); await flush(); panel.open(); vi.useFakeTimers();
    panel.appendMessage('assistant', '```latex\n  \\alpha');
    const pre = document.querySelector('pre')!; pre.scrollLeft = 47;
    const [top, bottom] = document.querySelectorAll<HTMLButtonElement>('.opt-codex-code-copy');
    top.focus(); top.click(); await vi.advanceTimersByTimeAsync(300);
    panel.setAssistantText('```latex\n  \\alpha\n  \\beta\n```\nDone.');
    expect(document.activeElement).toBe(top);
    expect(document.querySelector('pre')!.scrollLeft).toBe(47);
    expect(top.dataset.copied).toBe('true');
    top.click(); await vi.advanceTimersByTimeAsync(300);
    bottom.click(); await vi.advanceTimersByTimeAsync(1000);
    expect(writeText.mock.calls.flat()).toEqual(['  \\alpha', '  \\alpha\n  \\beta', '  \\alpha\n  \\beta']);
    expect(top.dataset.copied).toBe('true');
    await vi.advanceTimersByTimeAsync(250);
    expect(top.getAttribute('aria-label')).toBe('Copy code');
    expect(bottom.getAttribute('aria-describedby')).toBeTruthy();
    await vi.advanceTimersByTimeAsync(300);
    expect(bottom.getAttribute('aria-label')).toBe('Copy code');
    expect(document.querySelector('.opt-codex-copy-notice')!.textContent).toBe('');
  });

  it('localizes restored code controls and excludes inline, empty and user code', async () => {
    const writeText = vi.fn(async () => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
    nativeRail(); await flush(); panel.open();
    panel.setMessages([{role:'user',text:'```\nuser\n```'}, {role:'assistant',text:'`inline`\n```\n```',activity:'```\nprocess\n```'}]);
    document.documentElement.lang = 'zh-CN'; await flush();
    expect(document.querySelectorAll('.opt-codex-code-copy')).toHaveLength(2);
    const control = document.querySelector<HTMLButtonElement>('.opt-codex-process-body [aria-label="复制代码"]')!;
    control.click(); await flush();
    expect(writeText).toHaveBeenCalledWith('process');
    expect(control.getAttribute('aria-label')).toBe('已复制');
  });

  it('reports a failed code copy locally and allows immediate retry without clearing conversation warnings', async () => {
    const writeText = vi.fn(async () => {}).mockRejectedValueOnce(new Error('denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    nativeRail(); await flush(); panel.open();
    panel.appendMessage('assistant', '```latex\n\\beta\n```');
    panel.setStatus('Keep this warning');
    const control = document.querySelector<HTMLButtonElement>('.opt-codex-code-copy')!;
    control.click(); await flush();
    expect(document.querySelector('[role=tooltip]')!.textContent).toContain('Unable to copy');
    expect(control.disabled).toBe(false);
    control.click(); await flush();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(control.getAttribute('aria-label')).toBe('Copied');
    expect(document.querySelector('.opt-codex-status')!.textContent).toBe('Keep this warning');
  });

  it('leaves formula hover, focus, context menu and clicks alone by default', async () => {
    const writeText = vi.fn(async () => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
    nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant', 'Use \\(\\frac{x}{y}\\).');
    const formula = document.querySelector<HTMLElement>('.opt-codex-math')!;
    vi.useFakeTimers();
    formula.dispatchEvent(new Event('pointerover', { bubbles: true }));
    formula.focus();
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); formula.dispatchEvent(menu);
    formula.click(); formula.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); formula.dispatchEvent(enter);
    await vi.advanceTimersByTimeAsync(500);
    expect(menu.defaultPrevented).toBe(false); expect(enter.defaultPrevented).toBe(false);
    expect(document.querySelector('.opt-codex-math-copy')).toBeNull(); expect(document.querySelector('[role=tooltip]')).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
    expect(document.querySelector('.opt-codex-math')).toBe(formula);
  });

  it('optionally copies a formula quietly without changing thinking or error status', async () => {
    const writeText = vi.fn(async () => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
    settings.clickToCopy = true; nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant', 'Use \\(\\frac{x}{y}\\).');
    panel.setStatus('History unavailable'); const formula = document.querySelector<HTMLElement>('.opt-codex-math')!;
    vi.useFakeTimers(); formula.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); await vi.advanceTimersByTimeAsync(300);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('\\frac{x}{y}');
    expect(formula.dataset.copyFeedback).toBe('copied'); expect(document.querySelector('.opt-codex-copy-notice')!.textContent).toBe('Copied');
    expect(document.querySelector('.opt-codex-status')!.textContent).toBe('History unavailable');
    expect(document.querySelector('.opt-codex-math-copy')).toBeNull(); expect(document.querySelector('[role=tooltip]')).toBeNull();
    panel.setStatus(''); panel.setBusy(true); formula.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await vi.advanceTimersByTimeAsync(1);
    expect(document.querySelector('.opt-codex-activity')!.textContent).toBe('Thinking…'); expect(writeText).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1200); expect(formula.dataset.copyFeedback).toBeUndefined();
  });

  it('preserves selection and double-click gestures and cancels pending copy when disabled or closed', async () => {
    const writeText = vi.fn(async () => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
    settings.clickToCopy = true; nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant', 'Use \\(x+y\\).');
    const formula = document.querySelector<HTMLElement>('.opt-codex-math')!;
    const click = () => formula.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    vi.useFakeTimers(); click(); formula.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); formula.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(300);
    formula.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    formula.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 30, clientY: 10 })); click(); await vi.advanceTimersByTimeAsync(300);
    const range = document.createRange(); range.selectNodeContents(formula); document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(range);
    click(); await vi.advanceTimersByTimeAsync(300); expect(document.getSelection()!.isCollapsed).toBe(false);
    document.getSelection()!.removeAllRanges(); click(); settings.clickToCopy = false; panel.update(); await vi.advanceTimersByTimeAsync(300);
    settings.clickToCopy = true; click(); panel.close(); await vi.advanceTimersByTimeAsync(300);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('keeps formula copy failure separate from other conversation status', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('denied'); }) } });
    settings.clickToCopy = true; nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant', 'Use \\(x\\).'); panel.setStatus('Keep this error');
    vi.useFakeTimers(); document.querySelector<HTMLElement>('.opt-codex-math')!.click(); await vi.advanceTimersByTimeAsync(300);
    expect(document.querySelector('.opt-codex-copy-notice')!.textContent).toContain('Unable to copy');
    expect(document.querySelector('.opt-codex-status')!.textContent).toBe('Keep this error');
  });

  it('reports visibility transitions and blocks sending only while remote state is active or unknown', async () => {
    const visibility = vi.fn(), newChat = vi.fn(async () => { panel.setRemoteState('idle'); }); remount({ onVisibilityChange: visibility, onNewChat: newChat });
    nativeRail(); await flush(); expect(panel.isOpen()).toBe(false); panel.open(); panel.open();
    expect(panel.isOpen()).toBe(true); expect(visibility).toHaveBeenCalledExactlyOnceWith(true);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'My draft'; panel.setSelection(selection); panel.setRemoteState('active');
    expect(document.querySelector<HTMLButtonElement>('[aria-label=Send]')!.disabled).toBe(true);
    expect(document.querySelector('[aria-label="Stop generating"]:not([hidden])')).toBeNull(); expect(document.querySelector('.opt-codex-remote-status')!.textContent).toBe('Codex desktop is replying…');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); expect(send).not.toHaveBeenCalled();
    expect(input.disabled).toBe(false); expect(document.querySelector<HTMLButtonElement>('[aria-label="Remove selected passage"]')!.disabled).toBe(false);
    panel.setRemoteState('unknown'); expect(document.querySelector('.opt-codex-remote-status')!.textContent).toContain('Retrying automatically');
    expect(document.querySelector('.opt-codex-remote-status')!.textContent).not.toMatch(/new conversation/i);
    document.querySelector<HTMLButtonElement>('[aria-label="New conversation"]')!.click(); await flush(); expect(newChat).toHaveBeenCalledOnce();
    expect(input.value).toBe('My draft'); expect(document.querySelector<HTMLButtonElement>('[aria-label=Send]')!.disabled).toBe(false);
    panel.close(); panel.close(); expect(visibility.mock.calls).toEqual([[true], [false]]); expect(panel.isOpen()).toBe(false);
  });

  it('restores the exact effort on a round trip and preserves full model names in the quick menu and tooltip',async()=>{
    const data={settings:{enabled:true,model:'a',effort:'high',instructions:'',contextMode:'project'} as CodexSettings,
      models:[{id:'a',displayName:'A long shared model prefix · Model A',efforts:['high']},
        {id:'b',displayName:'A long shared model prefix · Model B',efforts:['low']}]};
    remount({getComposerState:()=>data,onSaveComposer:async(_previous,next)=>{data.settings=next;}});
    nativeRail();await flush();panel.open();
    const model=document.querySelector<HTMLSelectElement>('#opt-quick-model')!;
    const label=document.querySelector<HTMLElement>('.opt-codex-model-name')!;
    const notice=document.querySelector<HTMLElement>('.opt-codex-effort-note')!;
    model.value='b';model.dispatchEvent(new Event('change'));await flush();
    expect(notice.textContent).toContain('Previous level unavailable');
    expect(label.textContent).toBe(data.models[1].displayName);
    expect(model.dataset.tooltip).toContain(data.models[1].displayName);
    model.value='a';model.dispatchEvent(new Event('change'));await flush();
    expect(data.settings).toMatchObject({model:'a',effort:'high'});
    expect(notice.textContent).toBe('');
    expect(label.textContent).toBe(data.models[0].displayName);
    expect(model.selectedOptions[0].text).toBe(data.models[0].displayName);
  });

  it('gives brief sync feedback even when no files changed',async()=>{
    let done!:(value:string)=>void;
    const state={settings:{enabled:true,model:'',effort:'',instructions:'',contextMode:'project' as const},
      snapshot:{count:4,mode:'on-demand' as const,syncedAt:100}};
    settings.contextMode='project';
    remount({getComposerState:()=>state,onSyncProjectCache:()=>new Promise<string>(resolve=>{done=resolve;})});
    nativeRail();await flush();panel.open();
    const badge=document.querySelector<HTMLButtonElement>('.opt-codex-cache-summary')!;
    vi.useFakeTimers();badge.click();
    expect(badge.dataset.sync).toBe('busy');expect(badge.getAttribute('aria-busy')).toBe('true');
    done('4 files unchanged');await vi.advanceTimersByTimeAsync(10);
    expect(badge.dataset.sync).toBe('done');expect(badge.textContent).toBe('Synced');
    expect(badge.dataset.tooltip).toContain('unchanged');
    await vi.advanceTimersByTimeAsync(2000);
    expect(badge.dataset.sync).toBe('');expect(badge.textContent).toBe('4 files');
    vi.useRealTimers();
  });
  it('offers compact model controls and retries the cache instead of checking login',async()=>{
    const onReconnect=vi.fn(),sync=vi.fn(async()=>{panel.setCacheNotice(null);return 'synced';});
    const data={settings:{enabled:true,model:'a',effort:'high',instructions:'',contextMode:'project' as const},
      models:[{id:'a',displayName:'A',efforts:['high']},{id:'b',displayName:'B',efforts:['low']}]};
    const save=vi.fn(async(_previous,next)=>{data.settings=next;});
    settings.contextMode='project';
    remount({onReconnect,onSyncProjectCache:sync,getComposerState:()=>data,onSaveComposer:save});
    nativeRail();await flush();panel.open();
    const model=document.querySelector<HTMLSelectElement>('#opt-quick-model')!;
    const access=document.querySelector<HTMLSelectElement>('#opt-quick-access')!;
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    input.value='draft';input.dispatchEvent(new Event('input'));
    expect(model.value).toBe('a');
    model.value='b';model.dispatchEvent(new Event('change'));await flush();
    expect(save).toHaveBeenCalledOnce();expect(data.settings.model).toBe('b');expect(data.settings.effort).toBe('');
    access.value='full';access.dispatchEvent(new Event('change'));await flush();
    expect(save).toHaveBeenCalledOnce();expect(access.value).toBe('project');
    panel.setCacheNotice('error');
    document.querySelector<HTMLButtonElement>('.opt-codex-connection')!.click();await flush();
    expect(onReconnect).not.toHaveBeenCalled();expect(sync).toHaveBeenCalledOnce();
    expect(input.value).toBe('draft');
    panel.setCacheNotice('stale');
    document.querySelector<HTMLButtonElement>('.opt-codex-sync-now')!.click();await flush();
    expect(sync).toHaveBeenCalledTimes(2);
    expect(document.querySelector<HTMLElement>('.opt-codex-cache-notice')!.hidden).toBe(true);
  });

  it('keeps manual cache-sync guidance separate from transient progress and follows the interface language', async () => {
    nativeRail(); await flush(); panel.open();
    const notice=document.querySelector<HTMLElement>('.opt-codex-cache-notice')!;
    expect(notice.hidden).toBe(true);expect(notice.textContent).toBe('');
    panel.setCacheNotice('stale');
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toContain('Recent edits may not be in the project cache yet');
    expect(notice.textContent).toContain('Settings → Extension → Codex Assistant → Sync project cache');
    expect(notice.getAttribute('role')).toBe('status');expect(notice.getAttribute('aria-live')).toBe('polite');
    const inputWrap=document.querySelector('.opt-codex-input-wrap')!;
    expect(notice.compareDocumentPosition(inputWrap)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    panel.setBusy(true);panel.setStatus('Thinking…');panel.setBusy(false);panel.setStatus('Complete project synced');
    expect(notice.hidden).toBe(false);expect(notice.textContent).toContain('Recent edits');
    document.documentElement.lang='zh-CN';panel.update();
    expect(notice.textContent).toContain('项目缓存可能尚未同步');
    panel.setCacheNotice('error');
    expect(notice.textContent).toContain('项目缓存读取或恢复失败');
    expect(notice.textContent).toContain('设置 → 扩展 → Codex Assistant → 同步项目缓存');
    panel.setCacheNotice(null);expect(notice.hidden).toBe(true);expect(notice.textContent).toBe('');
  });

  it('does not replace or reannounce an unchanged cache notice during streamed and status updates', async () => {
    nativeRail();await flush();panel.open();panel.appendMessage('assistant','A response');panel.setCacheNotice('error');
    const notice=document.querySelector<HTMLElement>('.opt-codex-cache-notice')!, content=notice.firstChild;
    const changed=vi.fn(),observer=new MutationObserver(changed);observer.observe(notice,{childList:true,characterData:true,subtree:true,attributes:true});
    panel.setCacheNotice('error');panel.setStatus('Working');panel.setAssistantText('A longer response');panel.update();await flush();
    expect(notice.firstChild).toBe(content);expect(changed).not.toHaveBeenCalled();observer.disconnect();
  });

  it('dismisses only the current cache notice without suppressing a different or recurring problem', async () => {
    nativeRail();await flush();panel.open();panel.setCacheNotice('saved');
    const notice=document.querySelector<HTMLElement>('.opt-codex-cache-notice')!;
    const dismiss=notice.querySelector<HTMLButtonElement>('button')!;
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    input.value='Keep this draft';
    expect(dismiss.type).toBe('button');expect(dismiss.getAttribute('aria-label')).toBe('Dismiss this notice');
    dismiss.focus();dismiss.click();
    expect(notice.hidden).toBe(true);expect(document.activeElement).toBe(input);
    panel.setCacheNotice('saved');panel.setStatus('Working');panel.setBusy(true);panel.setBusy(false);
    panel.close();panel.open();document.documentElement.lang='zh-CN';panel.update();
    expect(notice.hidden).toBe(true);expect(dismiss.getAttribute('aria-label')).toBe('关闭本次提示');
    expect(input.value).toBe('Keep this draft');expect(send).not.toHaveBeenCalled();
    panel.setCacheNotice('error');expect(notice.hidden).toBe(false);expect(notice.textContent).toContain('项目缓存读取或恢复失败');
    dismiss.click();panel.setCacheNotice(null);panel.setCacheNotice('error');
    expect(notice.hidden).toBe(false);
  });

  it('preserves the reading position, draft focus and quoted source when a cache notice appears or clears', async () => {
    nativeRail();await flush();panel.open();
    const transcript=document.querySelector<HTMLElement>('.opt-codex-messages')!, notice=document.querySelector<HTMLElement>('.opt-codex-cache-notice')!;
    let top=0;const height=()=>notice.hidden?400:320;
    Object.defineProperties(transcript,{scrollHeight:{get:()=>1000},clientHeight:{get:height},scrollTop:{get:()=>top,set:(value:number)=>{top=Math.max(0,Math.min(value,1000-height()));}}});
    vi.spyOn(transcript,'getBoundingClientRect').mockImplementation(()=>new DOMRect(0,0,300,height()));
    panel.appendMessage('assistant','Keep reading this paragraph.');
    const paragraph=document.querySelector<HTMLElement>('[data-role=assistant] p')!;
    vi.spyOn(paragraph,'getBoundingClientRect').mockImplementation(()=>new DOMRect(0,280-top,300,40));
    top=250;transcript.dispatchEvent(new Event('scroll'));
    panel.setSelection(selection);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    input.value='Keep the unfinished question';input.focus();input.setSelectionRange(2,8);
    panel.setCacheNotice('stale');
    expect(top).toBe(250);expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Keep the unfinished question');expect(input.selectionStart).toBe(2);expect(input.selectionEnd).toBe(8);
    expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    notice.querySelector<HTMLButtonElement>('button')!.click();expect(notice.hidden).toBe(true);expect(top).toBe(250);
    expect(input.value).toBe('Keep the unfinished question');expect(document.activeElement).toBe(input);
    panel.setCacheNotice(null);expect(top).toBe(250);expect(document.activeElement).toBe(input);expect(send).not.toHaveBeenCalled();
  });

  it('keeps drafts and source quotations while another page is syncing, then enables sending after recovery', async () => {
    const newChat=vi.fn(async()=>{}), queue=vi.fn(async()=>{});remount({onNewChat:newChat,onQueue:queue});
    nativeRail();await flush();panel.open();
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;
    input.value='Continue this argument';input.setSelectionRange(3,7);input.dispatchEvent(new Event('input'));
    panel.setSelection(selection);panel.setRemoteState('unknown',true);
    const status=document.querySelector<HTMLElement>('.opt-codex-remote-status')!;
    expect(status.textContent).toBe('Waiting for the other page. Sync will resume automatically.');
    expect(status.textContent).not.toMatch(/new conversation|reconnect/i);
    expect(status.getAttribute('aria-live')).toBe('off');expect(status.hasAttribute('role')).toBe(false);
    const unchangedText=status.firstChild;panel.setRemoteState('unknown',true);expect(status.firstChild).toBe(unchangedText);
    expect(document.querySelector<HTMLButtonElement>('[aria-label=Send]')!.disabled).toBe(true);
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    document.querySelector<HTMLButtonElement>('[aria-label=Send]')!.click();
    expect(send).not.toHaveBeenCalled();expect(queue).not.toHaveBeenCalled();expect(newChat).not.toHaveBeenCalled();
    expect(input.disabled).toBe(false);expect(input.value).toBe('Continue this argument');
    expect(input.selectionStart).toBe(3);expect(input.selectionEnd).toBe(7);
    expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    panel.setRemoteState('idle');
    expect(status.hidden).toBe(true);expect(document.querySelector<HTMLButtonElement>('[aria-label=Send]')!.disabled).toBe(false);
    expect(input.value).toBe('Continue this argument');expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
  });

  it('syncs the same conversation by ID without replacing unchanged content, quotes or drafts', async () => {
    nativeRail(); await flush(); panel.open();
    const values = [{ messageId: 'u1', role: 'user' as const, text: 'Question', selection }, { messageId: 'a1', role: 'assistant' as const, text: 'Read this paragraph.\n\nUse \\(x\\).' }];
    panel.setMessages(values); const original = [...document.querySelectorAll('.opt-codex-message')];
    const formula = document.querySelector('.opt-codex-math')!, quote = document.querySelector<HTMLDetailsElement>('.opt-codex-message-selection')!; quote.open = true;
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Still editing'; input.setSelectionRange(2, 5); panel.setSelection(selection);
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!; let top = 420, height = 1000;
    Object.defineProperties(transcript, { scrollTop: { get: () => top, set: (value: number) => { top = value; } }, scrollHeight: { get: () => height }, clientHeight: { get: () => 400 } });
    transcript.dispatchEvent(new WheelEvent('wheel', { deltaY: -10 })); transcript.dispatchEvent(new Event('scroll'));
    panel.syncMessages(values); expect(document.querySelector('.opt-codex-math')).toBe(formula);
    height = 1400; panel.syncMessages([...values, { messageId: 'u2', role: 'user', text: 'From desktop' }, { messageId: 'a2', role: 'assistant', text: 'New answer' }]);
    expect([...document.querySelectorAll('.opt-codex-message')].slice(0, 2)).toEqual(original); expect(top).toBe(420);
    expect(document.querySelector('.opt-codex-message-selection')).toBe(quote); expect(quote.open).toBe(true);
    expect(input.value).toBe('Still editing'); expect(input.selectionStart).toBe(2); expect(input.selectionEnd).toBe(5);
    expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    panel.syncMessages([...values, { messageId: 'u2', role: 'user', text: 'From desktop' }, { messageId: 'a2', role: 'assistant', text: 'New answer completed' }]);
    expect(document.querySelectorAll('.opt-codex-message')[3].textContent).toContain('completed'); expect(top).toBe(420);
  });

  it('uses message IDs when history shifts and adopts IDs for locally appended messages', async () => {
    nativeRail(); await flush(); panel.appendMessage('user', 'Question', selection); panel.appendMessage('assistant', 'Answer');
    const originals = [...document.querySelectorAll('.opt-codex-message')];
    const values = [{ messageId: 'u', role: 'user' as const, text: 'Question', selection }, { messageId: 'a', role: 'assistant' as const, text: 'Answer' }];
    panel.syncMessages(values); expect([...document.querySelectorAll('.opt-codex-message')]).toEqual(originals);
    panel.syncMessages([{ messageId: 'old', role: 'user', text: 'Earlier question' }, ...values]);
    expect([...document.querySelectorAll('.opt-codex-message')].slice(1)).toEqual(originals);
    panel.syncMessages([values[1]]); expect([...document.querySelectorAll('.opt-codex-message')]).toEqual([originals[1]]);
  });

  it('requests a current editor selection before focusing the composer on open', async () => {
    nativeRail(); await flush();
    let focusedAtRequest: Element | null | undefined;
    const capture = () => { focusedAtRequest = document.activeElement; panel.setSelection(selection); };
    document.addEventListener('opt:request-selection', capture);
    try {
      panel.open(); const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!;
      expect(focusedAtRequest).not.toBe(input); expect(document.activeElement).toBe(input);
      expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    } finally { document.removeEventListener('opt:request-selection', capture); }
  });

  it('quotes only after an explicit action and sends exact selected prose and original LaTeX with a draft', async () => {
    const writeText = vi.fn(async () => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
    nativeRail(); await flush(); panel.open();
    panel.setMessages([{ messageId: 'answer-1', role: 'assistant', text: 'Keep **this** \\(x+y\\). Tail' }]);
    panel.setSelection(selection);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Why does this hold?'; input.dispatchEvent(new Event('input'));
    const paragraph = document.querySelector('[data-role=assistant] p')!, range = document.createRange();
    range.setStart(paragraph.firstChild!, 5); range.setEnd(paragraph.lastChild!, 1); await selectAnswerRange(range);
    const action = document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!, card = document.querySelector<HTMLElement>('.opt-codex-answer-quote')!;
    expect(action.hidden).toBe(false); expect(card.hidden).toBe(true); expect(send).not.toHaveBeenCalled(); expect(input.value).toBe('Why does this hold?');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); action.dispatchEvent(down); expect(down.defaultPrevented).toBe(true);
    action.click();
    expect(card.hidden).toBe(false); expect(card.querySelector('.opt-codex-selection-source')!.textContent).toBe('this \\(x+y\\).');
    expect(document.querySelector('.opt-codex-selection:not(.opt-codex-answer-quote) .opt-codex-selection-source')!.textContent).toBe(selection.text);
    expect(input.value).toBe('Why does this hold?'); expect(document.activeElement).toBe(input); expect(send).not.toHaveBeenCalled(); expect(writeText).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush();
    expect(send).toHaveBeenCalledExactlyOnceWith('Why does this hold?', selection, { messageId: 'answer-1', text: 'this \\(x+y\\).' });
    expect(input.value).toBe(''); expect(card.hidden).toBe(true);
  });

  it('keeps the quote action usable by keyboard and removes only the chosen answer quote', async () => {
    nativeRail(); await flush(); panel.open(); panel.setSelection(selection); panel.appendMessage('assistant', 'A chosen answer');
    await selectAnswerRange(contentsRange(document.querySelector('[data-role=assistant] p')!));
    const action = document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!; action.focus();
    await selectAnswerRange(); expect(action.hidden).toBe(false); action.click();
    const card = document.querySelector<HTMLElement>('.opt-codex-answer-quote')!, label = card.querySelector<HTMLButtonElement>('.opt-codex-selection-label')!;
    label.click(); expect(label.getAttribute('aria-expanded')).toBe('true'); expect(card.classList.contains('expanded')).toBe(true);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Draft stays';
    document.querySelector<HTMLButtonElement>('[aria-label="Remove quoted answer"]')!.click();
    expect(card.hidden).toBe(true); expect(input.value).toBe('Draft stays'); expect(document.activeElement).toBe(input);
    expect(document.querySelector<HTMLElement>('.opt-codex-selection:not(.opt-codex-answer-quote)')!.hidden).toBe(false);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush();
    expect(send).toHaveBeenCalledExactlyOnceWith('Draft stays', selection);
  });

  it('restores a failed send with both references and preserves text typed while waiting', async () => {
    let reject!: (reason: Error) => void; send.mockImplementation(() => new Promise<void>((_, fail) => { reject = fail; }));
    nativeRail(); await flush(); panel.open(); panel.setSelection(selection); panel.appendMessage('assistant', 'Quoted answer');
    await selectAnswerRange(contentsRange(document.querySelector('[data-role=assistant] p')!)); document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!.click();
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Original question'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const card = document.querySelector<HTMLElement>('.opt-codex-answer-quote')!; expect(card.hidden).toBe(true);
    input.value = 'New draft'; reject(new Error('Connection unavailable')); await flush();
    expect(input.value).toBe('New draft'); expect(card.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>('.opt-codex-selection:not(.opt-codex-answer-quote)')!.hidden).toBe(true);
    const restore=document.querySelector<HTMLButtonElement>('.opt-codex-recovery .opt-codex-sync-now')!;
    expect(restore.textContent).toBe('Swap drafts');restore.click();expect(input.value).toBe('Original question');
    expect(card.hidden).toBe(false);restore.click();expect(input.value).toBe('New draft');expect(card.hidden).toBe(true);
    expect(document.querySelector('.opt-codex-status')!.textContent).toBe('Connection unavailable');
    send.mockResolvedValue(undefined); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush();
    expect(send).toHaveBeenLastCalledWith('New draft',undefined);
    expect(restore.textContent).toBe('Restore draft');restore.click();
    expect(input.value).toBe('Original question');expect(send).toHaveBeenCalledTimes(2);
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await flush();
    expect(send).toHaveBeenLastCalledWith('Original question', selection, { text:'Quoted answer' });
  });

  it('does not overwrite a newer answer quote when an older send fails', async () => {
    let reject!: (reason: Error) => void; send.mockImplementation(() => new Promise<void>((_, fail) => { reject = fail; }));
    nativeRail(); await flush(); panel.open(); panel.setMessages([{ messageId: 'a1', role: 'assistant', text: 'First answer' }, { messageId: 'a2', role: 'assistant', text: 'Second answer' }]);
    const paragraphs = document.querySelectorAll('[data-role=assistant] p');
    await selectAnswerRange(contentsRange(paragraphs[0])); document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!.click();
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Question'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await selectAnswerRange(contentsRange(paragraphs[1])); document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!.click();
    reject(new Error('Disconnected')); await flush();
    expect(input.value).toBe('');expect(document.querySelector('.opt-codex-recovery')!.textContent).toContain('Question');
    expect(document.querySelector('.opt-codex-answer-quote .opt-codex-selection-source')!.textContent).toBe('Second answer');
  });

  it('renders and syncs history answer cards independently of manuscript references', async () => {
    nativeRail(); await flush(); panel.open();
    const answerQuote = { messageId: 'a1', text: 'Selected \\(\\alpha\\)' }, values = [{ messageId: 'u1', role: 'user' as const, text: 'Explain', selection, answerQuote }];
    panel.setMessages(values);
    const message = document.querySelector('.opt-codex-message')!, card = message.querySelector<HTMLDetailsElement>('.opt-codex-message-answer-quote')!, manuscript = message.querySelector<HTMLDetailsElement>('.opt-codex-message-selection:not(.opt-codex-message-answer-quote)')!, body = message.querySelector('.opt-codex-message-body');
    card.open = true; manuscript.open = true;
    expect(card.querySelector('.opt-codex-quote-full')!.textContent).toBe(answerQuote.text); expect(card.getAttribute('aria-label')).toBe('Codex answer');
    panel.syncMessages(values); expect(message.querySelector('.opt-codex-message-answer-quote')).toBe(card); expect(card.open).toBe(true);
    panel.syncMessages([{ ...values[0], answerQuote: { text: 'Reconciled quote' } }]);
    const updated = message.querySelector<HTMLDetailsElement>('.opt-codex-message-answer-quote')!;
    expect(updated.open).toBe(true); expect(updated.querySelector('.opt-codex-quote-full')!.textContent).toBe('Reconciled quote');
    expect(message.querySelector('.opt-codex-message-body')).toBe(body); expect(message.querySelector('.opt-codex-message-selection:not(.opt-codex-message-answer-quote)')).toBe(manuscript); expect(manuscript.open).toBe(true);
    panel.syncMessages([{ ...values[0], answerQuote: undefined }]); expect(message.querySelector('.opt-codex-message-answer-quote')).toBeNull(); expect(manuscript.isConnected).toBe(true);
  });

  it('rejects user, external, collapsed and cross-answer selections without changing the composer', async () => {
    nativeRail(); await flush(); panel.open(); panel.setMessages([{ role: 'user', text: 'User words' }, { role: 'assistant', text: 'First answer' }, { role: 'assistant', text: 'Second answer' }]);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-panel textarea')!; input.value = 'Retained draft';
    const paragraphs = document.querySelectorAll('[data-role=assistant] p'), action = document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!;
    await selectAnswerRange(contentsRange(paragraphs[0])); expect(action.hidden).toBe(false);
    const invalid = [contentsRange(document.querySelector('[data-role=user] .opt-codex-message-body')!), contentsRange(document.querySelector('#ide-redesign-editor-and-pdf-panel')!)];
    const collapsed = document.createRange(); collapsed.setStart(paragraphs[0].firstChild!, 2); collapsed.collapse(true); invalid.push(collapsed);
    const cross = document.createRange(); cross.setStart(paragraphs[0].firstChild!, 1); cross.setEnd(paragraphs[1].firstChild!, 4); invalid.push(cross);
    for (const range of invalid) { await selectAnswerRange(range); expect(action.hidden).toBe(true); action.click(); }
    expect(document.querySelector<HTMLElement>('.opt-codex-answer-quote')!.hidden).toBe(true); expect(input.value).toBe('Retained draft'); expect(send).not.toHaveBeenCalled();
  });

  it('follows Overleaf locale for quote actions and cards without changing quoted text', async () => {
    nativeRail(); await flush(); panel.open(); panel.setMessages([{ role: 'user', text: 'Question', answerQuote: { text: 'Earlier answer' } }, { role: 'assistant', text: 'Untranslated selected text' }]);
    await selectAnswerRange(contentsRange(document.querySelector('[data-role=assistant] p')!));
    const action = document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!; expect(action.textContent).toBe('Quote selected text');
    document.documentElement.lang = 'zh-CN'; await flush(); expect(action.textContent).toBe('引用所选内容'); action.click();
    expect(document.querySelector('[aria-label="移除回答引用"]')).not.toBeNull(); expect(document.querySelector('[aria-label="展开完整回答引用"]')).not.toBeNull();
    expect(document.querySelector('.opt-codex-answer-quote .opt-codex-selection-source')!.textContent).toBe('Untranslated selected text');
    const history = document.querySelector('.opt-codex-message-answer-quote')!; expect(history.getAttribute('aria-label')).toBe('Codex 回答'); expect(history.querySelector('summary > span')!.textContent).toBe('Codex 回答');
    document.documentElement.lang = 'en'; await flush(); expect(document.querySelector('[aria-label="Remove quoted answer"]')).not.toBeNull(); expect(history.getAttribute('aria-label')).toBe('Codex answer');
  });

  it('keeps selected answer text anchored when its quote action reduces transcript height', async () => {
    nativeRail(); await flush(); panel.open();
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!, action = document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!;
    let top = 0; const viewportHeight = () => action.hidden ? 400 : 368;
    Object.defineProperties(transcript, { scrollHeight: { get: () => 1000 }, clientHeight: { get: viewportHeight }, scrollTop: { get: () => top, set: (value: number) => { top = Math.max(0, Math.min(value, 1000 - viewportHeight())); } } });
    vi.spyOn(transcript, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 300, viewportHeight()));
    panel.appendMessage('assistant', 'Keep this paragraph still while selecting.'); expect(top).toBe(600);
    const paragraph = document.querySelector<HTMLElement>('[data-role=assistant] p')!;
    vi.spyOn(paragraph, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 620 - top, 300, 40));
    const range = document.createRange(); range.setStart(paragraph.firstChild!, 5); range.setEnd(paragraph.firstChild!, 19); await selectAnswerRange(range);
    expect(action.hidden).toBe(false); expect(top).toBe(600); expect(paragraph.getBoundingClientRect().top).toBe(20);
    expect(document.getSelection()!.toString()).toBe('this paragraph');
  });

  it('clears a quote action when synced history removes or changes its source answer', async () => {
    nativeRail(); await flush(); panel.open(); panel.setMessages([{ messageId: 'a1', role: 'assistant', text: 'Previous answer' }]);
    const action = document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!;
    await selectAnswerRange(contentsRange(document.querySelector('[data-role=assistant] p')!)); expect(action.hidden).toBe(false);
    panel.syncMessages([{ messageId: 'a1', role: 'assistant', text: 'Updated answer' }]); expect(action.hidden).toBe(true);
    await selectAnswerRange(contentsRange(document.querySelector('[data-role=assistant] p')!)); expect(action.hidden).toBe(false);
    panel.syncMessages([]); expect(action.hidden).toBe(true); action.click();
    expect(document.querySelector<HTMLElement>('.opt-codex-answer-quote')!.hidden).toBe(true); expect(send).not.toHaveBeenCalled();
  });

  it('does not redisplay an attached or dismissed selection until the selected range changes', async () => {
    nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant', 'First part and second part');
    const paragraph = document.querySelector('[data-role=assistant] p')!, range = document.createRange(); range.setStart(paragraph.firstChild!, 0); range.setEnd(paragraph.firstChild!, 10);
    const action = document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!;
    await selectAnswerRange(range); action.click(); await selectAnswerRange(range); expect(action.hidden).toBe(true);
    const next = document.createRange(); next.setStart(paragraph.firstChild!, 15); next.setEnd(paragraph.firstChild!, 26); await selectAnswerRange(next); expect(action.hidden).toBe(false);
    expect(document.querySelector<HTMLButtonElement>('.opt-codex-latest')!.hidden).toBe(true);
    document.querySelector('#opt-codex-panel')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await selectAnswerRange(next); expect(action.hidden).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('.opt-codex-latest')!.hidden).toBe(false);
    await selectAnswerRange(); await selectAnswerRange(next); expect(action.hidden).toBe(false);
  });

  it('returns to draft and historical manuscript quotes without changing cards or drafts', async () => {
    const reveal = vi.fn(async () => {}); remount({ onRevealSource: reveal }); nativeRail(); await flush(); panel.open();
    panel.setSelection(selection); panel.appendMessage('user', 'Earlier question', selection);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!; input.value = 'Unsent question';
    const draft = document.querySelector<HTMLElement>('.opt-codex-selection:not(.opt-codex-answer-quote)')!;
    const card = document.querySelector<HTMLDetailsElement>('.opt-codex-message-selection')!;
    draft.querySelector<HTMLButtonElement>('.opt-codex-source-button')!.click(); await flush();
    expect(reveal).toHaveBeenLastCalledWith(selection); expect(draft.hidden).toBe(false); expect(input.value).toBe('Unsent question');
    card.querySelector<HTMLButtonElement>('.opt-codex-source-button')!.click(); await flush(); expect(card.open).toBe(false);
    card.open = true; card.querySelector<HTMLButtonElement>('.opt-codex-source-button')!.click(); await flush();
    expect(card.open).toBe(true); expect(reveal).toHaveBeenCalledTimes(3); expect(send).not.toHaveBeenCalled();
    document.documentElement.lang = 'zh'; await flush();
    const control = draft.querySelector<HTMLButtonElement>('.opt-codex-source-button')!; expect(control.getAttribute('aria-label')).toBe('回到引用位置'); control.focus();
    expect(document.querySelector('.opt-codex-tooltip')!.textContent).toBe('回到引用位置');
  });

  it.each(['The quoted passage is no longer present in this file.', 'The original file was removed.', 'Several passages match the quotation.'])('dismisses source failures without losing the quote and reopens on a new attempt: %s', async error => {
    remount({onRevealSource:async()=>{throw new Error(error);}});nativeRail();await flush();panel.open();panel.setSelection(selection);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;input.value='Keep this draft';input.setSelectionRange(2,6);
    const reveal=document.querySelector<HTMLButtonElement>('.opt-codex-selection .opt-codex-source-button')!;
    reveal.click();await flush();
    const notice=document.querySelector<HTMLElement>('.opt-codex-source-notice')!,dismiss=notice.querySelector<HTMLButtonElement>('button')!;
    expect(notice.hidden).toBe(false);expect(notice.textContent).toBe(error);expect(dismiss.type).toBe('button');
    dismiss.focus();expect(dismiss.getAttribute('aria-label')).toBe('Dismiss this notice');dismiss.click();
    expect(notice.hidden).toBe(true);expect(document.activeElement).toBe(input);expect(input.value).toBe('Keep this draft');
    expect(input.selectionStart).toBe(2);expect(input.selectionEnd).toBe(6);
    expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    panel.update();panel.setStatus('Unrelated status');document.documentElement.lang='zh';panel.update();
    expect(notice.hidden).toBe(true);expect(dismiss.getAttribute('aria-label')).toBe('关闭本次提示');expect(send).not.toHaveBeenCalled();
    reveal.click();await flush();expect(notice.hidden).toBe(false);
  });

  it('lets answer-source missing and ambiguous notices close without removing the answer citation',async()=>{
    nativeRail();await flush();panel.open();
    panel.setMessages([{role:'user',text:'Question',answerQuote:{messageId:'missing',text:'Quoted answer'}}]);
    const reveal=document.querySelector<HTMLButtonElement>('.opt-codex-message-selection .opt-codex-source-button')!;
    reveal.click();await flush();
    const notice=document.querySelector<HTMLElement>('.opt-codex-source-notice')!;
    expect(notice.textContent).toContain('no longer available');notice.querySelector<HTMLButtonElement>('button')!.click();
    panel.update();expect(notice.hidden).toBe(true);expect(document.querySelector('.opt-codex-message-selection')).not.toBeNull();
    reveal.click();await flush();expect(notice.hidden).toBe(false);
  });

  it('dismisses general status through repeated updates but reports a new failure or explicit retry',async()=>{
    send.mockRejectedValue(new Error('Connection unavailable'));
    nativeRail();await flush();panel.open();
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;input.value='Retain my question';
    const submit=document.querySelector<HTMLButtonElement>('[aria-label=Send]')!;input.dispatchEvent(new Event('input'));submit.click();await flush();
    const status=document.querySelector<HTMLElement>('.opt-codex-status')!,dismiss=status.querySelector<HTMLButtonElement>('button')!;
    expect(status.textContent).toBe('Connection unavailable');dismiss.click();
    panel.setStatus('Connection unavailable');panel.update();expect(status.hidden).toBe(true);expect(input.value).toBe('Retain my question');
    submit.click();await flush();expect(status.hidden).toBe(false);expect(send).toHaveBeenCalledTimes(2);
    dismiss.click();panel.setStatus('Different failure');expect(status.hidden).toBe(false);
    dismiss.click();panel.setStatus('');panel.setStatus('Different failure');expect(status.hidden).toBe(false);
  });

  it('does not resurrect a dismissed error after successful copy or position changes',async()=>{
    const writeText=vi.fn(async()=>{});Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true});
    remount({onPositionChange:async()=>{}});nativeRail();await flush();panel.open();panel.appendMessage('assistant','Answer');
    const notice=document.querySelector<HTMLElement>('.opt-codex-status')!;
    panel.setStatus('Old connection error');notice.querySelector<HTMLButtonElement>('button')!.click();
    document.querySelector<HTMLButtonElement>('.opt-codex-message-copy')!.click();await flush();panel.update();
    expect(writeText).toHaveBeenCalledWith('Answer');expect(notice.hidden).toBe(true);
    panel.setStatus('Old position error');notice.querySelector<HTMLButtonElement>('button')!.click();
    document.querySelector<HTMLButtonElement>('[aria-label="Move panel to the right"]')!.click();await flush();panel.update();
    expect(notice.hidden).toBe(true);expect(notice.textContent).toBe('');
  });

  it('hides remote notices without releasing locks, and keeps dismissal through polling and language changes',async()=>{
    const queue=vi.fn(async()=>{});remount({onQueue:queue});nativeRail();await flush();panel.open();panel.setSelection(selection);
    const input=document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;input.value='Draft';input.dispatchEvent(new Event('input'));
    panel.setRemoteState('unknown',true);
    const notice=document.querySelector<HTMLElement>('.opt-codex-remote-status')!,dismiss=notice.querySelector<HTMLButtonElement>('button')!;
    dismiss.click();panel.setRemoteState('unknown',true);document.documentElement.lang='zh';panel.update();
    expect(notice.hidden).toBe(true);expect(document.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.disabled).toBe(true);
    expect(input.value).toBe('Draft');expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    expect(send).not.toHaveBeenCalled();expect(queue).not.toHaveBeenCalled();
    panel.setRemoteState('unknown',false);expect(notice.hidden).toBe(false);
    dismiss.click();panel.setRemoteState('idle');panel.setRemoteState('unknown',false);expect(notice.hidden).toBe(false);
    panel.setRemoteState('idle');expect(document.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.disabled).toBe(false);
  });

  it('preserves the reading anchor when a source notice is dismissed',async()=>{
    remount({onRevealSource:async()=>{throw new Error('Missing passage');}});nativeRail();await flush();panel.open();panel.setSelection(selection);
    const transcript=document.querySelector<HTMLElement>('.opt-codex-messages')!,notice=document.querySelector<HTMLElement>('.opt-codex-source-notice')!;
    let top=0;const height=()=>notice.hidden?400:320;
    Object.defineProperties(transcript,{scrollHeight:{get:()=>1000},clientHeight:{get:height},scrollTop:{get:()=>top,set:(value:number)=>{top=Math.max(0,Math.min(value,1000-height()));}}});
    vi.spyOn(transcript,'getBoundingClientRect').mockImplementation(()=>new DOMRect(0,0,300,height()));
    panel.appendMessage('assistant','Keep reading this paragraph.');
    const paragraph=document.querySelector<HTMLElement>('[data-role=assistant] p')!;
    vi.spyOn(paragraph,'getBoundingClientRect').mockImplementation(()=>new DOMRect(0,280-top,300,40));
    transcript.dispatchEvent(new WheelEvent('wheel',{deltaY:-50}));top=250;transcript.dispatchEvent(new Event('scroll'));
    document.querySelector<HTMLButtonElement>('.opt-codex-selection .opt-codex-source-button')!.click();await flush();
    notice.querySelector<HTMLButtonElement>('button')!.click();expect(top).toBe(250);expect(notice.hidden).toBe(true);
  });

  it('reports source navigation failures without removing the manuscript citation', async () => {
    remount({ onRevealSource: async () => { throw new Error('The original file was removed.'); } }); nativeRail(); await flush(); panel.open(); panel.setSelection(selection);
    document.querySelector<HTMLButtonElement>('.opt-codex-selection .opt-codex-source-button')!.click(); await flush();
    expect(document.querySelector('.opt-codex-source-notice')!.textContent).toBe('The original file was removed.');
    expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
  });

  it('serializes manuscript navigation and re-enables actions after completion', async () => {
    let finish!: () => void; const reveal = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    remount({ onRevealSource: reveal }); nativeRail(); await flush(); panel.open(); panel.setSelection(selection);
    const button = document.querySelector<HTMLButtonElement>('.opt-codex-selection .opt-codex-source-button')!; button.click(); button.click();
    expect(reveal).toHaveBeenCalledTimes(1); expect(button.disabled).toBe(true); finish(); await flush(); expect(button.disabled).toBe(false);
  });

  it('keeps the panel and draft during source navigation rail clicks but honors real user navigation', async () => {
    let finish!: () => void;
    const addListener = vi.spyOn(document, 'addEventListener');
    remount({ onRevealSource: () => new Promise<void>(resolve => { finish = resolve; document.querySelector<HTMLButtonElement>('#ide-rail-tabs-tab-file-tree')!.click(); }) });
    const nativeNavigation = addListener.mock.calls.find(([name, , capture]) => name === 'click' && capture === true)![1] as EventListener;
    nativeRail(); await flush(); panel.open(); panel.setSelection(selection);
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!; input.value = 'Keep this draft';
    document.querySelector<HTMLButtonElement>('.opt-codex-selection .opt-codex-source-button')!.click();
    expect(panel.isOpen()).toBe(true); expect(input.value).toBe('Keep this draft'); expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
    const fileTab = document.querySelector<HTMLButtonElement>('#ide-rail-tabs-tab-file-tree')!;
    // jsdom's dispatchEvent cannot create trusted events; exercise the same
    // captured rail listener with browser-supplied trust metadata.
    nativeNavigation({ target: fileTab, isTrusted: true } as unknown as Event); expect(panel.isOpen()).toBe(false);
    finish(); await flush(); panel.open(); fileTab.click(); expect(panel.isOpen()).toBe(false);
  });

  it('keeps native rail restoration protected if chat history changes during a source reveal', async () => {
    let finish!: () => void;
    remount({ onRevealSource: async () => { await new Promise<void>(resolve => { finish = resolve; }); document.querySelector<HTMLButtonElement>('#ide-rail-tabs-tab-file-tree')!.click(); } });
    nativeRail(); await flush(); panel.open(); panel.setSelection(selection);
    document.querySelector<HTMLButtonElement>('.opt-codex-selection .opt-codex-source-button')!.click();
    panel.setMessages([{ role: 'assistant', text: 'Newly loaded conversation' }]);
    expect(document.querySelector<HTMLButtonElement>('.opt-codex-selection .opt-codex-source-button')!.disabled).toBe(true);
    finish(); await flush(); expect(panel.isOpen()).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('.opt-codex-selection .opt-codex-source-button')!.disabled).toBe(false);
  });

  it('highlights a multi-paragraph quote at its starting paragraph after scrolling completes', async () => {
    nativeRail(); await flush(); panel.open(); panel.setMessages([{ messageId: 'source', role: 'assistant', text: 'Introduction.\n\nFirst selected paragraph.\n\nSecond selected paragraph.' }, { role: 'user', text: 'Question', answerQuote: { messageId: 'source', text: 'selected paragraph.\nSecond selected paragraph.' } }]);
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!, paragraphs = document.querySelectorAll<HTMLElement>('[data-role=assistant] p');
    Object.defineProperty(transcript, 'scrollTo', { value: vi.fn(() => undefined) });
    document.querySelector<HTMLButtonElement>('.opt-codex-message-answer-quote .opt-codex-source-button')!.click(); await flush();
    expect(document.querySelector('.opt-codex-source-highlight')).toBeNull(); transcript.dispatchEvent(new Event('scrollend')); await flush();
    expect(paragraphs[1].classList.contains('opt-codex-source-highlight')).toBe(true); expect(paragraphs[0].classList.contains('opt-codex-source-highlight')).toBe(false);
  });

  it('uses an answer id among duplicate text and keeps bottom-follow paused after returning', async () => {
    nativeRail(); await flush(); panel.open();
    panel.setMessages([{ messageId: 'a1', role: 'assistant', text: 'Same quoted text' }, { messageId: 'a2', role: 'assistant', text: 'Same quoted text' }, { role: 'user', text: 'Explain', answerQuote: { messageId: 'a1', text: 'Same quoted text' } }]);
    const paragraphs = document.querySelectorAll<HTMLElement>('[data-role=assistant] p'), transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!;
    let top = 20; Object.defineProperties(transcript, { scrollHeight: { get: () => 1000 }, clientHeight: { get: () => 500 }, scrollTop: { get: () => top, set: value => { top = value; } } });
    const scroll = vi.fn(({ top: next }: ScrollToOptions) => { top = next!; return Promise.resolve(); }); Object.defineProperty(transcript, 'scrollTo', { value: scroll });
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    vi.spyOn(paragraphs[0], 'getBoundingClientRect').mockReturnValue({ top: 200 } as DOMRect);
    const card = document.querySelector<HTMLDetailsElement>('.opt-codex-message-answer-quote')!;
    card.querySelector<HTMLButtonElement>('.opt-codex-source-button')!.click(); await flush();
    expect(scroll).toHaveBeenCalledWith({ top: 196, behavior: 'instant' }); expect(paragraphs[0].classList.contains('opt-codex-source-highlight')).toBe(true); expect(paragraphs[1].classList.contains('opt-codex-source-highlight')).toBe(false); expect(card.open).toBe(false);
    // A late programmatic scroll event at the bottom must not resume following.
    top = 500; transcript.dispatchEvent(new Event('scroll')); panel.appendMessage('assistant', 'Another streamed chunk');
    expect(top).toBe(500); expect(document.querySelector<HTMLButtonElement>('.opt-codex-latest')!.hidden).toBe(false);
  });

  it('does not cancel a source scroll when streamed layout updates preserve the viewport', async () => {
    nativeRail(); await flush(); panel.open();
    panel.setMessages([{ messageId: 'original', role: 'assistant', text: 'Quoted origin' }, { role: 'user', text: 'Explain', answerQuote: { messageId: 'original', text: 'Quoted origin' } }]);
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!, paragraph = document.querySelector<HTMLElement>('[data-role=assistant] p')!;
    let top = 900, sourceOffset = 100, writes = 0, destination = 0, finish!: () => void;
    Object.defineProperties(transcript, { scrollHeight: { get: () => 1200 }, clientHeight: { get: () => 300 }, scrollTop: { get: () => top, set: value => { writes++; top = value; } } });
    vi.spyOn(paragraph, 'getBoundingClientRect').mockImplementation(() => ({ top: sourceOffset - top, bottom: sourceOffset - top + 30, height: 30 }) as DOMRect);
    Object.defineProperty(transcript, 'scrollTo', { value: vi.fn(({ top: next }: ScrollToOptions) => { destination = next!; return new Promise<void>(resolve => { finish = resolve; }); }) });
    document.querySelector<HTMLButtonElement>('.opt-codex-message-answer-quote .opt-codex-source-button')!.click();
    panel.setStatus('Streaming status update'); panel.setHistoryPaging({ hasOlder: false });
    expect(writes).toBe(0); expect(top).toBe(900); expect(document.querySelector('.opt-codex-source-highlight')).toBeNull();
    // A formula above the source grows while the native animation is in flight.
    sourceOffset = 240; top = destination; finish(); await flush();
    expect(top).toBe(216); expect(paragraph.getBoundingClientRect().top).toBe(24); expect(paragraph.classList.contains('opt-codex-source-highlight')).toBe(true);
    panel.setStatus('Another update'); expect(top).toBe(216);
  });

  it('does not pull the user back if they manually scroll while a source jump is in flight', async () => {
    nativeRail(); await flush(); panel.open(); panel.setMessages([{ messageId: 'a1', role: 'assistant', text: 'Quoted source' }, { role: 'user', text: 'Question', answerQuote: { messageId: 'a1', text: 'Quoted source' } }]);
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!; let finish!: () => void;
    Object.defineProperty(transcript, 'scrollTo', { value: vi.fn(() => new Promise<void>(resolve => { finish = resolve; })) });
    document.querySelector<HTMLButtonElement>('.opt-codex-message-answer-quote .opt-codex-source-button')!.click();
    transcript.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 })); transcript.scrollTop = 200; finish(); await flush();
    expect(transcript.scrollTop).toBe(200); expect(document.querySelector('.opt-codex-source-highlight')).toBeNull();
  });

  it('finds the live paragraph if streaming rerenders the source during a jump', async () => {
    nativeRail(); await flush(); panel.open();
    panel.setMessages([{ messageId: 'source', role: 'assistant', text: 'Quoted source' }]);
    await selectAnswerRange(contentsRange(document.querySelector('[data-role=assistant] p')!)); document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!.click();
    const transcript = document.querySelector<HTMLElement>('.opt-codex-messages')!; let finish!: () => void;
    Object.defineProperty(transcript, 'scrollTo', { value: vi.fn(() => new Promise<void>(resolve => { finish = resolve; })) });
    document.querySelector<HTMLButtonElement>('.opt-codex-answer-quote .opt-codex-source-button')!.click();
    panel.setAssistantText('Quoted source continues streaming.'); finish(); await flush();
    expect(document.querySelector('.opt-codex-source-highlight')!.textContent).toBe('Quoted source continues streaming.');
  });

  it('returns to the exact draft answer even before it receives a persistent id', async () => {
    nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant', 'Repeated answer'); panel.appendMessage('assistant', 'Repeated answer');
    const paragraphs = document.querySelectorAll<HTMLElement>('[data-role=assistant] p');
    await selectAnswerRange(contentsRange(paragraphs[1])); document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!.click();
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!; input.value = 'Follow-up draft'; panel.setSelection(selection); panel.setBusy(true);
    document.querySelector<HTMLButtonElement>('.opt-codex-answer-quote .opt-codex-source-button')!.click(); await flush();
    expect(paragraphs[1].classList.contains('opt-codex-source-highlight')).toBe(true); expect(paragraphs[0].classList.contains('opt-codex-source-highlight')).toBe(false);
    expect(input.value).toBe('Follow-up draft'); expect(document.querySelector<HTMLElement>('.opt-codex-answer-quote')!.hidden).toBe(false); expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe(selection.text);
  });

  it('loads older pages until the identified answer is available and preserves the quoted card', async () => {
    let count = 0; const load = vi.fn(async () => { count++; panel.prependMessages([{ messageId: count === 2 ? 'original' : 'older', role: 'assistant', text: count === 2 ? 'Original answer' : 'Unrelated page' }]); panel.setHistoryPaging({ hasOlder: count < 2 }); });
    remount({ onLoadOlderMessages: load }); nativeRail(); await flush(); panel.open(); panel.setMessages([{ role: 'user', text: 'Question', answerQuote: { messageId: 'original', text: 'Original answer' } }]); panel.setHistoryPaging({ hasOlder: true });
    const card = document.querySelector<HTMLDetailsElement>('.opt-codex-message-answer-quote')!;
    card.querySelector<HTMLButtonElement>('.opt-codex-source-button')!.click(); await flush();
    expect(load).toHaveBeenCalledTimes(2); expect(document.querySelector('.opt-codex-source-highlight')!.textContent).toBe('Original answer'); expect(card.isConnected).toBe(true); expect(card.open).toBe(false);
    expect(document.querySelector<HTMLElement>('.opt-codex-source-notice')!.hidden).toBe(true);
  });

  it('does not jump to ambiguous or missing legacy quotes and normalizes rendered math delimiters', async () => {
    nativeRail(); await flush(); panel.open();
    const click = async () => { document.querySelector<HTMLButtonElement>('.opt-codex-message-answer-quote .opt-codex-source-button')!.click(); await flush(); };
    panel.setMessages([{ role: 'assistant', text: 'Duplicate' }, { role: 'assistant', text: 'Duplicate' }, { role: 'user', text: 'Question', answerQuote: { text: 'Duplicate' } }]);
    await click(); expect(document.querySelector('.opt-codex-source-highlight')).toBeNull(); expect(document.querySelector('.opt-codex-source-notice')!.textContent).toContain('Several messages');
    panel.setMessages([{ role: 'assistant', text: 'Different' }, { role: 'user', text: 'Question', answerQuote: { text: 'Removed text' } }]);
    await click(); expect(document.querySelector('.opt-codex-source-highlight')).toBeNull(); expect(document.querySelector('.opt-codex-source-notice')!.textContent).toContain('no longer available');
    panel.setMessages([{ role: 'assistant', text: 'A **selected** \\(x+y\\) result.' }, { role: 'user', text: 'Question', answerQuote: { text: 'selected $x+y$ result.' } }]);
    await click(); expect(document.querySelector('.opt-codex-source-highlight')!.textContent).toContain('selected');
  });

  it('bounds source lookup and stops before guessing when history remains unloaded', async () => {
    let count = 0; const load = vi.fn(async () => { panel.prependMessages([{ messageId: `page-${++count}`, role: 'assistant', text: 'Not the source' }]); });
    remount({ onLoadOlderMessages: load }); nativeRail(); await flush(); panel.open(); panel.setMessages([{ role: 'user', text: 'Question', answerQuote: { text: 'Missing source' } }]); panel.setHistoryPaging({ hasOlder: true });
    document.querySelector<HTMLButtonElement>('.opt-codex-message-answer-quote .opt-codex-source-button')!.click(); await flush();
    expect(load).toHaveBeenCalledTimes(8); expect(document.querySelector('.opt-codex-source-highlight')).toBeNull(); expect(document.querySelector('.opt-codex-source-notice')!.textContent).toContain('further back');
  });

  it('refuses older-page reads during generation but still allows loaded answer returns', async () => {
    const load = vi.fn(async () => {}); remount({ onLoadOlderMessages: load }); nativeRail(); await flush(); panel.open();
    panel.setMessages([{ messageId: 'loaded', role: 'assistant', text: 'Known source' }, { role: 'user', text: 'First', answerQuote: { messageId: 'unloaded', text: 'Earlier source' } }, { role: 'user', text: 'Second', answerQuote: { messageId: 'loaded', text: 'Known source' } }]); panel.setHistoryPaging({ hasOlder: true }); panel.setBusy(true);
    const buttons = document.querySelectorAll<HTMLButtonElement>('.opt-codex-message-answer-quote .opt-codex-source-button'); buttons[0].click(); await flush();
    expect(load).not.toHaveBeenCalled(); expect(document.querySelector('.opt-codex-source-notice')!.textContent).toContain('current reply finishes');
    buttons[1].click(); await flush(); expect(document.querySelector('.opt-codex-source-highlight')!.textContent).toBe('Known source');
  });

  it('cancels an obsolete source lookup when the conversation changes', async () => {
    let finish!: () => void; const load = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    remount({ onLoadOlderMessages: load }); nativeRail(); await flush(); panel.open(); panel.setMessages([{ role: 'user', text: 'Question', answerQuote: { messageId: 'old', text: 'Original' } }]); panel.setHistoryPaging({ hasOlder: true });
    const button = document.querySelector<HTMLButtonElement>('.opt-codex-message-answer-quote .opt-codex-source-button')!; button.click(); button.click(); expect(load).toHaveBeenCalledTimes(1);
    panel.setMessages([{ messageId: 'old', role: 'assistant', text: 'Original' }]); panel.setHistoryPaging({ hasOlder: false }); finish(); await flush();
    expect(document.querySelector('.opt-codex-source-highlight')).toBeNull(); expect(document.querySelector<HTMLElement>('.opt-codex-source-notice')!.hidden).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[aria-label="New conversation"]')!.disabled).toBe(false);
  });

  it('clears transient quote candidates on Escape, close, history replacement and destroy', async () => {
    nativeRail(); await flush(); panel.open(); panel.appendMessage('assistant', 'Temporary selection');
    const action = document.querySelector<HTMLButtonElement>('.opt-codex-quote-selected')!, paragraph = document.querySelector('[data-role=assistant] p')!;
    await selectAnswerRange(contentsRange(paragraph)); document.querySelector('#opt-codex-panel')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); expect(action.hidden).toBe(true);
    await selectAnswerRange(contentsRange(paragraph)); panel.close(); expect(action.hidden).toBe(true); panel.open(); expect(action.hidden).toBe(true);
    await selectAnswerRange(contentsRange(paragraph)); panel.setMessages([{ role: 'assistant', text: 'Replacement answer' }]); expect(action.hidden).toBe(true); action.click(); expect(document.querySelector<HTMLElement>('.opt-codex-answer-quote')!.hidden).toBe(true);
    await selectAnswerRange(contentsRange(document.querySelector('[data-role=assistant] p')!)); action.click(); panel.clearAnswerQuote(); expect(document.querySelector<HTMLElement>('.opt-codex-answer-quote')!.hidden).toBe(true);
    const remove = vi.spyOn(document, 'removeEventListener');
    document.dispatchEvent(new Event('selectionchange')); panel.destroy();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); await flush();
    expect(remove).toHaveBeenCalledWith('selectionchange', expect.any(Function)); expect(document.querySelector('#opt-codex-panel')).toBeNull(); expect(send).not.toHaveBeenCalled();
  });
});

describe('safe assistant Markdown and formulas', () => {
  it('renders structure and safe links while keeping HTML and unsafe links inert', () => {
    const element = document.createElement('div');
    renderAssistantMessage(element, '## Result\n\n**Bold** and `code` and [source](https://example.com/p).\n\n<script>alert(1)</script> [bad](javascript:alert)\n\n- First\n- Second\n\n```latex\n\\phi = 0\n```');
    expect(element.querySelector('strong')!.textContent).toBe('Bold');
    expect(element.querySelectorAll('li')).toHaveLength(2);
    expect(element.querySelector('pre code')!.textContent).toBe('\\phi = 0');
    expect(element.querySelectorAll('a')).toHaveLength(1);
    expect(element.querySelector('script')).toBeNull();
    expect(element.textContent).toContain('<script>alert(1)</script>');
    expect(element.querySelector('a')!.rel).toBe('noopener noreferrer');
  });

  it('renders inline/display math and cancels stale asynchronous updates', async () => {
    const element = document.createElement('div');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>';
    const renderMath = vi.fn(async () => svg);
    renderAssistantMessage(element, 'Let \\(x=1\\).\n\n\\[\nx^2=1\n\\]', { renderMath }); await flush();
    expect(renderMath).toHaveBeenCalledWith('x=1', false);
    expect(renderMath).toHaveBeenCalledWith('x^2=1', true);
    expect(element.querySelectorAll('svg')).toHaveLength(2);
    let finish!: (result: string) => void;
    const dispose = renderAssistantMessage(element, '\\(y\\)', { renderMath: () => new Promise(resolve => { finish = resolve; }) });
    const old = element.querySelector('.opt-codex-math')!; dispose(); renderAssistantMessage(element, 'New message'); finish(svg); await flush();
    expect(element.textContent).toBe('New message'); expect(old.querySelector('svg')).toBeNull();
  });

  it('rejects active SVG while preserving valid MathJax shapes', () => {
    expect(safeMathSvg('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', document)).toBeUndefined();
    expect(safeMathSvg('<svg xmlns="http://www.w3.org/2000/svg"><a href="https://bad.test"/></svg>', document)).toBeUndefined();
    expect(safeMathSvg('<svg xmlns="http://www.w3.org/2000/svg"><use href="#glyph"/></svg>', document)).toBeDefined();
  });
});
