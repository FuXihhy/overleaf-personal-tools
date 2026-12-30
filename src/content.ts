import { projectSettings } from './codex/provider-preferences';
import { readCodexDefaults, type CodexDefaults } from './codex/storage';
import { attachFormulaDiagnostics } from './preview/diagnostics';
import { captureEditorContext } from './codex/editor-context';
import { DEFAULT_SETTINGS, emptyIndex, type Settings, type ProjectIndex } from './core/types';
import { buildProjectIndex } from './core/project-index';
import { applyPreviewSources } from './core/preview-sources';
import { parseTex } from './core/parser';
import { enrichIndex } from './packages';
import { OverleafProjectSource } from './overleaf/project-source';
import { createEditorConnection } from './overleaf/editor-connection';
import { revealSource } from './overleaf/source-navigation';
import { selectedSourcePath } from './overleaf/source-path';
import { loadSettings, saveSettings, saveDefaults, validateSettings } from './settings/storage';
import { browserForm, effectiveSettings, managedPreferences, readManagedPreferences } from './settings/personal-tools';
import { mountNativeSettings, type PanelModel } from './settings/native-panel';
import { codexAccessLabel } from './settings/messages';
import { TexPreviewService } from './preview/tex-service';
import { cancelLocalTex, getLocalStatus } from './preview/local-client';
import { getLocale, observeLocale, translateRuntimeText } from './i18n';
import { completionListChanged, completionSourceStyles, styleCompletionSources } from './overleaf/completion-style';
import { mountPreviewPopup, previewPopupStyles, type PopupContent, type PopupAnchor } from './preview/popup';
import { mountVisualMathRenderer } from './preview/visual-math';
import { createExtensionContext } from './extension-context';
import { mountExtensionRecoveryNotice } from './extension-recovery';
import { isExtensionContextInvalidated } from './runtime-connection';
import { readOverleafAccount } from './overleaf/account';
import { mountCodexAssistant } from './codex/panel';
import { CodexClient } from './codex/client';
import { CodexCatalogue, desktopChatHint, type CatalogueState } from './codex/catalogue';
import { ANTIGRAVITY_PROVIDER_ID, DEFAULT_CODEX_SETTINGS, codexAccessMode, codexCacheMode, isCodexSelection, sourcePath, validateCodexSettings, type CodexAccessMode, type CodexAnswerQuote, type CodexMessage, type CodexSelection, type CodexCacheInfo } from './codex/types';
import { createProjectCachePage } from './codex/cache-lifecycle';
import { codexStorageKey, loadCodexSettings, saveCodexSettings, saveCodexDefaults, loadCodexMessages, saveCodexMessages, loadCodexPanelPosition, saveCodexPanelPosition, loadCodexClickToCopy, saveCodexClickToCopy, loadCodexCopyToast, saveCodexCopyToast, loadCodexAskForTitle, saveCodexAskForTitle, loadCodexBusyMessageBehavior, saveCodexBusyMessageBehavior } from './codex/storage';
import { createConversationMetadataStore, type ConversationMetadataStore } from './codex/conversation-metadata';
import type { CodexEvent, CodexSettings } from './codex/types';
import { syncCodexProjectSource, type CodexProjectSnapshot } from './codex/context';
import { CodexSourceGuard } from './codex/source-guard';
import { CodexCacheFreshness } from './codex/cache-freshness';
import { mergeConversationHistory } from './codex/history-state';
import { CodexHistorySync } from './codex/history-sync';
import { QueueConflict, QueueSession } from './codex/queue-session';
import { PromptQueue, type CapturedPrompt } from './codex/prompt-queue';

type PreviewResult = { svg?: string; dataUrl?: string; width?: number; height?: number; fallbackText?: string; unresolvedCommands?: string[]; draft?: boolean; diagnostics: string[] };

