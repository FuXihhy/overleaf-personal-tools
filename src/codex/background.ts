import { CODEX_NATIVE_HOST, CODEX_PORT, codexAccessMode, parseCodexEvent, validCodexRequest, isCodexSelection, isCodexAnswerQuote, isCodexActivityStatus, record, type CodexMessage } from './types';
import { PromptQueue } from './prompt-queue';
import { codexStorageKey, loadCodexSettings } from './storage';
import type { ProjectCacheCoordinator } from './cache-lifecycle';

export function registerCodexTransport(runtime: typeof chrome.runtime, allowed: (sender: chrome.runtime.MessageSender, extensionId: string) => boolean): () => void {
  const connections = new Set<() => void>();
  const projectTurns = new Map<string, string>();
  const listener = (port: chrome.runtime.Port) => {
    if (port.name !== CODEX_PORT) return;
    if (!port.sender || !allowed(port.sender, runtime.id)) { port.disconnect(); return; }
    const projectId = new URL(port.sender.url!).pathname.split('/')[2];
    let native: chrome.runtime.Port | undefined;
    let ended = false;
    const pending = new Map<string, { op: string; timer: ReturnType<typeof setTimeout>; checkingAccess: boolean }>();
    const release = (id: string) => {
      const entry = pending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);pending.delete(id);
      if (['ask','new-chat','history-select'].includes(entry.op) && projectTurns.get(projectId) === id) projectTurns.delete(projectId);
    };
    const send = (value: unknown) => { if (!ended) try { port.postMessage(value); } catch { stop(); } };
    const stop = () => {
      if (ended) return; ended = true; connections.delete(stop);
      for (const id of pending.keys()) release(id);
      try { native?.disconnect(); } catch { /* Already closed. */ }
      try { port.disconnect(); } catch { /* Already closed. */ }
    };
    const failConnection = (message: string, failedBeforePost?: string) => {
      // A shared port may hold both a dispatched turn and a follow-up still
      // reading settings. Losing the reply to the former proves nothing.
      for (const [id,entry] of pending) {
        const unsent = (entry.op === 'ask' || entry.op === 'steer') && (entry.checkingAccess || id === failedBeforePost);
        send({ id, type: 'error', message: message.slice(0,1000), ...(unsent ? {notAccepted:true} : {}) });
      }
      stop();
    };
    connections.add(stop);
    port.onDisconnect.addListener(() => { void runtime.lastError; stop(); });
    port.onMessage.addListener(async raw => {
      const data = record(raw);
      if (!validCodexRequest(raw) || raw.projectId !== projectId) {
        if (typeof data?.id === 'string' && /^[\w-]{1,100}$/.test(data.id)) send({ id: data.id, type: 'error', notAccepted: true, message: 'Invalid Codex request or project.' });
        return;
      }
      if (ended || pending.has(raw.id)) return;
      if (raw.op === 'cancel') {
        let cancelledAsk = false;
        for (const [id, entry] of pending) if (entry.checkingAccess && entry.op !== 'status') {
          release(id);
          send({id,type:'error',notAccepted:true,message:'Cancelled before sending.'});
          if (entry.op === 'ask') cancelledAsk = true;
        }
        if (cancelledAsk) { send({id:raw.id,type:'done'}); return; }
      }
      if (['ask', 'new-chat', 'history-select'].includes(raw.op) && projectTurns.has(projectId)) {
        send({ id: raw.id, type: 'error', notAccepted: true, message: 'This project is already answering in another request. Stop it or wait before starting another conversation.' }); return;
      }
      if (pending.size >= 4 || raw.op === 'ask' && [...pending.values()].some(p => p.op === 'ask')) {
        send({ id: raw.id, type: 'error', notAccepted: true, message: 'A Codex request is already running.' }); return;
      }
      try {
        const timer = setTimeout(() => {
          if (entry.checkingAccess && (entry.op === 'ask' || entry.op === 'steer')) {
            release(raw.id);
            send({ id: raw.id, type: 'error', notAccepted: true, message: 'Codex request timed out.' });
          } else if (raw.op.startsWith('source-')) {
            // A queued context upload must not terminate an unrelated active
            // answer on this shared connection. Late upload ACKs are ignored.
            release(raw.id); send({ id: raw.id, type: 'error', message: 'Project source synchronization timed out. The question was not sent.' });
          } else failConnection('Codex request timed out.');
        }, raw.op === 'ask' ? 590_000 : 55_000);
        const mode = codexAccessMode(raw.settings);
        // Recheck the destination at the last handoff. Another tab can change
        // the project source after the editor finishes preparing a snapshot.
        // Legacy unscoped Codex probes have no account, provider or settings.
        const scoped = raw.settings !== undefined || raw.providerId !== undefined || raw.accountId !== undefined;
        const entry = {op:raw.op,timer,checkingAccess:scoped && ['ask','steer','status'].includes(raw.op)};
        pending.set(raw.id, entry);
        if (['ask', 'new-chat', 'history-select'].includes(raw.op)) projectTurns.set(projectId, raw.id);
        if (entry.checkingAccess) {
          // Never take a privileged mode from a content message on faith.
          // Reserve the slot before awaiting storage. A cancellation or tab
          // close retires this exact entry, even if its id is later reused.
          const saved = await loadCodexSettings(projectId,raw.accountId).catch(()=>undefined);
          if (ended || pending.get(raw.id) !== entry) return;
          // Match the captured mode in both directions. Status checks don't carry turn settings.
          const modeChanged = !raw.providerId && raw.settings && codexAccessMode(saved) !== mode;
          if (modeChanged || (mode !== 'project' && (!raw.settings?.enabled || !saved?.enabled))) {
            release(raw.id);
            send({id:raw.id,type:'error',notAccepted:true,errorCode:'access_unverified',
              message:'Access mode could not be verified. Review the project settings before sending again.'});
            return;
          }
          if (!saved || saved.providerId !== raw.providerId || raw.settings && raw.settings.providerId !== raw.providerId ||
              (raw.op !== 'status' && (!saved.enabled || raw.settings?.enabled === false))) {
            release(raw.id);
            send({id:raw.id,type:'error',notAccepted:true,errorCode:'provider_unverified',
              message:'The saved model source could not be verified. Keep your draft, refresh this project page and review the settings.'});
            return;
          }
          entry.checkingAccess=false;
        }
        if (!native) {
          native = runtime.connectNative(CODEX_NATIVE_HOST);
          native.onMessage.addListener(rawEvent => {
            const event = parseCodexEvent(rawEvent); if (!event || pending.get(event.id)?.checkingAccess !== false) return;
            if (['done','steered','error','status','history','profiles','source'].includes(event.type)) {
              release(event.id);
            }
            send(event);
          });
          native.onDisconnect.addListener(() => {
            const reason = runtime.lastError?.message || 'The local Codex helper disconnected.';
            failConnection(reason);
          });
        }
        native.postMessage(raw);
      } catch (error) {
        // Connection setup or a synchronous postMessage failure concerns
        // this request only. Other requests may already have reached native.
        failConnection(error instanceof Error ? error.message : String(error), raw.id);
      }
    });
  };
  runtime.onConnect.addListener(listener);
  return () => { runtime.onConnect.removeListener(listener); for (const close of [...connections]) close(); };
}