async function start() {
  const parsedProjectId = /^\/project\/([a-f0-9]{24})(?:\/|$)/.exec(location.pathname)?.[1];
  if (!parsedProjectId) return;
  const projectId: string = parsedProjectId;
  let originalSettings = DEFAULT_SETTINGS;
  let hostPreferences = managedPreferences(null);
  let hasProjectSettings = false;
  const context = createExtensionContext();
  if (!context.alive()) return;
  const model: PanelModel = { settings: DEFAULT_SETTINGS, files: [], index: emptyIndex(), status: '正在读取项目文件…', busy: true, editorReady: false, codex: { ...DEFAULT_CODEX_SETTINGS } };
  const accountId = readOverleafAccount();
  const cachePage=createProjectCachePage(projectId,()=>readOverleafAccount(),context.signal);
  let cacheRevision:string|undefined;
  const codexClient = new CodexClient(projectId, accountId, () => context.invalidate('extension-updated'));
  const provider = () => model.codex?.providerId;
  class SubmissionReviewRequired extends Error {}
  const requestCodex: CodexClient['request'] = async (...args) => {
    const [op,data,onEvent]=args;
    const requestProvider=provider();
    let accessRejected = false, steerRejected = false;
    try {
      if (readOverleafAccount() !== accountId) {
        const message = 'The Overleaf account changed. Refresh this project page before continuing.';
        if (op === 'ask' || op === 'steer') {
          onEvent?.({id:'local',type:'error',notAccepted:true,message});
          throw new SubmissionReviewRequired(message);
        }
        throw new Error(message);
      }
      if (!requestProvider && (op === 'ask' || op === 'steer')) {
        return await codexClient.request(op,data,event=>{
          if (event.type === 'error' && event.notAccepted) {
            accessRejected = event.errorCode === 'access_unverified';
            steerRejected = op === 'steer';
          }
          onEvent?.(event);
        });
      }
      if (op === 'provider-list' || op.startsWith('source-') || !provider()) return await codexClient.request(...args);
      const scoped={...data,providerId:provider()};
      return await (onEvent ? codexClient.request(op,scoped,onEvent) : codexClient.request(op,scoped));
    } catch(error) {
      if (accessRejected) throw new SubmissionReviewRequired(codexText('未能核实访问模式。消息尚未发送，请检查项目设置后重试。','Access mode could not be verified. Nothing was sent. Check the project settings and try again.'));
      if (steerRejected) throw new SubmissionReviewRequired(codexError(error));
      // Ask evaluates the native admission evidence before classifying errors.
      if(context.alive() && requestProvider===provider() && op!=='status' && op!=='provider-list' && op!=='ask')codexCatalogue.reportFailure(error);
      throw error;
    }
  };
  const loadAssistantMessages = () => provider() ? loadCodexMessages(projectId,accountId,provider()) : loadCodexMessages(projectId,accountId);
  const saveAssistantMessages = (messages: CodexMessage[]) => provider() ? saveCodexMessages(projectId,accountId,messages,provider()) : saveCodexMessages(projectId,accountId,messages);
  let codexMessages: CodexMessage[] = [];
  let codexSending = false;
  let codexGeneration = 0;
  let codexReady = false;
  let codexSettingsWrite: Promise<void> | undefined;
  let codexSettingsWriteError = '';
  let codexSettingsRevision = 0;
  type SettingsReview = { access?: string; context?: string; model?: string };
  const pendingReview: Record<'send' | 'defaults', SettingsReview> = { send: {}, defaults: {} };
  let codexCancelled = false;
  let sourceRecoveryWarning = '', cacheFailureMessage = '';
  let codexNativePending = false;
  let codexHistoryBusy = false;
  let nativeHistoryLoaded = false;
  let historyRestoreError = false;
  let activeConversationId: string | undefined;
  // Codex may create a thread before rejecting the first turn. Only this
  // confirmed, still-empty thread can resume a named draft on explicit retry.
  let draftRetryId: string | undefined;
  let historyCursor: string | undefined;
  let syncRevision: string | undefined;
  let remoteConversationState:'idle'|'active'|'unknown'='idle';
  let historySync: CodexHistorySync | undefined;
  const promptQueue=new PromptQueue();
  const queuePendingIds=new Set<string>();
  let queuePreparing=0, queueDraining=false, activeTurnId:string|undefined, activeCanSteer=false;
  let activeAccessMode: CodexAccessMode | undefined;
  function updateSteering() {
    codexPanel.setSteering(activeCanSteer && activeAccessMode === codexAccessMode(model.codex));
  }
  const queueSession=accountId && typeof chrome.runtime.sendMessage==='function'
    ? new QueueSession({projectId,accountId}) : undefined;
  let selectedFile = '';
  let sourceRevealsPending = 0;
  let projectSourceSync: Promise<void> = Promise.resolve();
  const codexText = (zh: string, en: string) => getLocale() === 'zh' ? zh : en;
  const source = new OverleafProjectSource(projectId);
  const texService = new TexPreviewService(projectId, undefined, context.alive);
  let previewIndex: ProjectIndex = emptyIndex();
  let rootPath = '';
  let revision = 0;
  let buildGeneration = 0;
  let indexSignature = '';
  let rebuildTimer: ReturnType<typeof setTimeout>;
  const liveDocuments = new Map<string, string>();
  let snapshotSummary: {count:number; syncedAt:number; mode:ReturnType<typeof codexCacheMode>} | undefined;
  let cacheReadError=false, cachePossiblyStale=false, cacheSavedOnly=false, cacheFailureRevision=0;
  let projectReaderIssue:string|undefined;
  function refreshCacheNotice(){
    if(!context.alive())return;
    codexPanel.setCacheNotice(model.codex?.enabled && model.codex.contextMode==='project'
      ? cacheReadError?'error':cacheSavedOnly?'saved':cachePossiblyStale?'stale':null : null);
  }
  function cacheFailure(){++cacheFailureRevision;cacheReadError=true;refreshCacheNotice();}
  function requireProjectReader(settings:CodexSettings){
    if(settings.contextMode==='project'&&!settings.providerId&&projectReaderIssue)throw new Error(projectReaderIssue);
  }
  function describeCache(info:CodexCacheInfo){
    const when=info.lastSyncedAt?new Date(info.lastSyncedAt*1000).toLocaleString():'—';
    return codexText(`本机源码：${info.snapshotCount} 个版本，${info.totalBytes} 字节。临时 ${info.temporaryCount}，保留 ${info.persistentCount}，旧版保留 ${info.legacyCount}。页面 ${info.pageCount}，受保护任务 ${info.pinCount}。\n最近同步：${when}\n只读镜像：${info.folder||'无'}${info.cleanupPending?'\n清理将在保护条件解除后进行。':''}`,
      `Local source: ${info.snapshotCount} versions, ${info.totalBytes} bytes. Temporary ${info.temporaryCount}; retained ${info.persistentCount}; legacy ${info.legacyCount}. Pages ${info.pageCount}; protected operations ${info.pinCount}.\nLast sync: ${when}\nRead-only mirror: ${info.folder||'none'}${info.cleanupPending?'\nCleanup is pending protected work.':''}`);
  }
  const cacheFreshness=new CodexCacheFreshness({changed:stale=>{cachePossiblyStale=stale;refreshCacheNotice();}});
  function snapshotNote(snapshot: { fileCount?: number; sourceFileCount?: number }) {
    const count = snapshot.fileCount ?? snapshot.sourceFileCount;
    return count ? codexText(`完整项目已同步：${count} 个源文件，可按需读取全文。`, `Complete project synced: ${count} source files available for reading.`) : codexText('完整项目快照可供读取。', 'The complete project snapshot is available for reading.');
  }
  async function captureProjectSnapshot(current: () => boolean, cacheMode: ReturnType<typeof codexCacheMode>, background = false): Promise<CodexProjectSnapshot> {
    try{return await captureProjectSnapshotInner(current,cacheMode,background);}
    catch(error){if(current())cacheFailure();throw error;}
  }
  async function captureProjectSnapshotInner(current: () => boolean, cacheMode: ReturnType<typeof codexCacheMode>, background = false): Promise<CodexProjectSnapshot> {
    const captureRevision=cacheFreshness.beginSync();
    // Capture only the active buffer. Previously visited files may have newer
    // collaborative edits in the fresh ZIP; stale caches must not replace them.
    const activePath = selectedSourcePath(), documents = new Map<string, string>();
    if (activePath || document.querySelector('.cm-editor')) {
      const live = await captureEditorContext({path:activePath,selectedPath:selectedSourcePath,current,signal:context.signal});
      if(live)documents.set(live.path,live.content);
    }
    // Sequential upload acknowledgements leave room for the active answer and
    // history/status requests on the shared native port, including while queuing.
    const operation = projectSourceSync.then(async () => {
      const failureRevision=cacheFailureRevision;
      if (!current()) throw new Error(codexText('对话已改变，项目同步已取消。', 'The conversation changed; project synchronization was cancelled.'));
      if(!background)codexPanel.setStatus(codexText('正在同步完整项目…', 'Syncing the complete project…'));
      let lease:Awaited<ReturnType<typeof cachePage.acquire>>;
      try{lease=await cachePage.acquire();}catch(error){if(current())codexCatalogue.reportFailure(error);throw error;}
      if(!current())throw new Error(codexText('项目同步已取消。','Project synchronization was cancelled.'));
      // A submitted/queued prompt owns its captured retention setting. Later
      // autosaves apply to future prompts, including while this lease or a
      // repair is waiting. Manual sync separately fences mode changes below.
      if(cacheMode==='normal')throw new Error(codexText('普通上下文不下载完整项目。','Normal context does not download the complete project.'));
      const full = await source.captureFull({ liveDocuments: documents, signal: context.signal });
      const result=await syncCodexProjectSource(full, (op, data) => requestCodex(op, op==='source-begin'?{...data,cacheMode,leaseToken:lease.leaseToken}:data), current);
      if(!current()||readOverleafAccount()!==accountId)throw new Error(codexText('项目页面已改变，旧同步结果不再适用。','The project page changed; the old synchronization result no longer applies.'));
      if(failureRevision===cacheFailureRevision){
        cacheReadError=false;
        if(cacheFailureMessage){
          if(sourceRecoveryWarning===cacheFailureMessage)sourceRecoveryWarning='';
          codexPanel.setStatus('',cacheFailureMessage);
          if(model.codexStatus===cacheFailureMessage)model.codexStatus='';
          cacheFailureMessage='';
        }
        snapshotSummary={count:result.fileCount,syncedAt:Date.now(),mode:cacheMode};
      }
      cacheSavedOnly=!!(activePath || document.querySelector('.cm-editor')) && !documents.size;cacheFreshness.synced(full.files,captureRevision);refreshCacheNotice();codexPanel.update();
      return result;
    });
    projectSourceSync = operation.then(() => {}, () => {});
    try { return await operation; }
    catch (error) { throw new Error(codexText('完整项目同步失败。', 'Complete project synchronization failed.') + ' ' + codexError(error)); }
    finally { if (!background && current()) codexPanel.setStatus(codexSending ? codexText('正在思考…', 'Thinking…') : ''); }
  }
  const sourceGuards = new Set<CodexSourceGuard>();
  function guardProjectSnapshot(snapshotId:string,cacheMode:ReturnType<typeof codexCacheMode>,current:()=>boolean,failed:(error:Error)=>void) {
    const guard=new CodexSourceGuard({current,failed,
      check:async()=>{
        let unavailable=false;
        try {
          const event=await requestCodex('source-check',{snapshotId},event=>{if(event.type==='error' && event.errorCode==='source_unavailable')unavailable=true;});
          if(event.type!=='source' || event.snapshotId!==snapshotId)throw new Error('The local connection could not verify this project cache. Update the local connection.');
          return true;
        }catch(error){if(current())cacheFailure();if(unavailable)return false;throw error;}
      },
      repair:()=>captureProjectSnapshot(current,cacheMode,true),
    });
    return guard;
  }
  const signatures = new Map<string, string>();
  let currentFormula: { tex: string; display: boolean; location?: string } | null = null;
  let currentAnchor: PopupAnchor | null = null;
  let presented: {location?:string;content:PopupContent}|undefined;
  let editorFailed = false;
  let renderGeneration = 0;
  let renderer: Promise<typeof import('./preview/render')> | undefined;
  const renderCache = new Map<string, PreviewResult>();
  const draftCache = new Map<string, PreviewResult>();
  const draftRequests = new Map<string,number>();
  let pdfRenderer: Promise<typeof import('./preview/cloud-pdf')> | undefined;
  let rendering = false;
  let pendingPreview = false;
  let pdfAbort: AbortController | undefined;
  let previewFrame = 0;
  let texTimer: ReturnType<typeof setTimeout>;
  let scheduledTexKey = '';
  let lastPreviewError: {key:string;result:PreviewResult} | undefined;
  let previewStatus: {key:string;message:string;previous:string} | undefined;
  function publishPreviewStatus(key:string,message:string) {
    const previous=previewStatus&&model.status===previewStatus.message?previewStatus.previous:model.status;
    previewStatus={key,message,previous};model.status=message;ui.update();
  }
  function clearPreviewStatus(key?:string) {
    if(!previewStatus||key!==undefined&&previewStatus.key!==key)return;
    const owned=previewStatus;previewStatus=undefined;
    // A setting, editor or index operation may have published a newer status.
    // Preview recovery may retire only the message it still owns.
    if(model.status===owned.message){model.status=owned.previous;ui.update();}
  }

  function forgetCacheSummary(){
    snapshotSummary=undefined;cacheRevision=undefined;cacheSavedOnly=cacheReadError=cachePossiblyStale=false;
    cacheFreshness.reset();
    if(cacheFailureMessage){
      codexPanel.setStatus('',cacheFailureMessage);
      if(model.codexStatus===cacheFailureMessage)model.codexStatus='';
      if(sourceRecoveryWarning===cacheFailureMessage)sourceRecoveryWarning='';
      cacheFailureMessage='';
    }
    refreshCacheNotice();codexPanel.update();
  }
  async function onSyncProjectCache() {
    if(!context.alive() || !codexReady || !model.codex?.enabled || model.codex.contextMode!=='project')throw new Error(codexText('请先启用完整项目上下文。','Enable complete project context first.'));
    const generation=codexGeneration,mode=codexCacheMode(model.codex);
    const result=await captureProjectSnapshot(()=>context.alive() && generation===codexGeneration && !!model.codex?.enabled && mode===codexCacheMode(model.codex),mode,true);
    const changed=result.uploadedFileCount??result.fileCount;
    return codexText(`项目缓存已同步：${result.fileCount} 个文件，上传 ${changed} 个，其余复用本机缓存。`,`Project cache synced: ${result.fileCount} files; ${changed} uploaded, the rest reused locally.`);
  }
  async function saveCodex(draft:CodexSettings, restore?:CodexDefaults) {
    codexSettingsRevision++;
    const write = (async () => {
      if (!context.alive()) return;
      const next = projectSettings(draft), previousProvider = provider(), changed = next.providerId !== previousProvider;
      const enabledChanged = next.enabled !== model.codex?.enabled;
      // Model/instruction edits affect future requests. Only source/lifecycle
      // changes need the native connection idle; typing must not await status.
      if(changed && (promptQueue.length || queuePreparing))throw new Error(codexText('请先处理或移除排队消息，再切换模型来源。','Finish or remove queued messages before switching model sources.'));
      const persist=async()=>{
        const previousMode = codexAccessMode(model.codex);
        const previous = model.codex;
        const saved = changed && !restore
          ? await saveCodexSettings(projectId, accountId, next, previousMode, previousProvider ?? null)
          : await saveCodexSettings(projectId, accountId, next, previousMode, previousProvider ?? null, restore, previous);
        if (!context.alive()) return;
        model.codex = saved ?? next;
        // A local edit confirms only the scope the user actually changed.
        for (const review of Object.values(pendingReview)) {
          if (restore || changed || previousMode !== codexAccessMode(next)) delete review.access;
          if (restore || codexCacheMode(previous) !== codexCacheMode(next)) delete review.context;
        }
        if (saved && JSON.stringify(saved)!==JSON.stringify(next)) {
          noteSharedChanges(next, saved, 'observe');
          ui.reconcileCodex(next,saved);
        }
        if (restore) {
          model.codexPanelPosition = restore.panelPosition;
          model.codexAskForTitle = restore.askForTitle;
          model.codexBusyMessageBehavior = restore.busyMessageBehavior;
          model.codexClickToCopy = restore.clickToCopy;
          model.codexCopyToast = restore.copyToast;
          codexPanel.setPosition(restore.panelPosition);
        }
        if (previousMode !== codexAccessMode(next)) updateSteering();
        refreshCacheNotice();
        if (changed) {
          codexGeneration++; codexClient.close(); codexCatalogue.reset();
          activeConversationId=draftRetryId=undefined; codexPanel.setConversation(undefined); historyCursor=undefined; syncRevision=undefined;
          nativeHistoryLoaded=false; historyRestoreError=false;
          codexMessages=await loadAssistantMessages().catch(()=>[]);
          if (!context.alive()) return;
          codexPanel.setMessages(codexMessages); codexPanel.setStatus('');
          codexPanel.setRemoteState('unknown'); codexPanel.setHistoryPaging({hasOlder:false});
          if (next.enabled) await restoreNativeHistory(true);
        }
        if (!next.enabled && (changed || enabledChanged)) {promptQueue.pause();publishQueue();codexClient.close();codexCatalogue.reset();}
      };
      // Reserve the connection before storage awaits so a new send cannot race
      // a source switch and get closed midway through its answer.
      if(changed || enabledChanged)await withCodexHistory(persist);
      else await persist();
      if(!context.alive())return;
      if(model.codex?.enabled && (changed || enabledChanged))void codexCatalogue.refresh();
      codexPanel.update(); if(changed || enabledChanged)historySync?.trigger();
      if (blockedConversationId && blockedConversationId === activeConversationId) renderConnection();
      else { model.codexStatus = codexText('已自动保存。', 'Saved automatically.'); ui.update(); }
    })();
    codexSettingsWrite = write;
    try { await write; codexSettingsWriteError = ''; }
    catch (error) { codexSettingsWriteError = error instanceof Error ? error.message : String(error); throw error; }
    finally { if (codexSettingsWrite === write) codexSettingsWrite = undefined; }
  }
  const ui = mountNativeSettings(() => {
    const managed = Object.keys(hostPreferences.project).length > 0
      || (!hasProjectSettings && Object.keys(hostPreferences.defaults).length > 0);
    return managed ? { ...model, personalToolsOverrides: true, settings: browserForm(model.settings, originalSettings) } : model;
  }, {
    async openProjectCache(){
      const result=await requestCodex('source-cache-open');
      if(!result.cacheInfo)throw new Error('The local helper did not report a source folder.');
      return describeCache(result.cacheInfo);
    },
    async inspectProjectCache(){
      const result=await requestCodex('source-cache-info');
      if(!result.cacheInfo)throw new Error('Update the local helper to inspect retained source.');
      cacheRevision=result.cacheInfo.cacheRevision;return describeCache(result.cacheInfo);
    },
    async clearProjectCache(){
      if(!cacheRevision)throw new Error('Inspect local versions before clearing retained source.');
      const result=await requestCodex('source-cache-clear',{cacheRevision});cacheRevision=undefined;
      if(!result.cacheInfo)throw new Error('The local helper did not confirm source cleanup.');
      if(context.alive()){
        // The helper can keep pinned versions while clearing all others. Never
        // infer from their count that the version shown here was retained.
        const cleared=Date.now();
        forgetCacheSummary();
        if(accountId && chrome.storage.local)try{
          await chrome.storage.local.set({[codexStorageKey(projectId,accountId)+':cache-cleared']:cleared});
        }catch{/* The confirmed local cleanup still succeeded. */}
      }
      return describeCache(result.cacheInfo);
    },
    onSyncProjectCache,
    async save(draft) {
      if(!context.alive())return;
      const base=validateSettings(draft);
      // The panel serializes storage writes. Apply only a persisted snapshot,
      // then let indexing run independently so rapid changes stay responsive.
      await saveSettings(projectId,base);
      if(!context.alive())return;
      const previous=model.settings;
      originalSettings=base;
      hasProjectSettings=true;
      const next=effectiveSettings(base,hostPreferences,hasProjectSettings);
      model.settings=next;
      reflectCloudBinding();
      const needsIndex=previous.rootFile!==next.rootFile || previous.extraFilesMode!==next.extraFilesMode
        || previous.autoFileName!==next.autoFileName || JSON.stringify(previous.extraFiles)!==JSON.stringify(next.extraFiles);
      const sourcesChanged=previous.previewOrder!==next.previewOrder || JSON.stringify(previous.previewSources)!==JSON.stringify(next.previewSources);
      const previewChanged=needsIndex || sourcesChanged || previous.preview!==next.preview
        || previous.previewEngine!==next.previewEngine || previous.texBackend!==next.texBackend || previous.texCompiler!==next.texCompiler;
      if(previewChanged) {
        clearPreviewStatus();
        renderGeneration++;pdfAbort?.abort();void cancelLocalTex();clearTimeout(texTimer);
        renderCache.clear();draftCache.clear();lastPreviewError=undefined;scheduledTexKey='';
      }
      if(sourcesChanged) {
        // Completion keeps every source, but preview command ownership must be
        // rebuilt from enabled definitions so a disabled macro cannot mask a package.
        previewIndex=enrichIndex({...applyPreviewSources(model.index,next),commands:[]});
        indexSignature=JSON.stringify({rootPath,index:previewIndex},(key,value)=>key==='offset'?undefined:value);
        revision++;
      }
      configureEditor(sourcesChanged || previous.preview!==next.preview);
      if(needsIndex)void rebuild();
      else if(previewChanged)schedulePreview();
      ui.update();
    },
    async defaults(draft) { if(!context.alive())return;await saveDefaults(draft);if(!context.alive())return;model.status='已设为默认；已有项目设置保持不变。';ui.update(); },
    async reconnectEditor() {
      await editorConnection.reconnect();
      if(!context.alive())throw new Error('editor-connection-disposed');
      editorFailed=false;
      model.editorReady=true;
      configureEditor(false);
      window.dispatchEvent(new Event('opt:measure'));
      ui.update();
    },
    async refresh() {
      if(!context.alive())return;
      liveDocuments.clear();
      signatures.clear();
      source.invalidate();
      texService.invalidate();
      if(model.settings.previewEngine==='tex')invalidateTexContext();
      await rebuild();
      if(!context.alive())return;
      configureEditor();
      window.dispatchEvent(new Event('opt:request-document'));
      ui.refreshForm();
    },
    async checkLocal() {
      if(!context.alive())return;
      model.localStatus=(await getLocalStatus(() => context.invalidate('extension-updated'))).message;
      if(!context.alive())return;
      ui.update();
    },
    async createCloudProject() {
      if(!context.alive())return;
      if(rendering)throw new Error('正在处理公式预览，请等待完成后再连接共享项目。');
      model.busy=true;model.status='正在连接账号共享预览项目…';ui.update();
      try {
        await texService.prepareSharedProject();
        if(!context.alive())return;
        model.status='共享预览项目已连接；本账号的其他项目会自动复用。';
      } finally {
        if(context.alive()) {
          reflectCloudBinding();model.busy=false;ui.update();schedulePreview();
        }
      }
    },
    saveCodex,
    async restoreCodexDefaults() {
      await prepareCodexSettings('defaults');
      const defaults = await readCodexDefaults(accountId);
      if(!context.alive())return;
      await saveCodex({...defaults.settings, instructions:model.codex?.instructions || ''}, defaults);
      model.codexStatus=codexText('已恢复默认设置，保留了本项目的补充要求。','Defaults restored. Project instructions were kept.');
      ui.update();
    },
    async defaultsCodex() {
      if(!context.alive())return;
      await prepareCodexSettings('defaults');
      await saveCodexDefaults(accountId,{
        settings:validateCodexSettings(model.codex),
        panelPosition:model.codexPanelPosition || 'left',
        busyMessageBehavior:model.codexBusyMessageBehavior || 'queue',
        clickToCopy:model.codexClickToCopy===true,
        copyToast:model.codexCopyToast===true,
        askForTitle:model.codexAskForTitle===true,
      });
      if(!context.alive())return;
      model.codexStatus=codexText('已设为默认；已有项目设置和项目补充要求保持不变。','Default set. Existing project settings and project instructions are unchanged.');ui.update();
    },
    async openCodex() { if(codexReady)await prepareCodexSettings('view'); await refreshProviders(); if(context.alive())await codexCatalogue.refresh(); },
    refreshCodexProviders: refreshProviders,
    async manageCodexProviders() { const result = await chrome.runtime.sendMessage({type:"opt:open-api-settings"}); if (!result?.ok) throw new Error(codexText("暂时无法打开 API 连接设置。","Unable to open API connection settings.")); },
    async checkCodex() { await codexCatalogue.refresh(true); },
    setCodexPosition,
    async setCodexBusyMessageBehavior(behavior){
      if(!context.alive())return;await saveCodexBusyMessageBehavior(projectId,accountId,behavior);if(!context.alive())return;model.codexBusyMessageBehavior=behavior;codexPanel.update();ui.update();
    },
    async setCodexAskForTitle(enabled) {
      if (!context.alive()) return;
      await saveCodexAskForTitle(projectId, accountId, enabled);
      if (!context.alive()) return;
      model.codexAskForTitle = enabled; codexPanel.update(); ui.update();
    },
    async setCodexCopyToast(enabled){
      if(!context.alive())return;await saveCodexCopyToast(projectId,accountId,enabled);if(!context.alive())return;model.codexCopyToast=enabled;codexPanel.update();ui.update();
    },
    async setCodexClickToCopy(enabled) {
      if(!context.alive())return;
      await saveCodexClickToCopy(projectId,accountId,enabled);
      if(!context.alive())return;
      model.codexClickToCopy=enabled;codexPanel.update();ui.update();
    },
  }, context);

  function accessChanged(queued: boolean) {
    const mode = codexAccessLabel(getLocale(), codexAccessMode(model.codex));
    return new SubmissionReviewRequired(queued
      ? codexText(`访问模式已变为「${mode}」。队列已暂停，请恢复原模式后继续，或移除该条并按新模式提问。`, `Access mode changed to ${mode}. Queue paused. Restore its original mode to resume, or remove it and ask again in the new mode.`)
      : codexText(`访问模式已变为「${mode}」。请确认后重新发送。`, `Access mode changed to ${mode}. Review it before sending again.`));
  }
  type SettingsAction = 'send' | 'queued' | 'view' | 'defaults' | 'observe';
  function noteSharedChanges(current:CodexSettings,latest:CodexSettings,action:SettingsAction) {
    const modeChanged = codexAccessMode(current)!==codexAccessMode(latest);
    const modelChanged = current.model!==latest.model || current.effort!==latest.effort ||
      current.apiModel!==latest.apiModel || current.apiEffort!==latest.apiEffort;
    const contextChanged=codexCacheMode(current)!==codexCacheMode(latest);
    if(modeChanged){
      updateSteering();
      if (blockedConversationId) renderConnection();
    }
    if(!modeChanged && !modelChanged && !contextChanged)return;
    const mode=codexCacheMode(latest);
    const scope=mode==='normal'?codexText('附近正文','nearby text'):mode==='persistent'
      ?codexText('完整项目（长期保存）','complete project, kept locally'):codexText('完整项目（按需缓存）','complete project, on-demand cache');
    // A queued check or a review for one turn cannot confirm new defaults.
    // Keep each scope independently, including updates from separate storage events.
    const notices: string[] = [];
    if(modeChanged){
      pendingReview.send.access=accessChanged(false).message;
      notices.push(pendingReview.send.access);
      pendingReview.defaults.access=codexText('访问模式已改变。请核对后再设为默认。','The access mode changed. Review it before setting defaults.');
    }
    if(contextChanged){
      pendingReview.send.context=codexText(`另一页面已将上下文改为「${scope}」。请核对后再发送。`,`Another page changed context to ${scope}. Review before sending.`);
      notices.push(pendingReview.send.context);
      pendingReview.defaults.context=codexText('上下文范围已改变。请核对后再设为默认。','The context scope changed. Review it before setting defaults.');
    }
    if(modelChanged){
      const notice=codexText('另一页面更改了模型或思考强度，请核对输入框下方的选项。','Another page changed the model or reasoning effort. Check the controls below your draft.');
      notices.push(notice);
      if(action==='send' || action==='defaults')pendingReview[action].model=notice;
    }
    if(action==='observe' || action==='view')codexPanel.setStatus(notices.join(' '));
    if(action==='queued' && modeChanged)throw accessChanged(true);
  }
  async function prepareCodexSettings(action:SettingsAction = 'send') {
    // A closed settings dialog can still have queued or failed autosaves. Never
    // turn its visible selection into a request using the previous settings.
    while(context.alive()) {
      await ui.flushCodexSettings();
      if(codexSettingsWrite)await codexSettingsWrite;
      if(codexSettingsWriteError)throw new Error(codexText('助手设置尚未保存，请在设置中重试后再发送。','Assistant settings were not saved. Retry in Settings before sending.')+' '+codexSettingsWriteError);
      const current=model.codex, revision=codexSettingsRevision;
      const latest=await loadCodexSettings(projectId,accountId);
      // A new (possibly debounced) draft or failed write may have appeared while
      // storage was being read. Drain it and discard that older read snapshot.
      await ui.flushCodexSettings();
      if(codexSettingsWrite || codexSettingsRevision!==revision || model.codex!==current)continue;
      if(!context.alive())break;
      // Model and effort are project settings shared with other open pages.
      // A provider/lifecycle change needs the existing history transition instead
      // of silently sending a visible conversation to a different backend.
      if(latest.providerId!==current?.providerId || latest.enabled!==current?.enabled)
        throw new Error(codexText('另一个页面更改了助手的模型来源或启用状态。请刷新此项目页后再发送；草稿已保留。','Another page changed the assistant model source or enabled state. Refresh this project page before sending; your draft was kept.'));
      if(JSON.stringify(latest)!==JSON.stringify(current)){
        model.codex=latest;refreshCacheNotice();codexPanel.update();ui.refreshForm();ui.update();
        if(current)noteSharedChanges(current,latest,action);
      }
      if(action==='send' || action==='defaults'){
        const notice=Object.values(pendingReview[action]).join(' ');
        if(notice){
          pendingReview[action]={};
          throw new SubmissionReviewRequired(notice);
        }
      }
      return;
    }
    throw new Error(codexText('页面连接已关闭。','The page connection has closed.'));
  }
  function checkCapturedAccess(settings: CodexSettings, queued: boolean) {
    if (codexAccessMode(settings) !== codexAccessMode(model.codex)) throw accessChanged(queued);
  }

  async function refreshProviders() {
    await historySync?.whenIdle(); await codexCatalogue.whenIdle();
    if (!context.alive() || codexSending || codexHistoryBusy) return;
    try { const event=await requestCodex('provider-list'); if (context.alive()) { model.codexProviders=event.profiles ?? []; model.codexProvidersError=undefined; } }
    catch (error) { if(context.alive())model.codexProvidersError=codexError(error); }
    if(context.alive())ui.update();
  }

  // The catalogue describes the local service. A Desktop handoff failure is
  // specific to one conversation and must survive unrelated service checks.
  let serviceState: CatalogueState = { loading: false, connection: 'unknown' };
  let blockedConversationId: string | undefined, desktopFailureNotice: string | undefined;
  let desktopHandoffOnly = false;
  function handoffHint() {
    return codexAccessMode(model.codex) === 'project' ? desktopChatHint(getLocale())
      : codexText('其他客户端正占用此对话。桌面转发不支持当前访问模式，等其他工作完成后，请完全退出占用该对话的客户端再重试。',
          'This chat is in use. Desktop handoff cannot apply this access mode. When other work is done, quit the client holding the chat and retry.');
  }
  function clearDesktopBlock() {
    blockedConversationId = undefined;
    desktopHandoffOnly = false;
    if (desktopFailureNotice) codexPanel.setStatus('', desktopFailureNotice);
    desktopFailureNotice = undefined;
  }
  function selectConversation(id: string | undefined, title?: string, started = false) {
    const previous = activeConversationId;
    draftRetryId = undefined;
    activeConversationId = id;
    codexPanel.setConversation(id, title, started);
    if (!blockedConversationId || previous === id && id === blockedConversationId) return;
    // An initial status can arrive before history identifies the visible chat.
    if (id !== blockedConversationId) clearDesktopBlock();
    renderConnection();
  }
  function renderConnection() {
    const state = serviceState;
    const desktopBlocked = !provider() && !!blockedConversationId && blockedConversationId === activeConversationId
      && (!desktopHandoffOnly || codexAccessMode(model.codex) !== 'project');
    if (desktopHandoffOnly && !desktopBlocked && desktopFailureNotice) {
      codexPanel.setStatus('', desktopFailureNotice);
      desktopFailureNotice = undefined;
    }
    const desktopIssue = desktopBlocked ? (state.connection === 'connected'
      ? codexText('本机服务正常。', 'The local service is available. ') : '') + handoffHint() : undefined;
    const projectIssue=model.codex?.contextMode==='project'?(cacheReadError?codexText('项目同步失败。请同步项目缓存后重试；本机后台检查不能替代项目同步。','Project synchronization failed. Sync the project cache before retrying; checking the local service does not synchronize the project.'):projectReaderIssue):undefined;
    model.codexStatus = state.loading
      ? codexText('正在读取模型连接…', 'Loading model connection…')
      : model.codexModelsError || [desktopIssue, projectIssue].filter(Boolean).join(' ') || (provider()?state.message:state.connection==='connected'?codexText('本机 Codex 后台已检查；模型调用尚未通过本次检查验证。','The local Codex service was checked; this check did not verify a model inference request.'):undefined) || '';
    codexPanel.setConnection({state:state.connection ?? 'unknown', desktopBlocked, message:state.error ? connectionSummary(state.error)+(state.connection==='reconnecting'?codexText(' · 重连中…',' · Reconnecting…'):'') : undefined, detail:state.diagnostic || state.error,
      connectionKind:state.connectionKind,projectReaderReady:state.projectReaderReady,readerError:state.readerError,checkedAt:state.checkedAt});
    ui.update();
  }
  const codexCatalogue = new CodexCatalogue(
    () => requestCodex('status'),
    () => codexSending || codexHistoryBusy || !!historySync?.busy,
    state => {
      if (!context.alive()) return;
      serviceState = state;
      if(state.connection==='unknown'){projectReaderIssue=undefined;clearDesktopBlock();}
      if(state.connection==='connected'){
        projectReaderIssue=provider()||state.projectReaderReady===true?undefined:state.readerError||codexText('本机连接尚未验证项目读取工具。请更新辅助程序并重新检查；普通上下文仍可使用。','The local connection has not verified project reading tools. Update the helper and check again; Normal context remains available.');
        if (!provider() && state.connectionKind === 'standalone' && state.conversationId &&
            (state.conversationId === activeConversationId || !activeConversationId && !nativeHistoryLoaded)) {
          if (state.conversationRoute === 'blocked' || state.conversationRoute === 'desktop') {
            // The legacy owner can accept Project only. Remember this distinction
            // so settings changes update the badge without another network check.
            desktopHandoffOnly = state.conversationRoute === 'desktop';
            blockedConversationId = state.conversationId;
          } else if (state.conversationRoute === 'unlocked') clearDesktopBlock();
        }
      }
      model.codexModels = state.models;
      model.codexModelsLoading = state.loading;
      model.codexModelsError = state.error ? codexError(new Error(state.error)) : undefined;
      renderConnection();
      codexPanel.update();
    },
    Date.now,
    () => context.alive() && codexReady && !!model.codex?.enabled && document.visibilityState === 'visible',
  );

  function connectionSummary(message:string):string {
    if(/native messaging host.*not found|specified native messaging host|(?:native (?:messaging )?host|(?:local )?Codex helper).*not registered|helper not detected/i.test(message)) return codexText('未检测到本机连接程序','Helper not detected');
    if(/workspace (?:routing|connection)|account.*(?:discovery|connection|routing).*timed out/i.test(message)) return codexText('账号连接超时','Timed out');
    if(/sign in|signed in|log in/i.test(message)) return codexText('请先登录','Sign in required');
    return codexText('连接暂时中断','Connection interrupted');
  }
  function codexError(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    if (getLocale()==='zh') {
      const translated=translateRuntimeText(message,'zh');
      if (translated!==message) return translated;
    }
    if (message.startsWith('The saved model source could not be verified.')) return codexText('无法确认本项目已保存的模型来源。请保留草稿，刷新页面后核对设置。', message);
    if (/workspace (?:routing discovery|connection) timed out|account.*(?:discovery|connection|routing).*timed out/i.test(message)) return codexText('Codex 账号连接超时；恢复连接后即可加载模型列表。','Codex account connection timed out. Models will load when the connection recovers.');
    if (/native messaging host.*not found|specified native messaging host|(?:native (?:messaging )?host|(?:local )?Codex helper).*not registered/i.test(message)) return codexText('未检测到本机 Codex/API 连接程序。请在助手设置中查看安装说明。', 'Codex/API helper not detected. See installation instructions in assistant settings.');
    if (/Codex is still holding this conversation/i.test(message)) return codexText('Codex 桌面仍占用这个对话。历史会继续同步；目前请在 Codex 续聊，或等待它释放会话后再从这里发送。', message);
    if (/New messages arrived from Codex/i.test(message)) return codexText('Codex 中有新消息。请等待对话同步后再发送，输入的问题已保留。', message);
    return message.slice(0, 1500);
  }
  async function setCodexPosition(position: 'left' | 'right') {
    if(!context.alive())return;
    await saveCodexPanelPosition(projectId, accountId, position);
    if(!context.alive())return;
    model.codexPanelPosition=position;codexPanel.setPosition(position);ui.update();
  }
  async function withCodexHistory<T>(read: () => Promise<T>): Promise<T> {
    if(!context.alive() || codexSending || codexHistoryBusy)throw new Error(codexText('请等待当前操作完成。','Wait for the current operation to finish.'));
    if(!codexReady)throw new Error(codexText('项目仍在载入，请稍后重试。','The project is still loading. Try again shortly.'));
    codexHistoryBusy=true;model.codexBusy=true;codexPanel.setBusy(true,'history');ui.update();
    try{
      await historySync?.whenIdle();await codexCatalogue.whenIdle();
      if(!context.alive())throw new Error(codexText('页面连接已关闭。','The page connection has closed.'));
      return await read();
    }
    finally{codexHistoryBusy=false;model.codexBusy=false;if(context.alive()){codexPanel.setBusy(false);ui.update();codexCatalogue.resume();historySync?.schedule();}}
  }
  function applyRemoteState(page: CodexEvent) {
    syncRevision=page.syncRevision;
    remoteConversationState=page.remoteState ?? 'idle';
    if(page.syncPending)codexPanel.setRemoteState(remoteConversationState,true);
    else codexPanel.setRemoteState(remoteConversationState);
    if(historyRestoreError && page.remoteState!=='unknown'){historyRestoreError=false;codexPanel.setStatus('');}
  }
  function applyHistory(page: CodexEvent) {
    if(!context.alive() || page.type!=='history')return;
    selectConversation(page.conversationId ?? page.activeConversationId, page.conversationTitle);
    historyCursor=page.nextCursor;nativeHistoryLoaded=true;
    applyRemoteState(page);
    codexMessages=page.messages ?? [];codexPanel.setMessages(codexMessages);
    codexPanel.setHistoryPaging({hasOlder:!!historyCursor});
  }
  async function restoreNativeHistory(connectionReserved = false) {
    const read=async()=>{applyHistory(await requestCodex('history-read'));};
    try{if(connectionReserved)await read();else await withCodexHistory(read);}
    catch(error){if(context.alive()){historyRestoreError=true;codexPanel.setRemoteState('unknown');codexPanel.setStatus(codexText('本机历史暂时无法读取，可在对话历史中重试。','Local history is unavailable. Retry from Conversation history.')+' '+codexError(error));}}
  }
  async function newCodexChat() {
    if(promptQueue.length || queuePreparing)throw new Error(codexText('请先处理或移除排队消息，再新建对话。','Finish or remove queued messages before starting a conversation.'));
    if (!context.alive() || codexSending || codexHistoryBusy) return;
    if (!codexReady) throw new Error(codexText('项目仍在载入，请稍后重试。', 'The project is still loading. Try again shortly.'));
    codexSending = true; model.codexBusy = true; codexPanel.setBusy(true,'history'); ui.update();
    try {
      await historySync?.whenIdle();
      await codexCatalogue.whenIdle();
      if(!context.alive())return;
      await requestCodex('new-chat');
      if (!context.alive()) return;
      codexMessages = []; codexPanel.setMessages([]);
      selectConversation(undefined);historyCursor=undefined;nativeHistoryLoaded=true;
      syncRevision=undefined;remoteConversationState='idle';codexPanel.setRemoteState('idle');
      codexPanel.setHistoryPaging({hasOlder:false});
      await saveAssistantMessages([]).catch(() => {});
      model.codexStatus = codexText('已开始此项目的新对话。', 'A new conversation is ready for this project.');
      codexPanel.setStatus(model.codexStatus);
    } finally {
      codexSending = false; model.codexBusy = false;
      if (context.alive()) { codexPanel.setBusy(false); ui.update(); codexCatalogue.resume(); }
    }
  }
  async function sendCodexQuestion(question: string, selection?: CodexSelection, answerQuote?: CodexAnswerQuote, prepared?:CapturedPrompt) {
      if (!context.alive() || codexSending || codexHistoryBusy || !model.codex?.enabled) throw new Error(codexText('请等待当前操作完成。','Wait for the current operation to finish.'));
      await prepareCodexSettings(prepared ? 'queued' : 'send');
      if (prepared) checkCapturedAccess(prepared.settings, true);
      if (!context.alive() || codexSending || codexHistoryBusy || !model.codex?.enabled) throw new Error(codexText('请等待当前操作完成。','Wait for the current operation to finish.'));
      if(prepared && (prepared.providerId!==provider() || prepared.conversationId!==activeConversationId))throw new Error(codexText('排队消息属于其他对话，请检查后再发送。','The queued message belongs to another conversation. Review it before sending.'));
      if(prepared?.settings.contextMode==='project' && !prepared.snapshotId)throw new Error(codexText('此旧消息仅保存了项目节选。请复制问题、移除旧消息并重新提问，以读取完整项目。','This older queued message contains only excerpts. Copy the question, remove this entry and ask again to capture the complete project.'));
      if (!codexReady) throw new Error(codexText('项目仍在载入，请稍后重试。', 'The project is still loading. Try again shortly.'));
      question = question.trim(); if (!question) return;
      if (question.length > 16_000) throw new Error(codexText('问题超过 16000 字符，请缩短后发送。', 'Please keep the question under 16,000 characters.'));
      const generation = ++codexGeneration;
      sourceRecoveryWarning='';
      codexCancelled = false; codexNativePending = false;
      if(!promptQueue.length)promptQueue.resume();
      codexSending = true; model.codexBusy = true; codexPanel.setBusy(true); ui.update();
      const settings = prepared?.settings ?? validateCodexSettings(model.codex);
      const quotedSelection = selection ? { ...selection, before: '', after: '' } : undefined;
      const quotedAnswer = answerQuote ? { ...answerQuote } : undefined;
      const previousMessages = codexMessages;
      const questionMessage: CodexMessage = { role: 'user', text: question, ...(quotedSelection ? { selection: quotedSelection } : {}), ...(quotedAnswer ? { answerQuote: quotedAnswer } : {}) };
      const answerMessage: CodexMessage = { role: 'assistant', text: '' };
      codexMessages = [...previousMessages, questionMessage, answerMessage];
      if (quotedAnswer) codexPanel.appendMessage('user', question, quotedSelection, quotedAnswer);
      else codexPanel.appendMessage('user', question, quotedSelection);
      codexPanel.appendMessage('assistant', '');
      codexPanel.setStatus(model.codexModelsLoading
        ? codexText('正在连接本机 Codex…', 'Connecting to local Codex…')
        : codexText('正在整理项目上下文…', 'Preparing project context…'));
      let text = '', completed = false, submitted = false, accepted = false, rejected = false, structuredResponse = false;
      let desktopRejected = false;
      const acceptTurn = () => {
        if (accepted) return;
        accepted = true;
        if (blockedConversationId) { clearDesktopBlock(); renderConnection(); }
      };
      const showAnswer = () => {
        if (structuredResponse) codexPanel.setAssistantResponse({ text: answerMessage.text, activity: answerMessage.activity, activityStatus: answerMessage.activityStatus });
        else codexPanel.setAssistantText(answerMessage.text);
      };
      let rollbackMessages = previousMessages;
      const stoppedBeforeSend = () => new SubmissionReviewRequired(codexText('已停止，问题尚未发送。', 'Stopped before sending.'));
      const stillPreparing = () => {
        if (!context.alive() || generation !== codexGeneration) return false;
        if (codexCancelled) throw stoppedBeforeSend();
        return true;
      };
      try {
        // Show the question and its quote immediately, including while the native
        // catalogue is loading. A second window may have extended the history.
        // Browser storage is only a fast display cache. Never replace a loaded
        // native conversation (including its earlier pages) with that excerpt.
        let latest = nativeHistoryLoaded ? previousMessages : await loadAssistantMessages().catch(() => previousMessages);
        rollbackMessages = latest;
        if (!stillPreparing()) return;
        if (JSON.stringify(latest) !== JSON.stringify(previousMessages)) {
          codexMessages = [...latest, questionMessage, answerMessage];
          codexPanel.setMessages(codexMessages);
        }
        await historySync?.whenIdle();
        await codexCatalogue.whenIdle();
        if (!stillPreparing()) return;
        if(accountId){
          const current=await requestCodex('history-read');
          if (!stillPreparing()) return;
          if(current.type==='history'){
            const merged=mergeConversationHistory(activeConversationId,previousMessages,historyCursor,current);
            // Do not silently attach the visible draft or its name to a chat
            // another tab selected since this page last loaded history.
            const retryDraft = !!draftRetryId && merged.id === draftRetryId && !merged.messages.length && !prepared;
            if (prepared && prepared.conversationId !== merged.id) {
              throw new SubmissionReviewRequired(codexText('其他窗口切换了对话，队列已暂停。请在该窗口切回原对话后再继续。',
                'Another window switched conversations. Queue paused. Switch back to the original conversation there before resuming.'));
            }
            if (nativeHistoryLoaded && merged.id !== activeConversationId && !prepared && !retryDraft) {
              throw new Error(codexText('另一个窗口切换了对话，请在此页重新选择对话或新建对话。',
                'Another window changed the conversation. Select a conversation or start a new one here.'));
            }
            if (!retryDraft) selectConversation(merged.id, current.conversationTitle);
            historyCursor=merged.cursor;nativeHistoryLoaded=true;
            applyRemoteState(current);
            latest=merged.messages;
            rollbackMessages=latest;
            if(JSON.stringify(latest)!==JSON.stringify(previousMessages)){
              codexMessages=[...latest,questionMessage,answerMessage];codexPanel.setMessages(codexMessages);
            }
            codexPanel.setHistoryPaging({hasOlder:!!historyCursor});
            if(current.remoteState==='active')throw new Error(provider() ? codexText('另一个窗口正在回复这个对话，请等待完成后再发送。','This conversation is answering in another window. Wait for it to finish.') : codexText('Codex 桌面正在回复这个对话，请等待完成后再发送。','Codex is replying to this conversation on the desktop. Wait for it to finish.'));
            if(current.remoteState==='unknown')throw new Error(codexText('暂时无法确认最新对话，请同步成功后再发送。','The latest conversation is unavailable. Wait for synchronization before sending.'));
          }
        }
        let files: Array<{ path: string; content: string }> = [];
        let note = '', snapshotId: string | undefined;
        if(prepared){files=prepared.files;snapshotId=prepared.snapshotId;note=prepared.note;}
        else if (settings.contextMode === 'project') {
          const result = await captureProjectSnapshot(() => context.alive() && generation === codexGeneration && !codexCancelled,codexCacheMode(settings));
          snapshotId = result.snapshotId; note = snapshotNote(result);
        }
        if(snapshotId){
          const guard=guardProjectSnapshot(snapshotId,codexCacheMode(settings),()=>context.alive() && generation===codexGeneration && !codexCancelled,error=>{
            cacheFailure();
            sourceRecoveryWarning=codexText('项目缓存恢复未完成：','Project cache recovery did not complete: ')+codexError(error);
            cacheFailureMessage=sourceRecoveryWarning;codexPanel.setStatus(sourceRecoveryWarning);
          });
          sourceGuards.add(guard);await guard.ensure();guard.start();
        }
        if (!stillPreparing()) return;
        // Synchronizing a large project can take time. Keep the captured
        // prompt, but never send it under stale or silently expanded access.
        await prepareCodexSettings(prepared ? 'queued' : 'send');
        if (!stillPreparing()) return;
        checkCapturedAccess(settings, !!prepared);
        requireProjectReader(settings);
        codexPanel.setStatus(note || (provider() ? codexText('正在思考…','Thinking…') : codexText('Codex 正在思考…', 'Codex is thinking…')));
        codexNativePending = true;
        submitted = true;
        const result = await requestCodex('ask', { question, selection, ...(quotedAnswer ? { answerQuote: quotedAnswer } : {}), files, ...(snapshotId ? { snapshotId } : {}), settings, ...(accountId?{expectedConversationId:activeConversationId??draftRetryId??null}:{}),...(syncRevision?{expectedSyncRevision:syncRevision}:{}) }, event => {
          if (!context.alive() || generation !== codexGeneration) return;
          // A stop can race with native admission. Keep evidence even after
          // stopping, without painting late stream fragments.
          if (event.type === 'started' || event.type === 'delta' || event.type === 'response') acceptTurn();
          if (codexCancelled && event.type !== 'error') return;
          if (event.type === 'error' && event.notAccepted === true) {
            rejected = true;
            // Both Codex and an API helper can reserve an empty chat before
            // the first turn is admitted. Switching providers clears this id.
            if (!accepted && !activeConversationId && event.conversationId && !event.errorCode) {
              draftRetryId = event.conversationId;
            }
            if (!codexCancelled && !provider() && !accepted && event.errorCode === 'desktop_unavailable' && event.conversationId &&
                (event.conversationId === activeConversationId || !activeConversationId && !nativeHistoryLoaded)) {
              desktopRejected = true;
              blockedConversationId = event.conversationId;
              desktopHandoffOnly = false;
              selectConversation(event.conversationId);
              renderConnection();
            }
          }
          if (codexCancelled) return;
          if (event.type === 'error' && event.errorCode === 'source_unavailable') cacheFailure();
          if (event.type === 'started' && event.threadId) {
            selectConversation(event.threadId, !activeConversationId ? question.replace(/\s+/g,' ').slice(0,72) : undefined, true);
            nativeHistoryLoaded=true;activeTurnId=event.turnId;
            activeAccessMode=codexAccessMode(settings);activeCanSteer=!!event.canSteer && !!activeTurnId;
            updateSteering();promptQueue.bindConversation(provider(),event.threadId);publishQueue();
          }
          if (event.type === 'response') {
            structuredResponse = true;
            text = event.text ?? ''; answerMessage.text = text;
            answerMessage.activity = event.activity ?? ''; answerMessage.activityStatus = event.activityStatus;
            showAnswer();
          }
          // Legacy API streams remain append-only. Once authoritative snapshots
          // arrive, a delayed legacy delta cannot duplicate either channel.
          if (event.type === 'delta' && !structuredResponse) { text += event.text || ''; answerMessage.text = text; showAnswer(); }
        });
        if (!context.alive() || generation !== codexGeneration) return;
        completed = true;
        if (!activeConversationId && result.threadId && !codexCancelled) {
          selectConversation(result.threadId, question.replace(/\s+/g,' ').slice(0,72), true);
          nativeHistoryLoaded = true;
        }
        if (!codexCancelled) acceptTurn();
        text = result.text ?? text; answerMessage.text = text;
        if (result.activity !== undefined) { structuredResponse = true; answerMessage.activity = result.activity; }
        if (result.activityStatus !== undefined) { structuredResponse = true; answerMessage.activityStatus = result.activityStatus; }
        if (structuredResponse) answerMessage.activityStatus = codexCancelled ? 'interrupted' : answerMessage.activityStatus === 'interrupted' ? 'interrupted' : 'completed';
        showAnswer();
        codexPanel.setStatus(codexCancelled ? codexText('已停止。', 'Stopped.') : sourceRecoveryWarning || (snapshotSummary && !prepared ? '' : note));
      } catch (error) {
        if (context.alive() && generation === codexGeneration) {
          // Roll back only requests that never left this page or were explicitly
          // rejected before admission. Lost acknowledgements remain uncertain.
          const unsent = !submitted || rejected && !accepted && !text && !answerMessage.activity;
          if (unsent) {
            codexMessages = rollbackMessages;
            codexPanel.setMessages(codexMessages);
            // A rejected submit restores the draft and both kinds of quote.
            if (codexCancelled) throw stoppedBeforeSend();
          }
          if (codexCancelled) return;
          if (desktopRejected && unsent) {
            desktopFailureNotice = codexText('问题尚未发送。', 'The question was not sent. ') + handoffHint();
            codexPanel.setStatus(desktopFailureNotice);
            throw new SubmissionReviewRequired(desktopFailureNotice);
          }
          if (error instanceof SubmissionReviewRequired && unsent) throw error;
          if (submitted) codexCatalogue.reportFailure(error);
          model.codexStatus = codexError(error)+(submitted?'':codexText(' 问题尚未发送，草稿与引用已保留。',' The question was not sent. Your draft and quotations were kept.'));
          if(cacheReadError && !submitted && /^(?:完整项目同步失败|Complete project synchronization failed)/.test(model.codexStatus))
            cacheFailureMessage=model.codexStatus;
          codexPanel.setStatus(model.codexStatus);
          if (prepared && unsent) throw new SubmissionReviewRequired(model.codexStatus);
          throw new Error(model.codexStatus);
        }
      } finally {
        for(const guard of sourceGuards)guard.stop();sourceGuards.clear();
        if (context.alive() && generation === codexGeneration) {
          if (structuredResponse && (!completed || codexCancelled)) { answerMessage.activityStatus = 'interrupted'; showAnswer(); }
          if (completed || (codexCancelled || accepted) && (text || answerMessage.activity)) await saveAssistantMessages(codexMessages).catch(() => {});
          if(!completed || codexCancelled)promptQueue.pause();
          activeTurnId=undefined;activeAccessMode=undefined;activeCanSteer=false;updateSteering();publishQueue();
          codexNativePending = false; codexSending = false; model.codexBusy = false; codexPanel.setBusy(false); ui.update();
          if (codexCancelled) codexPanel.setStatus(codexText('已停止。', 'Stopped.'));
          codexCatalogue.resume();
          historySync?.trigger();
          void drainQueue();
        }
      }
  }
  function saveQueue() {
    return queueSession?.save(promptQueue.snapshot()) ?? Promise.resolve();
  }
  function queueConflictNotice(){
    return codexText('另一页面正在处理同一队列。已暂停，未重复发送。请在原页面检查后继续。','Another tab changed this queue. Paused to avoid sending twice. Check the other tab before continuing.');
  }
  function publishQueue(persist=true) {
    codexPanel.setQueue(promptQueue.items.filter(item=>!queuePendingIds.has(item.id)),promptQueue.paused);
    if(persist)void saveQueue().catch(error=>{
      if(!context.alive())return;promptQueue.pause();codexPanel.setQueue(promptQueue.items.filter(item=>!queuePendingIds.has(item.id)),true);
      codexPanel.setStatus(error instanceof QueueConflict ? queueConflictNotice() : codexText('排队消息暂时无法保存在浏览器中，队列已暂停。请保留文本后再刷新。','Queued messages could not be saved in this browser. The queue is paused; keep the text before refreshing.'));
    });
  }
  async function capturePrompt(question:string,selection?:CodexSelection,answerQuote?:CodexAnswerQuote):Promise<CapturedPrompt>{
    if(!codexReady || !model.codex?.enabled || !context.alive())throw new Error(codexText('项目仍在载入，请稍后重试。','The project is still loading. Try again shortly.'));
    await prepareCodexSettings();
    if(!model.codex?.enabled || !context.alive())throw new Error(codexText('项目仍在载入，请稍后重试。','The project is still loading. Try again shortly.'));
    question=question.trim();if(!question || question.length>16_000)throw new Error(codexText('问题需为 1–16000 个字符。','Keep the question between 1 and 16,000 characters.'));
    const generation=codexGeneration, settings=validateCodexSettings(model.codex),providerId=provider();
    const prompt:CapturedPrompt={question,settings,providerId,conversationId:activeConversationId,selection:selection?{...selection}:undefined,answerQuote:answerQuote?{...answerQuote}:undefined,files:[],note:''};
    if(settings.contextMode==='project'){
      const result=await captureProjectSnapshot(()=>context.alive() && !!model.codex?.enabled && generation===codexGeneration && providerId===provider(),codexCacheMode(settings));
      prompt.snapshotId=result.snapshotId;prompt.sourceFileCount=result.fileCount;prompt.sourceTotalBytes=result.totalBytes;prompt.note=snapshotNote(result);
    }
    if(!context.alive() || !model.codex?.enabled || generation!==codexGeneration || providerId!==provider())throw new Error(codexText('对话已改变，问题尚未加入队列。','The conversation changed. The question has not been queued.'));
    // The first turn may have acquired its conversation ID during collection.
    if(!prompt.conversationId)prompt.conversationId=activeConversationId;
    return prompt;
  }
  async function queueQuestion(question:string,selection?:CodexSelection,answerQuote?:CodexAnswerQuote){
    queuePreparing++;
    try{
      const id=promptQueue.add(await capturePrompt(question,selection,answerQuote));queuePendingIds.add(id);
      try{await saveQueue();}catch(error){queuePendingIds.delete(id);promptQueue.remove(id);promptQueue.pause();publishQueue(false);throw new Error(error instanceof QueueConflict ? queueConflictNotice() : codexText('无法保存排队消息，问题与选区已保留。请检查浏览器存储后重试。','Could not save the queued message. Your question and selection were kept; check browser storage and try again.'));}
      queuePendingIds.delete(id);publishQueue(false);
    }
    finally{queuePreparing--;void drainQueue();}
  }
  async function steerQuestion(question:string,selection?:CodexSelection,answerQuote?:CodexAnswerQuote,prepared?:CapturedPrompt,onSubmit?:()=>void){
    const turnId=activeTurnId,conversationId=activeConversationId;
    if(!codexSending || !activeCanSteer || !turnId || !conversationId || provider())throw new Error(codexText('当前回复不支持引导，请使用排队。','This reply cannot be steered. Queue the follow-up instead.'));
    queuePreparing++;
    let sourceGuard:CodexSourceGuard|undefined,steerAccepted=false;
    try{
      const prompt=prepared ?? await capturePrompt(question,selection,answerQuote);
      if(prompt.settings.contextMode==='project' && !prompt.snapshotId)throw new Error(codexText('此旧消息仅保存了项目节选。请复制问题、移除旧消息并重新提问，以读取完整项目。','This older queued message contains only excerpts. Copy the question, remove this entry and ask again to capture the complete project.'));
      if(prompt.providerId!==provider() || prompt.conversationId!==conversationId)throw new Error(codexText('排队消息属于其他对话，请检查后再发送。','The queued message belongs to another conversation. Review it before sending.'));
      if(prompt.snapshotId){
        const generation=codexGeneration;
        sourceGuard=guardProjectSnapshot(prompt.snapshotId,codexCacheMode(prompt.settings),()=>context.alive() && codexSending && generation===codexGeneration && !codexCancelled,error=>{
          cacheFailure();
          sourceRecoveryWarning=codexText('引导消息的项目缓存恢复未完成：','The steering message cache could not be restored: ')+codexError(error);
          cacheFailureMessage=sourceRecoveryWarning;codexPanel.setStatus(sourceRecoveryWarning);
        });
        sourceGuards.add(sourceGuard);await sourceGuard.ensure();
      }
      await prepareCodexSettings(prepared ? 'queued' : 'send');
      if(!context.alive() || codexCancelled || !codexSending || turnId!==activeTurnId || conversationId!==activeConversationId || !activeCanSteer)throw new Error(codexText('这一轮已结束，补充内容尚未发送。请使用排队或发送。','The turn ended. Your addition was not sent; queue or send it instead.'));
      checkCapturedAccess(prompt.settings, !!prepared);
      if (codexAccessMode(prompt.settings) !== activeAccessMode)
        throw new Error(codexText('本轮使用其他访问模式。请等待回复完成后再发送。','This reply uses a different access mode. Wait until it finishes before sending.'));
      requireProjectReader(prompt.settings);
      onSubmit?.();
      const result=await requestCodex('steer',{question:prompt.question,selection:prompt.selection,answerQuote:prompt.answerQuote,files:prompt.files,...(prompt.snapshotId?{snapshotId:prompt.snapshotId}:{}),settings:prompt.settings,expectedConversationId:conversationId,expectedTurnId:turnId});
      if(!context.alive())return;
      if(result.type!=='steered' || result.threadId!==conversationId)throw new Error(codexText('无法确认补充内容是否被接收，请检查对话；不会自动重发。','The addition could not be confirmed. Check the conversation; it will not be resent automatically.'));
      steerAccepted=true;sourceGuard?.start();
      const item:CodexMessage={role:'user',text:prompt.question,...(result.userMessageId?{messageId:result.userMessageId}:{}),...(prompt.selection?{selection:{...prompt.selection,before:'',after:''}}:{}),...(prompt.answerQuote?{answerQuote:prompt.answerQuote}:{})};
      if(conversationId===activeConversationId && !codexMessages.some(message=>item.messageId && message.messageId===item.messageId)){
        if(codexSending && activeTurnId===turnId){codexMessages.splice(Math.max(0,codexMessages.length-1),0,item);codexPanel.insertSteeringMessage(item);}
        else{codexMessages.push(item);codexPanel.insertSteeringMessage(item,false);}
        await saveAssistantMessages(codexMessages).catch(()=>{});
      }
      if(!codexSending){await historySync?.whenIdle();if(context.alive() && conversationId===activeConversationId)historySync?.trigger();}
    }catch(error){promptQueue.pause();publishQueue();throw error;}finally{if(sourceGuard && !steerAccepted){sourceGuard.stop();sourceGuards.delete(sourceGuard);}queuePreparing--;void drainQueue();}
  }
  async function steerQueuedQuestion(id:string){
    if(!context.alive() || !model.codex?.enabled || !codexSending || !activeCanSteer || provider())throw new Error(codexText('当前回复不支持引导，消息仍在队列中。','This reply cannot be steered. The message remains queued.'));
    const turnId=activeTurnId,conversationId=activeConversationId;
    const item=promptQueue.beginItem(id,provider(),conversationId);
    if(!item)throw new Error(codexText('此消息已在处理或需要检查，不能重复发送。','This message is being processed or needs review; it cannot be sent again.'));
    let submitted=false;
    queuePreparing++;publishQueue(false);
    try{
      // Persist the admission marker before dispatch so another window cannot
      // drain the same item while it is being promoted into the active turn.
      await saveQueue();
      if(!context.alive() || turnId!==activeTurnId || conversationId!==activeConversationId)throw new Error(codexText('这一轮已结束，消息仍保留在队列中。','The turn ended. The message remains queued.'));
      await steerQuestion(item.prompt.question,item.prompt.selection,item.prompt.answerQuote,item.prompt,()=>{submitted=true;});
      promptQueue.finish(id);
    }catch(error){
      if(error instanceof QueueConflict){promptQueue.release(id);promptQueue.pause();throw new Error(queueConflictNotice());}
      if(submitted && !(error instanceof SubmissionReviewRequired))promptQueue.finish(id,codexError(error));
      else{promptQueue.release(id);promptQueue.pause();}
      throw error;
    }finally{queuePreparing--;publishQueue();void drainQueue();}
  }
  async function drainQueue(){
    if(queueDraining || queuePreparing || codexSending || codexHistoryBusy || remoteConversationState!=='idle' || promptQueue.paused || !promptQueue.length || !context.alive() || !model.codex?.enabled)return;
    queueDraining=true;
    try{
      await historySync?.whenIdle();await codexCatalogue.whenIdle();
      while(context.alive() && remoteConversationState==='idle' && !codexSending && !codexHistoryBusy && !queuePreparing && !promptQueue.paused && promptQueue.length && model.codex?.enabled){
        let item;
        try{item=promptQueue.begin(provider(),activeConversationId);}catch(error){codexPanel.setStatus(codexError(error));publishQueue();break;}
        if(!item)break;publishQueue(false);
        try{await saveQueue();await sendCodexQuestion(item.prompt.question,item.prompt.selection,item.prompt.answerQuote,item.prompt);promptQueue.finish(item.id,codexCancelled?codexText('已停止，请检查此项后继续。','Stopped. Review this item before continuing.'):undefined);}
        catch(error){
          if(error instanceof QueueConflict){
            promptQueue.release(item.id);promptQueue.pause();codexPanel.setStatus(queueConflictNotice());
          } else if (error instanceof SubmissionReviewRequired) {
            // Nothing was dispatched. Keep this unsent item editable and
            // resumable in its original conversation and access mode.
            promptQueue.release(item.id);promptQueue.pause();codexPanel.setStatus(error.message);
          } else promptQueue.finish(item.id,codexError(error));
        }
        publishQueue();await historySync?.whenIdle();
      }
    }finally{queueDraining=false;}
  }
  let historyMetadata: { providerId?: string; store: ConversationMetadataStore } | undefined;
  // Use a distinct native port for read-only browsing. A generating port
  // cannot accept history requests and must never be closed for a preview.
  const historyBrowser = new CodexClient(projectId, accountId, () => context.invalidate('extension-updated'));
  context.signal.addEventListener('abort', () => historyBrowser.close(), { once: true });
  async function browseHistory(op: 'history-list' | 'history-read', data: Parameters<CodexClient['request']>[1]) {
    const source = provider();
    const ready = () => context.alive() && codexReady && source === provider() && readOverleafAccount() === accountId;
    const changed = codexText('项目或模型来源已变更，请重新打开历史记录。', 'The project or model source changed. Reopen history.');
    if (!ready()) throw new Error(changed);
    try {
      // Anonymous sessions have no shared on-disk store. Keep using their
      // original in-memory connection when idle instead of showing an empty
      // archive from a fresh helper process.
      const result = accountId
        ? await historyBrowser.request(op, source ? { ...data, providerId: source } : data)
        : await withCodexHistory(() => requestCodex(op, data));
      if (!ready() || result.type !== 'history') throw new Error(changed);
      return result;
    } catch (error) {
      if (error instanceof Error && /unknown (?:history )?request fields|unknown request operation/i.test(error.message))
        throw new Error(codexText('正文搜索与只读预览需要新版本机连接程序，请更新后重试。', 'Update the local helper to search messages and preview conversations.'));
      throw error;
    }
  }
  const codexPanel = mountCodexAssistant({
    projectId, getSettings: () => ({...(model.codex || DEFAULT_CODEX_SETTINGS),activeAccessMode,busyMessageBehavior:model.codexBusyMessageBehavior,clickToCopy:!!model.codexClickToCopy,copyToast:!!model.codexCopyToast,askForTitle:!!model.codexAskForTitle,providerName:provider() === ANTIGRAVITY_PROVIDER_ID ? 'Antigravity' : model.codexProviders?.find(p=>p.id===provider())?.name || (provider() ? 'API' : undefined)}), getIndex: () => model.index, context,
    getComposerState:()=>({settings:model.codex ?? DEFAULT_CODEX_SETTINGS,models:model.codexModels,
      profile:model.codexProviders?.find(item=>item.id===provider()),snapshot:snapshotSummary,cacheFailureMessage}),
    async onSaveComposer(previous,next) {
      await prepareCodexSettings('view');
      if(!codexReady || !context.alive() || JSON.stringify(model.codex)!==JSON.stringify(previous)){
        throw new Error(codexText('项目设置已更新，请核对后重新选择。','Project settings changed. Check them and select again.'));
      }
      await saveCodex(next);
      ui.refreshForm();
    },
    onSyncProjectCache,
    onPositionChange:setCodexPosition,
    onVisibilityChange:open=>{historySync?.trigger();if(open && codexReady){cacheFreshness.refresh();refreshCacheNotice();void codexCatalogue.refresh();}},
    async onReconnect(){await codexCatalogue.refresh(true);historySync?.trigger();},
    async onRevealSource(selection) {
      if (!context.alive()) throw new Error(codexText('扩展已更新，请刷新页面。', 'The extension was updated. Refresh this page.'));
      sourceRevealsPending++;
      try {
        await revealSource(selection, { signal: context.signal, files: model.files.map(file => file.path) });
      } finally { sourceRevealsPending--; }
    },
    getConversationMetadata() {
      if (!context.alive() || !accountId || readOverleafAccount() !== accountId) return;
      const providerId = provider();
      if (!historyMetadata || historyMetadata.providerId !== providerId) {
        historyMetadata = { providerId, store: createConversationMetadataStore(projectId, accountId, providerId) };
      }
      return historyMetadata.store;
    },
    async onListConversations(cursor, historyQuery) {
      const result = await browseHistory('history-list', { ...(cursor ? {cursor} : {}), limit: 30, ...(historyQuery ? {historyQuery} : {}) });
      return { conversations: result.conversations ?? [], nextCursor: result.nextCursor };
    },
    onCloseHistory() { historyBrowser.close(); },
    async onReadConversation(conversationId, cursor) {
      const result = await browseHistory('history-read', { conversationId, ...(cursor ? {cursor} : {}), localOnly: true });
      if (result.conversationId !== conversationId) throw new Error(codexText('对话已更改，请重新打开。', 'Conversation changed. Reopen it.'));
      return { messages: result.messages ?? [], nextCursor: result.nextCursor };
    },
    async onSelectConversation(conversationId) {
      if(promptQueue.length || queuePreparing)throw new Error(codexText('请先处理或移除排队消息，再切换对话。','Finish or remove queued messages before switching conversations.'));
      await withCodexHistory(async()=>{
        const result=await requestCodex('history-select',{conversationId});
        if(!context.alive())return;
        applyHistory(result);codexPanel.setStatus('');
        await saveAssistantMessages(codexMessages).catch(()=>{});
      });
    },
    async onOpenConversationInCodex(id) {
      if (provider()) return;
      if(/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(id))window.location.assign('codex://threads/'+id);
    },
    async onLoadOlderMessages(purpose) {
      if(!activeConversationId || !historyCursor)return;
      const conversationId=activeConversationId,cursor=historyCursor;
      await withCodexHistory(async()=>{
        const result=await requestCodex('history-read',{conversationId,cursor,...(purpose==='search'?{localOnly:true}:{})});
        if(!context.alive() || conversationId!==activeConversationId)return;
        if (result.type !== 'history' || result.conversationId !== conversationId || result.nextCursor === cursor)
          throw new Error(codexText('对话已更改，请重新打开。', 'Conversation changed. Reopen it.'));
        const older=result.messages ?? [];codexMessages=[...older,...codexMessages];
        historyCursor=result.nextCursor;codexPanel.prependMessages(older);codexPanel.setHistoryPaging({hasOlder:!!historyCursor});
      });
    },
    onSend: sendCodexQuestion,
    onQueue: queueQuestion,
    onSteer: steerQuestion,
    onSteerQueued: steerQueuedQuestion,
    onQueueEditing(id) {
      if(id && queueSession && !queueSession.canEdit(id)){
        codexPanel.setStatus(codexText('此消息可能已在另一页面发送。请先查看对话，确认后可移除这条记录。','This may already have been sent in another tab. Check the conversation before removing this entry.'));
        return false;
      }
      const accepted = promptQueue.setEditing(id);
      if (!id) void drainQueue();
      return accepted;
    },
    async onEditQueued(id, question) {
      const undo = promptQueue.edit(id, question);
      try { await saveQueue(); }
      catch(error) {
        undo(); promptQueue.pause(); publishQueue(false);
        if(error instanceof QueueConflict)throw new Error(queueConflictNotice());
        throw new Error(codexText('修改未保存，队列已暂停。请重试。', 'Could not save the edit. Queue paused. Try again.'));
      }
      publishQueue(false);
    },
    onRemoveQueued(id){const prompt=promptQueue.remove(id);publishQueue();return prompt;},
    onResumeQueue(){if(promptQueue.resume()){publishQueue();void drainQueue();}},
    onCancel() {
      if (!codexSending) return;
      promptQueue.pause();publishQueue();
      codexCancelled = true;
      codexPanel.setStatus(codexText('正在停止…', 'Stopping…'));
      // The cancel ACK only means the signal was received. Keep the composer
      // busy until the original ask completes (or the connection closes).
      if (codexNativePending) void requestCodex('cancel').catch(() => codexClient.close());
    },
    onNewChat: newCodexChat,
  });

  historySync=new CodexHistorySync({
    enabled:()=>context.alive() && codexReady && !!accountId && (!!activeConversationId || !nativeHistoryLoaded || remoteConversationState==='unknown') && !!model.codex?.enabled && document.visibilityState==='visible' && codexPanel.isOpen(),
    available:()=>!codexSending && !codexHistoryBusy && !model.codexModelsLoading,
    async read(){
      const generation=codexGeneration,conversationId=activeConversationId;
      const page=await requestCodex('history-read',conversationId?{conversationId}:{});
      if(!context.alive() || codexSending || codexHistoryBusy || generation!==codexGeneration || conversationId!==activeConversationId || page.type!=='history')return;
      // A different browser tab may have selected a different conversation.
      // Keep this visible chat until the user explicitly switches.
      const merged=mergeConversationHistory(activeConversationId,codexMessages,historyCursor,page);
      applyRemoteState(page);selectConversation(merged.id, page.conversationTitle);historyCursor=merged.cursor;nativeHistoryLoaded=true;
      if(JSON.stringify(merged.messages)!==JSON.stringify(codexMessages)){
        codexMessages=merged.messages;codexPanel.syncMessages(codexMessages);
        await saveAssistantMessages(codexMessages).catch(()=>{});
      }
      codexPanel.setHistoryPaging({hasOlder:!!historyCursor});
    },
    failed(){if(context.alive() && !codexSending && !codexHistoryBusy){remoteConversationState='unknown';codexPanel.setRemoteState('unknown');}},
    settled(){if(context.alive()){codexCatalogue.resume();void drainQueue();}},
  });
  context.signal.addEventListener('abort',()=>{historySync?.destroy();codexCatalogue.destroy();for(const guard of sourceGuards)guard.stop();sourceGuards.clear();},{once:true});
  window.addEventListener('focus',()=>{historySync?.trigger();codexCatalogue.resume();cacheFreshness.refresh();},{signal:context.signal});
  document.addEventListener('visibilitychange',()=>{historySync?.trigger();codexCatalogue.resume();cacheFreshness.refresh();},{signal:context.signal});

  // Read the current value instead of applying out-of-order event payloads.
  let sharedRead=0;
  async function refreshSharedSettings(){
    if(!context.alive() || !codexReady || codexSettingsWrite || codexSettingsWriteError || ui.hasPendingCodex?.())return;
    const read=++sharedRead, previous=model.codex, revision=codexSettingsRevision;
    try{
      const latest=await loadCodexSettings(projectId,accountId);
      if(read!==sharedRead || !context.alive() || !previous || previous!==model.codex || revision!==codexSettingsRevision ||
        ui.hasPendingCodex?.() || JSON.stringify(latest)===JSON.stringify(previous))return;
      if(latest.providerId!==previous.providerId || latest.enabled!==previous.enabled){
        codexPanel.setStatus(codexText('另一页面更改了模型来源或启用状态。请保留草稿并刷新。','Another tab changed the model source or enabled state. Keep your draft and refresh.'));
        return;
      }
      model.codex=latest;refreshCacheNotice();codexPanel.update();ui.reconcileCodex(previous,latest);ui.update();
      noteSharedChanges(previous,latest,'observe');
    }catch{ /* A send still requires a successful, current storage read. */ }
  }
  window.addEventListener('focus',()=>void refreshSharedSettings(),{signal:context.signal});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshSharedSettings();},{signal:context.signal});
  const historyKey = () => codexStorageKey(projectId, accountId, provider()) + ':messages';
  const historyChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const cleared=changes[codexStorageKey(projectId,accountId)+':cache-cleared']?.newValue;
    if(area==='local' && context.alive() && typeof cleared==='number' && snapshotSummary && snapshotSummary.syncedAt<=cleared)forgetCacheSummary();
    if(area==='local' && (changes[codexStorageKey(projectId,accountId)+':settings'] || (accountId && changes['codex-defaults:'+accountId])))void refreshSharedSettings();
    if (!accountId || !codexReady || codexSending || codexHistoryBusy || !context.alive() || area !== 'local' || !changes[historyKey()]) return;
    if(nativeHistoryLoaded){historySync?.trigger();return;}
    const generation=codexGeneration,conversationId=activeConversationId;
    void loadAssistantMessages().then(messages => {
      if (!context.alive() || codexSending || codexHistoryBusy || nativeHistoryLoaded || generation!==codexGeneration || conversationId!==activeConversationId) return;
      codexMessages = messages; codexPanel.setMessages(messages);
    }).catch(() => {});
  };
  chrome.storage.onChanged?.addListener(historyChanged);
  context.signal.addEventListener('abort', () => { try{chrome.storage.onChanged?.removeListener(historyChanged);}catch{/* Retired extension context. */} }, { once: true });

  function reflectCloudBinding() {
    const binding=texService.cloud.getPreviewProject();
    model.settings.cloudProjectId=binding?.projectId;
    model.settings.cloudProjectName=binding?.name;
    model.settings.cloudCompiler=binding?.compiler;
    model.settings.cloudTexLiveVersion=binding?.texLiveVersion?.match(/20\d{2}/)?.[0];
  }

  const previewStyle = document.createElement('style');
  previewStyle.textContent = `
    ${previewPopupStyles}
    ${completionSourceStyles}
  `;
  document.head.append(previewStyle);
  const previewPopup=mountPreviewPopup({document,initial:{enabled:model.settings.preview,content:null,anchor:null}});
  const visualMath = mountVisualMathRenderer({
    enabled: () => context.alive() && model.settings.preview && !editorFailed,
    async render(tex, display) {
      // Native Visual math already handles ordinary formulas and line breaking.
      // Supplement indexed project macros and supported package commands from
      // the enabled preview sources, not the unfiltered completion index.
      const commands = new Set([...tex.matchAll(/\\([A-Za-z@]+)/g)].map(match => match[1]));
      const hasEnhancement = () => previewIndex.macros.some(macro => commands.has(macro.name.replace(/^\\/, '')))
        || previewIndex.commands.some(command => command.source.startsWith('package:')
          && command.preview === 'supported' && commands.has(command.name.replace(/^\\/, '')));
      if (!hasEnhancement()) return { svg: '', diagnostics: [] };
      const engine = await loadRenderer();
      const result=await engine.renderFormula(tex, previewIndex, display, {tolerant:true});
      // Avoid replacing a native widget with only red placeholders.
      if(result.unresolvedCommands?.length){
        for(const name of result.unresolvedCommands)commands.delete(name);
        if(!hasEnhancement())return {svg:'',diagnostics:[]};
      }
      return result;
    },
    diagnose: (body,result)=>attachFormulaDiagnostics(body,result,previewIndex,model.index,getLocale()),
  });

  function configureEditor(refreshVisual = true) {
    if(!context.alive())return;
    if(refreshVisual)visualMath.refresh();
    syncPreview();
    window.dispatchEvent(new CustomEvent('opt:configuration', {detail:JSON.stringify({commands:model.index.commands,settings:model.settings})}));
    styleCompletionSources(document,model.settings.completion?model.index.commands:[]);
  }

  function restorePreviews() {
    presented=undefined;
    previewPopup.update({enabled:model.settings.preview,content:null,anchor:null});
  }

  function schedulePreview() {
    if(!context.alive())return;
    syncPreview();
    if(!currentFormula||!model.settings.preview||editorFailed)return;
    // One render per paint, with no typing debounce for the in-browser draft.
    if(!previewFrame)previewFrame=requestAnimationFrame(()=>{previewFrame=0;void renderDraft();});
    const key=previewKey();
    if(model.settings.previewEngine==='tex' && scheduledTexKey!==key && !renderCache.has(key)){
      clearTimeout(texTimer);scheduledTexKey=key;
      texTimer=setTimeout(()=>void renderTex(),650);
    }
  }

  function previewKey(formula=currentFormula,settings=model.settings) {
    return formula?revision+'|'+settings.previewEngine+'|'+settings.texBackend+'|'+settings.texCompiler+'|'+formula.display+'|'+formula.tex:'';
  }

  async function loadRenderer() {
    if(renderer)return renderer;
    const url=context.assetURL('renderer.js');
    if(!url)throw new Error('扩展已更新，请刷新 Overleaf 页面。');
    return renderer ??= import(url);
  }

  function createSourceBody(tex:string,invalid=false) {
    const body=document.createElement('div');body.className='opt-formula-body';
    body.style.setProperty('--opt-interface-font',getComputedStyle(document.body).fontFamily);
    const source=document.createElement('span');source.className='opt-preview-source';
    // Plain text is the only fallback for unfinished structure. Never interpret
    // user TeX as HTML, and never show a previous formula as the current one.
    source.textContent=tex.length>2000?tex.slice(0,2000)+'…':tex;
    if(invalid)source.style.color='#c62828';
    body.append(source);
    return body;
  }

  function syncPreview() {
    if(!context.alive())return;
    if(!currentFormula||!model.settings.preview||editorFailed){restorePreviews();return;}
    const key=previewKey();
    const result=renderCache.get(key)||draftCache.get(key);
    // During edits at the same formula location, keep the last frame until the
    // new SVG is ready. Do not replace it with raw TeX for a single paint.
    // Moving to another formula clears this record immediately below.
    if(!result&&presented&&presented.location===currentFormula.location){
      previewPopup.update({enabled:true,anchor:currentAnchor,content:presented.content});return;
    }
    const content:PopupContent=result
      ? {key:(result.draft?'draft:':'result:')+key,pending:false,createBody:()=>createResultBody(result)}
      : {key:'source:'+key,pending:false,createBody:()=>createSourceBody(currentFormula!.tex)};
    previewPopup.update({enabled:true,formulaTex:currentFormula.tex,formulaId:key,anchor:currentAnchor,content});
    if(result)presented={location:currentFormula.location,content};
  }

  function createResultBody(result:PreviewResult) {
    const body=document.createElement('div');body.className='opt-formula-body';
    body.dataset.optRenderKind=result.draft?'draft':result.dataUrl?'tex':'mathjax';
    body.style.setProperty('--opt-interface-font',getComputedStyle(document.body).fontFamily);
    if(result.svg) {
      const doc=new DOMParser().parseFromString(result.svg,'image/svg+xml');
      const svg=doc.documentElement;
      if(svg.localName!=='svg'||doc.querySelector('parsererror,script,foreignObject,image'))throw new Error('预览返回了不支持的格式。');
      body.append(document.importNode(svg,true));
    }
    if(result.dataUrl) {
      if(!result.dataUrl.startsWith('data:image/png;base64,'))throw new Error('无效的预览图像。');
      const img=document.createElement('img');
      img.addEventListener('load',()=>{if(img.isConnected)window.dispatchEvent(new Event('opt:measure'));},{once:true});
      img.src=result.dataUrl;img.alt=translateRuntimeText('TeX 公式预览',getLocale());
      img.width=result.width!;img.height=result.height!;body.append(img);
    }
    if(!result.svg&&!result.dataUrl){
      body.append(...createSourceBody(result.fallbackText??currentFormula?.tex??'',true).childNodes);
    }
    if(result.diagnostics.length)attachFormulaDiagnostics(body,result,previewIndex,model.index,getLocale());
    else if(result.draft&&model.settings.previewEngine==='tex')body.title=getLocale()==='en'?'Instant MathJax draft; the TeX result replaces it when ready.':'即时 MathJax 草稿；TeX 结果完成后会替换它。';
    return body;
  }

  function remember(cache:Map<string,PreviewResult>,key:string,result:PreviewResult){
    if(cache.size>=24)cache.delete(cache.keys().next().value!);
    cache.set(key,result);
  }

  function invalidateTexContext(){
    clearPreviewStatus();
    const draft=draftCache.get(previewKey());
    revision++;renderGeneration++;renderCache.clear();scheduledTexKey='';lastPreviewError=undefined;
    if(draft)remember(draftCache,previewKey(),draft);
    pdfAbort?.abort();void cancelLocalTex();
  }

  async function renderDraft() {
    if(!context.alive()||!currentFormula||!model.settings.preview||editorFailed)return;
    const formula=currentFormula;
    const key=previewKey();
    const generation=renderGeneration;
    if(renderCache.has(key)||draftCache.has(key)||draftRequests.get(key)===generation)return;
    const isCurrent=()=>context.alive()&&generation===renderGeneration&&previewKey()===key&&model.settings.preview&&!editorFailed;
    draftRequests.set(key,generation);
    try{
      const engine=await loadRenderer();
      if(!isCurrent())return;
      const result=await engine.renderFormula(formula.tex,previewIndex,formula.display,{tolerant:true});
      if(!isCurrent()||renderCache.has(key))return;
      remember(draftCache,key,{...result,draft:true});syncPreview();
      if(result.diagnostics.length&&lastPreviewError?.key!==key)publishPreviewStatus(key,result.diagnostics[0]);
      else if(model.settings.previewEngine==='mathjax')clearPreviewStatus(key);
    }catch(error){
      if(!isCurrent())return;
      remember(draftCache,key,{fallbackText:formula.tex,draft:true,diagnostics:[String(error)]});syncPreview();
    }finally{if(draftRequests.get(key)===generation)draftRequests.delete(key);}
  }

  async function renderTex() {
    if(!context.alive()||!currentFormula||!model.settings.preview||editorFailed||model.settings.previewEngine!=='tex')return;
    if(model.busy){scheduledTexKey='';return;}
    if(rendering){pendingPreview=true;return;}
    const formula=currentFormula;
    const settings={...model.settings};
    const key=previewKey();
    if(renderCache.has(key)||lastPreviewError?.key===key)return;
    // Let the service check its PDF cache before waiting for the shared cloud
    // cooldown. A cached result never needs to wait behind another tab's compile.
    const generation=renderGeneration;
    const isCurrent=()=>context.alive()&&generation===renderGeneration&&previewKey()===key&&model.settings.preview&&!editorFailed;
    rendering=true;
    pendingPreview=false;
    try {
      lastPreviewError=undefined;
      const compiled=await texService.render({files:model.files,rootPath,readFile:file=>source.readFile(file),settings,formula:formula.tex,display:formula.display,isCurrent});
      if(!isCurrent())return;
      reflectCloudBinding();
      pdfAbort=new AbortController();
      if(!pdfRenderer){
        const url=context.assetURL('cloud-pdf.js');
        if(!url)return;
        pdfRenderer=import(url);
      }
      const pdfEngine=await pdfRenderer;
      if(!isCurrent())return;
      const bitmap=await pdfEngine.renderCloudPdf(compiled.pdf,{signal:pdfAbort.signal});
      if(!isCurrent())return;
      remember(renderCache,key,{...bitmap,diagnostics:[...compiled.diagnostics,...bitmap.diagnostics]});syncPreview();clearPreviewStatus(key);
    }catch(error) {
      if(!isCurrent())return;
      const message=(error instanceof Error?error.message:String(error));
      lastPreviewError={key,result:{diagnostics:['所选预览引擎未能生成结果：'+message]}};
      publishPreviewStatus(key,'公式预览失败：'+message);
    }finally {
      rendering=false;pdfAbort=undefined;
      if(pendingPreview){pendingPreview=false;scheduledTexKey='';schedulePreview();}
    }
  }

  const previewObserver=new MutationObserver(records=>{
    if(!context.alive())return;
    if(completionListChanged(records))styleCompletionSources(document,model.settings.completion?model.index.commands:[]);
  });
  previewObserver.observe(document.body,{childList:true,subtree:true});

  // Translate visible messages without recompiling a formula or changing its
  // cache key. Formula source, project paths and compiler logs remain intact.
  const stopObservingLocale=observeLocale(locale => {
    if(!context.alive())return;
    if (blockedConversationId) renderConnection();
    for(const img of document.querySelectorAll<HTMLImageElement>('.opt-formula-body img'))img.alt=translateRuntimeText('TeX 公式预览',locale);
    if(document.querySelector('.opt-formula-body'))window.dispatchEvent(new Event('opt:measure'));
  });

  // Capture before React can stop bubbling or unmount its select. Preserve the
  // path synchronously because discover() yields before reading native controls.
  document.addEventListener('change', event => {
    if(!context.alive())return;
    if(event.target instanceof HTMLSelectElement && ['compiler','texLiveVersion'].includes(event.target.id)) {
      texService.invalidateEnvironment();invalidateTexContext();schedulePreview();
    }
    if(event.target instanceof HTMLSelectElement && event.target.id==='rootDocId') {
      source.observeNativeRoot(event.target.selectedOptions[0]?.textContent?.trim() || '');
      void rebuild();
    }
  }, {capture:true,signal:context.signal});

  async function rebuild() {
    if(!context.alive())return;
    const generation=++buildGeneration;
    model.busy=true;model.status='正在分析项目宏包与命令…';ui.update();
    try {
      source.setRootPath(model.settings.rootFile);
      const project=await source.discover();
      if(!context.alive()||generation!==buildGeneration)return;
      model.files=project.files;
      model.rootPath=project.rootPath;
      model.rootCandidates=project.rootCandidates;
      rootPath=project.rootPath;
      for(const [path,text]of liveDocuments)source.setLiveDocument(path,text);
      const index=await buildProjectIndex({files:project.files,rootPath:project.rootPath,readFile:file=>source.readFile(file),settings:model.settings});
      if(!context.alive()||generation!==buildGeneration)return;
      if(!project.rootPath)index.diagnostics.unshift({level:'warning',message:'未能确定 Overleaf 主文件，请检查原生项目设置，或在 Extension 中选择入口。'});
      model.index=enrichIndex(index);
      previewIndex=enrichIndex({...applyPreviewSources(index,model.settings),commands:[]});
      const nextSignature=JSON.stringify({rootPath,index:previewIndex},(key,value)=>key==='offset'?undefined:value);
      const changed=nextSignature!==indexSignature;
      indexSignature=nextSignature;
      if(changed){revision++;renderGeneration++;pdfAbort?.abort();void cancelLocalTex();renderCache.clear();draftCache.clear();scheduledTexKey='';}
      model.status=`已更新：${model.index.commands.length} 个命令，${model.index.packages.length} 个宏包。`;
      if(!project.rootPath)model.status='未能确定项目入口，请检查 Overleaf 的主文件设置。';
      if(changed)configureEditor();
    }catch(error) {
      if(!context.alive()||generation!==buildGeneration)return;
      // Never keep a stale index after a failed refresh or a configuration change.
      model.index=emptyIndex();previewIndex=emptyIndex();indexSignature='';revision++;renderGeneration++;renderCache.clear();draftCache.clear();scheduledTexKey='';configureEditor();
      model.status='项目读取失败：'+(error instanceof Error?error.message:String(error));
    }finally {
      if(context.alive()&&generation===buildGeneration){model.busy=false;ui.update();schedulePreview();}
    }
  }

  window.addEventListener('opt:editor',((event:CustomEvent<string>)=>{
    if(!context.alive())return;
    try {
      const message=JSON.parse(event.detail);
      if (message.type === 'selection') {
        // Switching files and revealing an existing quote must not replace or
        // clear the references already prepared in the composer.
        if (sourceRevealsPending) return;
        if (message.selection === null) {
          if (message.clear === true || message.error || selectedFile && message.name && message.name !== selectedFile) codexPanel.clearSelection();
          if (typeof message.name === 'string' && message.name) selectedFile = message.name;
          if (message.error === 'selection-too-large') codexPanel.setStatus(codexText('选区超过 64000 字符，请选择较短的片段。', 'The selection exceeds 64,000 characters. Select a shorter passage.'));
        } else if (isCodexSelection(message.selection)) {
          const selection = message.selection as CodexSelection;
          selectedFile = selection.path;
          const exact = model.files.find(file => file.path === selection.path);
          const matches = model.files.filter(file => file.path.split('/').at(-1) === selection.path);
          const resolved = exact || (matches.length === 1 ? matches[0] : undefined);
          codexPanel.setSelection({ ...selection, path: resolved?.path || selection.path });
        }
        return;
      }
      if(message.type==='ready') {editorFailed=false;if(!model.editorReady){model.editorReady=true;ui.update();configureEditor();}return;}
      if(message.type==='error') {
        editorFailed=true;model.editorReady=false;currentFormula=null;currentAnchor=null;renderGeneration++;
        cancelAnimationFrame(previewFrame);previewFrame=0;clearTimeout(texTimer);scheduledTexKey='';pendingPreview=false;pdfAbort?.abort();void cancelLocalTex();restorePreviews();
        model.status=String(message.message);ui.update();return;
      }
      if(message.type==='formula') {
        if(editorFailed)return;
        if(message.formula && (typeof message.formula.tex!=='string'||message.formula.tex.length>32000))return;
        if(currentFormula?.tex===message.formula?.tex && currentFormula?.display===message.formula?.display && currentFormula?.location===message.formula?.location){syncPreview();return;}
        if(!message.formula||currentFormula?.location!==message.formula.location){currentAnchor=null;presented=undefined;}
        clearPreviewStatus();
        clearTimeout(texTimer);scheduledTexKey='';lastPreviewError=undefined;
        currentFormula=message.formula;renderGeneration++;pdfAbort?.abort();void cancelLocalTex();schedulePreview();return;
      }
      if(message.type==='geometry'){
        if(message.formula===null&&message.anchor===null){currentAnchor=null;syncPreview();return;}
        if(editorFailed||!currentFormula||message.formula?.tex!==currentFormula.tex||message.formula?.display!==currentFormula.display||message.formula?.location!==currentFormula.location)return;
        const anchor=message.anchor;
        if(anchor && !['left','top','bottom','editorTop','editorBottom','editorLeft','editorRight','viewportWidth','viewportHeight'].every(key=>typeof anchor[key]==='number'&&Number.isFinite(anchor[key])))return;
        currentAnchor=anchor||null;syncPreview();return;
      }
      if(message.type==='document' && typeof message.text==='string' && message.text.length<=2_000_000) {
        const candidates=model.files.filter(file=>file.path===message.name||file.path.split('/').at(-1)===message.name);
        if(candidates.length!==1)return;
        const file=candidates[0];
        const previous=liveDocuments.get(file.path);
        if(previous===message.text)return;
        source.setLiveDocument(file.path,message.text);liveDocuments.set(file.path,message.text);
        cacheFreshness.observe(file.path,message.text);
        const parsed=parseTex(message.text,file.path);
        const digest=JSON.stringify(parsed, (key,value)=>key==='offset'?undefined:value);
        // TeX consumes the newest document snapshot even when completion/index
        // declarations did not change. Do not rebuild the entire index on edits
        // to ordinary formula text; keep the instant draft visible throughout.
        if(model.settings.previewEngine==='tex'){
          invalidateTexContext();schedulePreview();
        }
        if(signatures.get(file.path)===digest)return;
        signatures.set(file.path,digest);
        clearTimeout(rebuildTimer);rebuildTimer=setTimeout(()=>void rebuild(),900);
      }
    }catch { /* Only accept bounded, structured data from the page bridge. */ }
  })as EventListener,{signal:context.signal});

  const editorConnection=createEditorConnection({signal:context.signal});
  let stopped=false;
  function dispose() {
    if(stopped)return;
    cacheFreshness.destroy();
    editorConnection.dispose();
    stopped=true;buildGeneration++;renderGeneration++;editorFailed=true;
    clearTimeout(rebuildTimer);clearTimeout(texTimer);cancelAnimationFrame(previewFrame);
    previewFrame=0;scheduledTexKey='';pendingPreview=false;pdfAbort?.abort();
    previewObserver.disconnect();stopObservingLocale();ui.destroy();
    codexGeneration++;codexClient.close();codexPanel.destroy();
    visualMath.destroy();previewPopup.destroy();previewStyle.remove();
    currentFormula=null;currentAnchor=null;presented=undefined;
    renderCache.clear();draftCache.clear();draftRequests.clear();liveDocuments.clear();signatures.clear();
    // The page-world bridge survives extension reloads too. Disable its
    // contributions without re-entering any invalid Chrome extension API.
    window.dispatchEvent(new CustomEvent('opt:configuration',{detail:JSON.stringify({commands:[],settings:{...model.settings,completion:false,preview:false}})}));
    styleCompletionSources(document,[]);
    if(context.reason==='extension-updated')mountExtensionRecoveryNotice();
  }
  context.signal.addEventListener('abort',dispose,{once:true});
  if(context.signal.aborted){dispose();return;}
  window.addEventListener('pagehide',event=>{if(!event.persisted)context.invalidate('pagehide');},{signal:context.signal});

  try {
    [originalSettings,hostPreferences]=await Promise.all([
      loadSettings(projectId, exists => {hasProjectSettings=exists;}),
      readManagedPreferences()
    ]);
    model.settings=effectiveSettings(originalSettings,hostPreferences,hasProjectSettings);
    model.codex=await loadCodexSettings(projectId, accountId);
    if (provider()) await refreshProviders();
    model.codexPanelPosition=await loadCodexPanelPosition(projectId, accountId).catch(()=>'left' as const);
    model.codexClickToCopy=await loadCodexClickToCopy(projectId,accountId).catch(()=>false);
    model.codexCopyToast=await loadCodexCopyToast(projectId,accountId).catch(()=>false);
    model.codexAskForTitle=await loadCodexAskForTitle(projectId,accountId).catch(()=>false);
    model.codexBusyMessageBehavior=await loadCodexBusyMessageBehavior(projectId,accountId).catch(()=>'queue' as const);
    codexPanel.setPosition(model.codexPanelPosition);
    codexMessages=await loadAssistantMessages().catch(()=>[]);
    codexPanel.update();
    if(!context.alive())return;
    if(model.settings.preview)void loadRenderer().catch(()=>{});
    if(!context.alive())return;
    try { await texService.loadSharedBinding(); }
    catch { if(context.alive())model.status='暂时无法读取共享预览绑定；可在 Extension 中重新连接。'; }
    if(!context.alive())return;
    reflectCloudBinding();
    configureEditor();
    await rebuild();
    if(!context.alive())return;
    // Render saved mathematics only after project macros and packages are known.
    codexPanel.setMessages(codexMessages);
    // The bridge may have published the first file before the initial snapshot arrived.
    configureEditor();
    window.dispatchEvent(new Event('opt:request-document'));
    window.dispatchEvent(new Event('opt:request-selection'));
    if(queueSession){
      try{
        const cacheError=await queueSession.restore(promptQueue);publishQueue(false);
        if(typeof cacheError==='string')codexPanel.setStatus(codexText('已恢复排队消息并暂停发送，但源码保护暂不可用。请先检查本机连接；缺失的旧版本须重新捕获，原消息未删除。','Saved queued messages were restored and paused, but source protection is unavailable. Check the local connection; missing historical versions must be recaptured. The original queue remains saved.')+' '+cacheError);
      }catch{codexPanel.setStatus(codexText('暂时无法读取排队消息，刷新前请保留草稿。','Queued messages could not be read. Keep your draft before refreshing.'));}
    }
    codexReady = true;
    if(model.codex.enabled && codexPanel.isOpen())void codexCatalogue.refresh();
    if(accountId && model.codex.enabled)void restoreNativeHistory();
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')configureEditor();},{signal:context.signal});
  } catch(error) {
    if(isExtensionContextInvalidated(error))context.invalidate('extension-updated');
    if(context.alive())throw error;
  }
}

void start().catch(error=>console.warn('[Overleaf Personal Tools]',error));