function validMessages(value: unknown): value is CodexMessage[] {
  if (!Array.isArray(value) || value.length > 60) return false;
  let length = 0;
  return value.every(item => {
    const m = record(item);
    if (!m || !['user','assistant'].includes(String(m.role)) || typeof m.text !== 'string' || Object.keys(m).some(k => !['role','text','selection','answerQuote','messageId','activity','activityStatus'].includes(k))) return false;
    if(m.messageId!==undefined && (typeof m.messageId!=='string' || !/^[\w.:-]{1,300}$/.test(m.messageId)))return false;
    if (m.selection !== undefined && (m.role !== 'user' || !isCodexSelection(m.selection))) return false;
    if (m.answerQuote !== undefined && (m.role !== 'user' || !isCodexAnswerQuote(m.answerQuote))) return false;
    if (m.activity !== undefined && (m.role !== 'assistant' || typeof m.activity !== 'string')) return false;
    if (m.activityStatus !== undefined && (m.role !== 'assistant' || !isCodexActivityStatus(m.activityStatus))) return false;
    length += m.text.length + (typeof m.activity === 'string' ? m.activity.length : 0) + (m.selection ? JSON.stringify(m.selection).length : 0) + (m.answerQuote ? JSON.stringify(m.answerQuote).length : 0); return length <= 400_000;
  });
}
export function registerCodexHistory(runtime: typeof chrome.runtime, session: chrome.storage.StorageArea, allowed: (sender: chrome.runtime.MessageSender, extensionId: string) => boolean, cache?: ProjectCacheCoordinator): void {
  const queueOperations=new Map<string,Promise<void>>();
  runtime.onMessage.addListener((raw, sender, respond) => {
    const data = record(raw);
    if(data?.type==='opt:codex-queue'){
      if(!allowed(sender,runtime.id) || data.projectId!==new URL(sender.url!).pathname.split('/')[2] || typeof data.accountId!=='string' || !/^[a-f\d]{24}$/i.test(data.accountId)
        || Object.keys(data).some(key=>!['type','projectId','accountId','action','items','expectedRevision'].includes(key)) || !['read','write'].includes(String(data.action))){respond({ok:false,message:'Invalid queue scope.'});return false;}
      const key=codexStorageKey(String(data.projectId),data.accountId)+':queue';
      if(data.action==='write'){
        const validated=new PromptQueue();validated.restore(data.items);
        if(!Array.isArray(data.items) || data.items.length>8 || validated.length!==data.items.length || typeof data.expectedRevision!=='string' || data.expectedRevision!=='' && !/^[\w-]{1,100}$/.test(data.expectedRevision)) {respond({ok:false,message:'Invalid queued messages.'});return false;}
      }
      const previous=queueOperations.get(key) ?? Promise.resolve();
      const operation=(async()=>{
        await previous;
        try{
          const saved=record((await session.get(key))[key]);
          const revision=typeof saved?.revision==='string'?saved.revision:'';
          if(data.action==='read'){
            const items=Array.isArray(saved?.items)?saved.items:[];
            if(cache)try{await cache.queueWrite({projectId:String(data.projectId),accountId:String(data.accountId)},items,items,async()=>{});}
            catch(error){respond({ok:true,revision,items,cacheError:error instanceof Error?error.message.slice(0,1000):'Source protection is unavailable.'});return;}
            respond({ok:true,revision,items});return;
          }
          if(data.expectedRevision!==revision){respond({ok:false,conflict:true,message:'Queued messages changed in another window. Reload to review the latest queue; nothing was sent.'});return;}
          // A matching version is required even for identical payloads. A stale
          // sender must never mistake another tab's admission for its own.
          if(JSON.stringify(saved?.items ?? [])===JSON.stringify(data.items)){respond({ok:true,revision});return;}
          const nextRevision=crypto.randomUUID();
          const persist=()=>session.set({[key]:{revision:nextRevision,items:data.items}});
          if(cache)await cache.queueWrite({projectId:String(data.projectId),accountId:String(data.accountId)},Array.isArray(saved?.items)?saved.items:[],data.items as unknown[],persist);
          else await persist();
          respond({ok:true,revision:nextRevision});
        }catch{respond({ok:false,message:'Queued messages could not be saved in browser storage.'});}
      })();
      queueOperations.set(key,operation);void operation.finally(()=>{if(queueOperations.get(key)===operation)queueOperations.delete(key);});return true;
    }
    if (data?.type !== 'opt:codex-history') return undefined;
    if (!allowed(sender, runtime.id) || data.projectId !== new URL(sender.url!).pathname.split('/')[2]
      || typeof data.accountId !== 'string' || !/^[a-f\d]{24}$/i.test(data.accountId)) { respond({ messages: [] }); return false; }
    if (data.providerId !== undefined && (typeof data.providerId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(data.providerId))) { respond({messages:[]}); return false; }
    const key = codexStorageKey(String(data.projectId), data.accountId, data.providerId as string | undefined) + ':messages';
    if (data.action === 'read') {
      void session.get(key).then(result => respond({ messages: validMessages(result[key]) ? result[key] : [] }), () => respond({ messages: [] })); return true;
    }
    if (data.action === 'write' && validMessages(data.messages)) {
      void session.set({ [key]: data.messages }).then(() => respond({ ok: true }), () => respond({ ok: false })); return true;
    }
    respond({ ok: false }); return false;
  });
}
