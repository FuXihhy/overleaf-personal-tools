import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowedNativeSender } from '../src/background';
import { registerCodexHistory, registerCodexTransport } from '../src/codex/background';
import { CodexClient } from '../src/codex/client';
import { ANTIGRAVITY_PROVIDER_ID, CODEX_NATIVE_HOST, CODEX_PORT, DEFAULT_CODEX_SETTINGS } from '../src/codex/types';

const EXTENSION = 'pffppbkokpnfafpechmlambifflkmbbn';
const PROJECT = '0123456789abcdef01234567';
const ACCOUNT = 'abcdef0123456789abcdef01';
const sender = (): chrome.runtime.MessageSender => ({ id: EXTENSION, tab: { id: 1 } as chrome.tabs.Tab, frameId: 0, url: `https://www.overleaf.com/project/${PROJECT}` });
const request = (id = 'ask-1', op = 'ask') => ({ version: 1, id, op, projectId: PROJECT, ...(op === 'ask' ? { question: 'Explain this.' } : {}) });
class Port {
  name = CODEX_PORT;
  sender = sender();
  autoDisconnect = true;
  private messages = new Set<(message: unknown) => void>();
  private disconnections = new Set<() => void>();
  onMessage = { addListener: (fn: (message: unknown) => void) => this.messages.add(fn) };
  onDisconnect = { addListener: (fn: () => void) => this.disconnections.add(fn) };
  postMessage = vi.fn();
  disconnect = vi.fn(() => { if (this.autoDisconnect) this.disconnected(); });
  receive(value: unknown) { for (const fn of this.messages) fn(value); }
  disconnected() { for (const fn of this.disconnections) fn(); }
  chrome() { return this as unknown as chrome.runtime.Port; }
}
function broker() {
  let connect!: (port: chrome.runtime.Port) => void;
  const native: Port[] = [];
  const runtime = {
    id: EXTENSION,
    onConnect: { addListener: vi.fn((fn: typeof connect) => { connect = fn; }), removeListener: vi.fn() },
    connectNative: vi.fn(() => { const p = new Port(); native.push(p); return p.chrome(); }),
    lastError: undefined as chrome.runtime.LastError | undefined,
  };
  const stop = registerCodexTransport(runtime as unknown as typeof chrome.runtime, allowedNativeSender);
  const open = (origin = sender()) => { const port = new Port(); port.sender = origin; connect(port.chrome()); return port; };
  return { runtime, native, stop, open };
}
function clientHarness() {
  const ports: Port[] = [];
  const runtime = { connect: vi.fn(() => { const port = new Port(); ports.push(port); return port.chrome(); }), lastError: undefined as chrome.runtime.LastError | undefined };
  vi.stubGlobal('chrome', { runtime });
  return { ports, runtime, client: new CodexClient(PROJECT, ACCOUNT) };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Codex native broker', () => {
  const settingsKey = `codex:${ACCOUNT}:${PROJECT}:settings`;
  const elevated = (accessMode:'research'|'full'='research') => ({
    ...request(),accountId:ACCOUNT,settings:{...DEFAULT_CODEX_SETTINGS,accessMode},
  });
  const flushBroker = async () => { for (let n=0;n<8;n++)await Promise.resolve(); };
  it.each([
    [undefined,ANTIGRAVITY_PROVIDER_ID],
    [ANTIGRAVITY_PROVIDER_ID,undefined],
    ['22222222-2222-2222-2222-222222222222',ANTIGRAVITY_PROVIDER_ID],
    [ANTIGRAVITY_PROVIDER_ID,'22222222-2222-2222-2222-222222222222'],
  ])('checks the current source before status and ask when another page switches from %s to %s',async (original,selected)=>{
    const h=broker(),port=h.open();
    const route=(id?:string)=>id?{providerId:id}:{};
    const settings=(id?:string)=>({...DEFAULT_CODEX_SETTINGS,...route(id)});
    const read=vi.fn(async()=>({[settingsKey]:settings(selected)}));
    vi.stubGlobal('chrome',{storage:{local:{get:read}}});
    const ask={...request(),accountId:ACCOUNT,...route(original),settings:settings(original)};
    const status={...request('check','status'),accountId:ACCOUNT,...route(original)};
    for(const message of [status,ask]){
      port.receive(message);await flushBroker();
      expect(port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({id:message.id,type:'error',notAccepted:true,errorCode:'provider_unverified'}));
    }
    expect(h.native).toHaveLength(0);
    read.mockResolvedValue({[settingsKey]:settings(original)});
    port.receive(status);await flushBroker();
    expect(h.native[0].postMessage).toHaveBeenLastCalledWith(status);
    h.native[0].receive({id:status.id,type:'status',available:true});
    port.receive(ask);await flushBroker();
    expect(h.native[0].postMessage).toHaveBeenLastCalledWith(ask);
    expect(h.native[0].postMessage).toHaveBeenCalledTimes(2);
    h.stop();
  });
  it('does not fall back to Codex or an earlier provider when the saved source cannot be verified',async()=>{
    const h=broker(),port=h.open();
    const settings={...DEFAULT_CODEX_SETTINGS,providerId:ANTIGRAVITY_PROVIDER_ID};
    const read=vi.fn().mockRejectedValueOnce(new Error('Storage offline')).mockResolvedValueOnce({[settingsKey]:{...settings,enabled:false}});
    vi.stubGlobal('chrome',{storage:{local:{get:read}}});
    const ask={...request(),accountId:ACCOUNT,providerId:ANTIGRAVITY_PROVIDER_ID,settings};
    port.receive(ask);await flushBroker();port.receive(ask);await flushBroker();
    expect(port.postMessage).toHaveBeenCalledTimes(2);
    expect(port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({notAccepted:true,errorCode:'provider_unverified'}));
    expect(h.native).toHaveLength(0);
    h.stop();
  });
  it.each(['research','full'] as const)('verifies %s access independently from the project page for asks and steering',async accessMode=>{
    const h=broker(),port=h.open(),ask=elevated(accessMode);
    const read=vi.fn(async()=>({[settingsKey]:ask.settings}));
    vi.stubGlobal('chrome',{storage:{local:{get:read}}});
    port.receive(ask);expect(h.native).toHaveLength(0);
    await flushBroker();expect(read).toHaveBeenCalledWith(settingsKey);
    expect(h.native[0].postMessage).toHaveBeenCalledWith(ask);
    const steer={...ask,id:'addition',op:'steer',expectedConversationId:'00000000-0000-7000-8000-000000000001',expectedTurnId:'current'};
    read.mockResolvedValueOnce({[settingsKey]:{...ask.settings,enabled:false}});
    port.receive(steer);await flushBroker();
    expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({id:'addition',type:'error',notAccepted:true,errorCode:'access_unverified'}));
    expect(h.native[0].postMessage).toHaveBeenCalledTimes(1);
    const second=h.open();second.receive(request('busy'));
    expect(second.postMessage).toHaveBeenCalledWith(expect.objectContaining({id:'busy',type:'error'}));
    port.receive({...steer,id:'retry'});await flushBroker();
    expect(h.native[0].postMessage).toHaveBeenLastCalledWith({...steer,id:'retry'});
    h.stop();
  });
  it('also pauses project-only asks and steering if access changed at the last handoff',async()=>{
    const h=broker(),port=h.open();
    const ask={...request(),accountId:ACCOUNT,settings:DEFAULT_CODEX_SETTINGS};
    const steer={...ask,id:'steer',op:'steer',expectedConversationId:'00000000-0000-7000-8000-000000000001',expectedTurnId:'active'};
    vi.stubGlobal('chrome',{storage:{local:{get:async()=>({[settingsKey]:elevated('full').settings})}}});
    for (const message of [ask,steer]) {
      port.receive(message);await flushBroker();
      expect(port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({id:message.id,type:'error',notAccepted:true,errorCode:'access_unverified'}));
    }
    expect(h.native).toHaveLength(0);
    port.receive({...request('check','status'),accountId:ACCOUNT});await flushBroker();
    expect(h.native[0].postMessage).toHaveBeenCalledWith(expect.objectContaining({op:'status'}));
    h.stop();
  });
  it('does not forward an elevated request on unverified, revoked, mismatched or API settings',async()=>{
    const h=broker(),port=h.open(),ask=elevated('full');
    const read=vi.fn()
      .mockRejectedValueOnce(new Error('Storage unavailable'))
      .mockResolvedValueOnce({[settingsKey]:DEFAULT_CODEX_SETTINGS})
      .mockResolvedValueOnce({[settingsKey]:{...ask.settings,accessMode:'research'}})
      .mockResolvedValueOnce({[settingsKey]:{...ask.settings,providerId:'22222222-2222-2222-2222-222222222222'}});
    vi.stubGlobal('chrome',{storage:{local:{get:read}}});
    for(let i=0;i<4;i++){
      port.receive(ask);await flushBroker();
      expect(port.postMessage).toHaveBeenCalledTimes(i+1);
      expect(port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({id:ask.id,type:'error',notAccepted:true,errorCode:'access_unverified'}));
    }
    expect(h.native).toHaveLength(0);
    const other=h.open();other.receive(request('ordinary'));
    expect(h.native[0].postMessage).toHaveBeenCalledExactlyOnceWith(request('ordinary'));
    h.stop();
  });
  it.each(['disconnect','timeout','post failure'])('marks only an unposted follow-up on native %s',async failure=>{
    vi.useFakeTimers();
    const h=broker(),port=h.open();
    const steer={...elevated(),id:'steer',op:'steer',expectedConversationId:'00000000-0000-7000-8000-000000000001',expectedTurnId:'active'};
    let finish!:(result:unknown)=>void;
    const read=vi.fn(()=>new Promise(done=>{finish=done;}));
    vi.stubGlobal('chrome',{storage:{local:{get:read}}});
    port.receive(request());port.receive(steer);
    expect(read).toHaveBeenCalledOnce();
    if(failure==='timeout')await vi.advanceTimersByTimeAsync(55_000);
    else if(failure==='disconnect')h.native[0].disconnected();
    else h.native[0].postMessage.mockImplementationOnce(()=>{throw new Error('Cannot post');});
    finish({[settingsKey]:steer.settings});await flushBroker();
    expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({id:'steer',type:'error',notAccepted:true}));
    if(failure==='timeout'){
      expect(h.native[0].disconnect).not.toHaveBeenCalled();
      h.native[0].receive({id:'ask-1',type:'done',text:'Complete'});
      expect(port.postMessage).toHaveBeenLastCalledWith({id:'ask-1',type:'done',text:'Complete'});
    }else{
      const askError=port.postMessage.mock.calls.find(([event])=>event.id==='ask-1')![0];
      expect(askError.type).toBe('error');expect(askError).not.toHaveProperty('notAccepted');
    }
    expect(h.native[0].postMessage).toHaveBeenCalledTimes(failure==='post failure'?2:1);
    expect(h.runtime.connectNative).toHaveBeenCalledOnce();
    h.stop();
  });
  it.each(['connection','settings timeout'])('releases an unposted ask on native %s failure',async failure=>{
    vi.useFakeTimers();
    const h=broker(),port=h.open(),ask=elevated();
    if(failure==='connection'){
      h.runtime.connectNative.mockImplementationOnce(()=>{throw new Error('Native unavailable');});
      port.receive(request());
    }else{
      let finish!:(result:unknown)=>void;
      vi.stubGlobal('chrome',{storage:{local:{get:()=>new Promise(done=>{finish=done;})}}});
      port.receive(ask);await vi.advanceTimersByTimeAsync(590_000);
      finish({[settingsKey]:ask.settings});await flushBroker();
    }
    expect(port.postMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({id:'ask-1',type:'error',notAccepted:true}));
    expect(h.native).toHaveLength(0);
    h.open().receive(request('next'));
    expect(h.native[0].postMessage).toHaveBeenCalledExactlyOnceWith(request('next'));
    h.stop();
  });
  it.each(['cancel','disconnect'])('cannot dispatch a late elevated request after %s during authorization',async action=>{
    const h=broker(),port=h.open(),other=h.open(),ask=elevated();
    let resolve!:(result:unknown)=>void;
    const read=vi.fn(()=>new Promise(done=>{resolve=done;}));
    vi.stubGlobal('chrome',{storage:{local:{get:read}}});
    port.receive(ask);other.receive(request('busy'));
    expect(other.postMessage).toHaveBeenCalledWith(expect.objectContaining({id:'busy',type:'error'}));
    if(action==='cancel'){
      port.receive(request('stop','cancel'));
      expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({id:ask.id,type:'error',notAccepted:true}));
      expect(port.postMessage).toHaveBeenCalledWith({id:'stop',type:'done'});
    } else port.disconnected();
    other.receive(request('next'));resolve({[settingsKey]:ask.settings});await flushBroker();
    expect(h.native).toHaveLength(1);expect(h.native[0].postMessage).toHaveBeenCalledExactlyOnceWith(request('next'));
    h.stop();
  });
  it('forwards response snapshots without releasing the turn lock and carries activity through done', () => {
    const h = broker(), port = h.open(); port.receive(request('answer'));
    const response = { id: 'answer', type: 'response', text: '', activity: 'Reading source', activityStatus: 'active' };
    h.native[0].receive(response); expect(port.postMessage).toHaveBeenLastCalledWith(response);
    const second = h.open(); second.receive(request('overlap'));
    expect(second.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'overlap', type: 'error' }));
    const done = { ...response, type: 'done', text: 'Final answer', activityStatus: 'completed' };
    h.native[0].receive(done); expect(port.postMessage).toHaveBeenLastCalledWith(done);
    second.receive(request('next')); expect(h.native[1].postMessage).toHaveBeenLastCalledWith(request('next'));
    h.stop();
  });
  it('uploads source chunks beside an active answer without holding or releasing its turn lock', () => {
    vi.useFakeTimers(); const h=broker(),port=h.open(),uploadId='12345678-1234-4234-8234-123456789abc';
    port.receive(request('answer'));
    for(let index=0;index<6;index++){
      const chunk={...request(`chunk-${index}`,'source-chunk'),uploadId,path:'main.tex',offset:index,content:'x'};
      port.receive(chunk);expect(h.native[0].postMessage).toHaveBeenLastCalledWith(chunk);
      h.native[0].receive({id:chunk.id,type:'source',uploadId});expect(port.postMessage).toHaveBeenLastCalledWith({id:chunk.id,type:'source',uploadId});
    }
    expect(vi.getTimerCount()).toBe(1);const second=h.open();second.receive(request('overlap'));expect(second.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({id:'overlap',type:'error'}));
    h.native[0].receive({id:'answer',type:'done',text:'Final'});expect(vi.getTimerCount()).toBe(0);h.stop();
  });
  it('keeps the active answer connected if a queued source upload times out', async () => {
    vi.useFakeTimers();const h=broker(),port=h.open();port.receive(request('answer'));
    port.receive({...request('upload','source-commit'),uploadId:'12345678-1234-4234-8234-123456789abc'});
    await vi.advanceTimersByTimeAsync(55_000);
    expect(port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({id:'upload',type:'error',message:expect.stringContaining('source synchronization timed out')}));
    expect(h.native[0].disconnect).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(1);
    const before=port.postMessage.mock.calls.length;h.native[0].receive({id:'upload',type:'source',snapshotId:'ab'.repeat(32)});expect(port.postMessage).toHaveBeenCalledTimes(before);
    h.native[0].receive({id:'answer',type:'delta',text:'Still answering'});expect(port.postMessage).toHaveBeenLastCalledWith({id:'answer',type:'delta',text:'Still answering'});h.stop();
  });
  it('settles history pages and holds the project lock during a conversation switch', async () => {
    vi.useFakeTimers();const h=broker(),first=h.open(),second=h.open();
    const conversationId='00000000-0000-7000-8000-000000000001';
    first.receive({...request('select','history-select'),conversationId});
    second.receive(request('overlap'));
    expect(second.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({id:'overlap',type:'error'}));
    h.native[0].receive({id:'select',type:'history',conversationId,messages:[]});
    expect(vi.getTimerCount()).toBe(0);
    second.receive(request('next'));
    expect(h.native[1].postMessage).toHaveBeenLastCalledWith(request('next'));
    h.stop();
  });
  it('rejects unrelated origins, frames and projects before native startup', () => {
    const h = broker();
    for (const origin of [{ ...sender(), id: 'other' }, { ...sender(), frameId: 1 }, { ...sender(), url: `https://www.overleaf.com.evil.test/project/${PROJECT}` }]) {
      expect(h.open(origin).disconnect).toHaveBeenCalledOnce();
    }
    const port = h.open(); port.receive({ ...request(), projectId: 'aaaaaaaaaaaaaaaaaaaaaaaa' });
    expect(port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error' }));
    port.receive({ ...request(), files: [{ path: '../private.tex', content: 'data' }] });
    expect(h.runtime.connectNative).not.toHaveBeenCalled(); h.stop();
  });

  it('forwards bounded stream events only for pending requests and retains its native connection', () => {
    const h = broker(), port = h.open(); port.receive(request());
    expect(h.runtime.connectNative).toHaveBeenCalledWith(CODEX_NATIVE_HOST);
    expect(h.native[0].postMessage).toHaveBeenCalledWith(request());
    h.native[0].receive({ id: 'unrelated', type: 'delta', text: 'wrong answer' });
    h.native[0].receive({ id: 'ask-1', type: 'delta', text: 42 });
    expect(port.postMessage).not.toHaveBeenCalled();
    h.native[0].receive({ id: 'ask-1', type: 'delta', text: 'Answer', hiddenDebug: 'private' });
    expect(port.postMessage).toHaveBeenLastCalledWith({ id: 'ask-1', type: 'delta', text: 'Answer' });
    h.native[0].receive({ id: 'ask-1', type: 'done', text: 'Answer' });
    const count = port.postMessage.mock.calls.length;
    h.native[0].receive({ id: 'ask-1', type: 'delta', text: 'late' });
    expect(port.postMessage).toHaveBeenCalledTimes(count);
    expect(h.native[0].disconnect).not.toHaveBeenCalled();
    port.receive(request('ask-2')); expect(h.native).toHaveLength(1); h.stop();
  });

  it('blocks a duplicate turn but allows a cancel message alongside an active turn', () => {
    const h = broker(), port = h.open(); port.receive(request()); port.receive(request('ask-2'));
    expect(port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'ask-2', type: 'error' }));
    port.receive(request('cancel-1', 'cancel'));
    expect(h.native[0].postMessage).toHaveBeenLastCalledWith(request('cancel-1', 'cancel'));
    h.stop();
  });

  it('holds a project turn across tabs until the original ask ends, including after cancel acknowledgement', () => {
    const h = broker(), first = h.open(), second = h.open();
    first.receive(request('first'));
    second.receive(request('new', 'new-chat'));
    expect(second.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'new', type: 'error' }));
    expect(h.native).toHaveLength(1);
    second.receive(request('check', 'status'));
    expect(h.native).toHaveLength(2);
    h.native[1].receive({ id: 'check', type: 'status', available: true });
    first.receive(request('cancel', 'cancel'));
    h.native[0].receive({ id: 'cancel', type: 'done' });
    second.receive(request('still-busy'));
    expect(second.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'still-busy', type: 'error', notAccepted: true }));
    h.native[0].receive({ id: 'first', type: 'done', text: 'Partial response' });
    second.receive(request('second'));
    expect(h.native[1].postMessage).toHaveBeenLastCalledWith(request('second'));
    second.disconnected();
    first.receive(request('fresh', 'new-chat'));
    expect(h.native[0].postMessage).toHaveBeenLastCalledWith(request('fresh', 'new-chat'));
    h.stop();
  });

  it('allows separate projects to answer concurrently', () => {
    const h = broker(), first = h.open(); first.receive(request('first'));
    const otherProject = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const second = h.open({ ...sender(), url: `https://www.overleaf.com/project/${otherProject}` });
    second.receive({ ...request('second'), projectId: otherProject });
    expect(h.native).toHaveLength(2);
    expect(h.native[1].postMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 'second', projectId: otherProject }));
    h.stop();
  });

  it('disconnects native work with the originating tab and reports bounded native failures', () => {
    const h = broker(), port = h.open(); port.receive(request()); port.disconnected();
    expect(h.native[0].disconnect).toHaveBeenCalledOnce();
    const other = h.open(); other.receive(request('status', 'status'));
    h.runtime.lastError = { message: 'Native host not installed' }; h.native[1].disconnected();
    expect(other.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'status', type: 'error', message: 'Native host not installed' }));
    expect(other.disconnect).toHaveBeenCalledOnce(); h.stop();
  });

  it('bounds requests that never complete and closes the stale process', async () => {
    vi.useFakeTimers(); const h = broker(), port = h.open(); port.receive(request('status', 'status'));
    await vi.advanceTimersByTimeAsync(55000);
    expect(port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error', message: 'Codex request timed out.' }));
    expect(h.native[0].disconnect).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0); h.stop();
  });
});

describe('Codex page client', () => {
  it.each(['ask','steer'] as const)('marks %s unsent on synchronous connection failure, including an invalidated tab',async op=>{
    const h=clientHarness(),events=vi.fn();
    h.runtime.connect.mockImplementationOnce(()=>{throw new Error('Extension context invalidated');});
    await expect(h.client.request(op,{question:'Check'},events)).rejects.toThrow('Refresh');
    await expect(h.client.request(op,{question:'Check again'},events)).rejects.toThrow('Refresh');
    expect(events).toHaveBeenCalledTimes(2);
    for(const [event] of events.mock.calls)expect(event).toMatchObject({type:'error',notAccepted:true});
    expect(h.runtime.connect).toHaveBeenCalledOnce();h.client.close();
  });
  it.each(['post failure','disconnect','timeout'])('distinguishes synchronous refusal from a lost reply on page %s',async failure=>{
    vi.useFakeTimers();
    const h=clientHarness(),askEvents=vi.fn(),steerEvents=vi.fn();
    const ask=h.client.request('ask',{question:'First'},askEvents).catch(error=>error);
    if(failure==='post failure')h.ports[0].postMessage.mockImplementationOnce(()=>{throw new Error('Disconnected port');});
    const steer=h.client.request('steer',{question:'Second'},steerEvents).catch(error=>error);
    if(failure==='disconnect')h.ports[0].disconnected();
    if(failure==='timeout')await vi.advanceTimersByTimeAsync(600_000);
    expect(await ask).toBeInstanceOf(Error);expect(await steer).toBeInstanceOf(Error);
    expect(askEvents).not.toHaveBeenCalled();
    if(failure==='post failure')expect(steerEvents).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({type:'error',notAccepted:true}));
    else expect(steerEvents).not.toHaveBeenCalled();
    expect(h.runtime.connect).toHaveBeenCalledOnce();expect(h.ports[0].postMessage).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);h.client.close();
  });
  it('shares one port, matches replies, and delivers streamed deltas before completion', async () => {
    const h = clientHarness(), events = vi.fn();
    const answer = h.client.request('ask', { question: 'Why?' }, events);
    const status = h.client.request('status');
    const a = h.ports[0].postMessage.mock.calls[0][0], b = h.ports[0].postMessage.mock.calls[1][0];
    expect(a).toMatchObject({ op: 'ask', projectId: PROJECT, accountId: ACCOUNT });
    h.ports[0].receive({ id: a.id, type: 'delta', text: 'Because ' });
    expect(events).toHaveBeenCalledWith({ id: a.id, type: 'delta', text: 'Because ' });
    h.ports[0].receive({ id: b.id, type: 'status', available: true, authenticated: true });
    await expect(status).resolves.toMatchObject({ available: true });
    h.ports[0].receive({ id: a.id, type: 'done', text: 'Because it follows.' });
    await expect(answer).resolves.toMatchObject({ text: 'Because it follows.' });
    expect(h.runtime.connect).toHaveBeenCalledOnce(); h.client.close();
  });

  it('rejects an uncertain turn on disconnect and reconnects for the next request', async () => {
    const h = clientHarness(); const first = h.client.request('ask', { question: 'Why?' }).catch(error => error);
    h.runtime.lastError = { message: 'Host unavailable' }; h.ports[0].disconnected();
    expect(await first).toMatchObject({ message: 'Host unavailable' });
    const second = h.client.request('status'); expect(h.ports).toHaveLength(2);
    const id = h.ports[1].postMessage.mock.calls[0][0].id;
    h.ports[1].receive({ id, type: 'status', available: true }); await expect(second).resolves.toMatchObject({ available: true }); h.client.close();
  });

  it('cleans timeout timers and permits retry after explicit closure', async () => {
    vi.useFakeTimers(); const h = clientHarness(); const result = h.client.request('new-chat').catch(error => error);
    await vi.advanceTimersByTimeAsync(60000);
    expect(await result).toBeInstanceOf(Error); expect(vi.getTimerCount()).toBe(0);
    expect(h.ports[0].disconnect).toHaveBeenCalledOnce(); h.client.close();
  });

  it('does not let a delayed disconnect from an old port cancel a new connection', async () => {
    const h = clientHarness(); const first = h.client.request('status').catch(error => error);
    h.ports[0].autoDisconnect = false; h.client.close(); await first;
    const second = h.client.request('status'); const observed = second.catch(error => error);
    h.ports[0].disconnected();
    const id = h.ports[1].postMessage.mock.calls[0][0].id;
    h.ports[1].receive({ id, type: 'status', available: true });
    expect(await observed).toMatchObject({ type: 'status', available: true }); h.client.close();
  });

  it('recovers from an unusable port whose postMessage throws synchronously', async () => {
    vi.useFakeTimers(); const h = clientHarness(); const initial = h.client.request('status');
    const firstId = h.ports[0].postMessage.mock.calls[0][0].id;
    h.ports[0].receive({ id: firstId, type: 'status', available: true }); await initial;
    h.ports[0].postMessage.mockImplementation(() => { throw new Error('Disconnected port'); });
    const observed = h.client.request('history-read');
    await vi.advanceTimersByTimeAsync(150);
    expect(h.ports).toHaveLength(2);
    const id = h.ports[1].postMessage.mock.calls[0][0].id; h.ports[1].receive({ id, type: 'history', messages: [] });
    expect(await observed).toMatchObject({ type:'history', messages:[] }); h.client.close();
  });

  it('contains runtime invalidation while disconnecting rather than abandoning pending promises', async () => {
    const h = clientHarness(); const result = h.client.request('status').catch(error => error);
    Object.defineProperty(h.runtime, 'lastError', { get() { throw new Error('Extension context invalidated'); } });
    expect(() => h.ports[0].disconnected()).not.toThrow();
    expect(await result).toBeInstanceOf(Error); h.client.close();
  });

  it('settles and cleans a request even when its rendering callback throws', async () => {
    vi.useFakeTimers(); const h = clientHarness();
    const result = h.client.request('ask', { question: 'Why?' }, () => { throw new Error('View already removed'); });
    const id = h.ports[0].postMessage.mock.calls[0][0].id;
    expect(() => h.ports[0].receive({ id, type: 'done', text: 'Answer' })).not.toThrow();
    await expect(result).resolves.toMatchObject({ text: 'Answer' });
    expect(vi.getTimerCount()).toBe(0); h.client.close();
  });
});

describe('bounded project-local display history', () => {
  it('roundtrips separate activity and answer fields while enforcing the shared cache budget', async () => {
    let listener!: (raw: unknown, sender: chrome.runtime.MessageSender, respond: (value: unknown) => void) => boolean | undefined;
    const runtime = { id: EXTENSION, onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } };
    const values: Record<string, unknown> = {};
    const storage = { get: async () => values, set: vi.fn(async (next: Record<string, unknown>) => { Object.assign(values, next); }) };
    registerCodexHistory(runtime as unknown as typeof chrome.runtime, storage as unknown as chrome.storage.StorageArea, allowedNativeSender);
    const assistant = { role: 'assistant', text: 'Final answer', activity: 'Read the manuscript', activityStatus: 'completed' };
    const messages = [{ role: 'user', text: 'Explain' }, assistant];
    const dispatch = (action: string, records: unknown = messages) => new Promise(resolve => listener({ type: 'opt:codex-history', projectId: PROJECT, accountId: ACCOUNT, action, messages: records }, sender(), resolve));
    expect(await dispatch('write')).toEqual({ ok: true });
    expect(await dispatch('read')).toEqual({ messages });
    for (const change of [{ role: 'user' }, { activity: false }, { activityStatus: 'unknown' }, { text: 'x'.repeat(250_000), activity: 'x'.repeat(150_001) }]) {
      expect(await dispatch('write', [{ ...assistant, ...change }])).toEqual({ ok: false });
    }
    expect(storage.set).toHaveBeenCalledOnce();
  });
  it('roundtrips answer quotes with editor selections and rejects invalid or oversized answer quote histories',async()=>{
    let listener!: (raw:unknown,sender:chrome.runtime.MessageSender,respond:(value:unknown)=>void)=>boolean|undefined;
    const runtime={id:EXTENSION,onMessage:{addListener:(fn:typeof listener)=>{listener=fn;}}};
    const values:Record<string,unknown>={};
    const storage={get:async()=>values,set:vi.fn(async(next:Record<string,unknown>)=>{Object.assign(values,next);})};
    registerCodexHistory(runtime as unknown as typeof chrome.runtime,storage as unknown as chrome.storage.StorageArea,allowedNativeSender);
    const answerQuote={text:'A formula: \\(x^2\\)',messageId:'assistant-1'};
    const selection={path:'notes.tex',text:'x',from:0,to:1,startLine:1,endLine:1,before:'',after:''};
    const messages=[{role:'user',text:'Explain',selection,answerQuote},{role:'assistant',text:'Answer'}];
    const dispatch=(action:string,records:unknown=messages)=>new Promise(resolve=>listener({type:'opt:codex-history',projectId:PROJECT,accountId:ACCOUNT,action,messages:records},sender(),resolve));
    expect(await dispatch('write')).toEqual({ok:true});
    expect(await dispatch('read')).toEqual({messages});
    for(const quote of [{text:''},{text:'x'.repeat(64_001)},{text:'ok',extra:true},{text:'ok',messageId:'bad/id'}])expect(await dispatch('write',[{role:'user',text:'why',answerQuote:quote}])).toEqual({ok:false});
    expect(await dispatch('write',[{role:'assistant',text:'why',answerQuote}])).toEqual({ok:false});
    expect(await dispatch('write',Array.from({length:7},()=>({role:'user',text:'why',answerQuote:{text:'x'.repeat(64_000)}})))).toEqual({ok:false});
    expect(storage.set).toHaveBeenCalledOnce();
  });

  it('roundtrips the exact quoted selection while rejecting forged ranges and oversized quote histories', async () => {
    let listener!: (raw: unknown, sender: chrome.runtime.MessageSender, respond: (value: unknown) => void) => boolean | undefined;
    const runtime = { id: EXTENSION, onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } };
    const values: Record<string, unknown> = {};
    const storage = { get: async () => values, set: vi.fn(async (next: Record<string, unknown>) => { Object.assign(values, next); }) };
    registerCodexHistory(runtime as unknown as typeof chrome.runtime, storage as unknown as chrome.storage.StorageArea, allowedNativeSender);
    const selection = { path: 'notes.tex', text: 'x=0', from: 12, to: 15, startLine: 2, endLine: 2, before: '', after: '' };
    const messages = [{ role: 'user', text: 'Why?', selection }, { role: 'assistant', text: 'Because.' }];
    const dispatch = (action: string, records = messages) => new Promise(resolve => listener({ type: 'opt:codex-history', projectId: PROJECT, accountId: ACCOUNT, action, messages: records }, sender(), resolve));
    expect(await dispatch('write')).toEqual({ ok: true });
    expect(await dispatch('read')).toEqual({ messages });
    expect(await dispatch('write', [{ ...messages[0], selection: { ...selection, to: 19 } }])).toEqual({ ok: false });
    const large = { ...selection, text: 'x'.repeat(64_000), from: 0, to: 64_000 };
    expect(await dispatch('write', Array.from({ length: 7 }, () => ({ role: 'user', text: '', selection: large })))).toEqual({ ok: false });
    expect(storage.set).toHaveBeenCalledOnce();
  });
  it('validates origin/project/account and does not write oversized or extra-field records', async () => {
    let listener!: (raw: unknown, sender: chrome.runtime.MessageSender, respond: (value: unknown) => void) => boolean | undefined;
    const runtime = { id: EXTENSION, onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } };
    const storage = { get: vi.fn(async () => ({})), set: vi.fn(async (_items: Record<string, unknown>) => {}) };
    registerCodexHistory(runtime as unknown as typeof chrome.runtime, storage as unknown as chrome.storage.StorageArea, allowedNativeSender);
    const dispatch = (change: Record<string, unknown>, origin = sender()) => new Promise(resolve => listener({ type: 'opt:codex-history', projectId: PROJECT, accountId: ACCOUNT, action: 'write', messages: [{ role: 'user', text: 'Question' }], ...change }, origin, resolve));
    expect(await dispatch({})).toEqual({ ok: true }); expect(storage.set).toHaveBeenCalledOnce();
    expect(Object.keys(storage.set.mock.calls[0][0] as object)[0]).toContain(`codex:${ACCOUNT}:${PROJECT}`);
    await dispatch({ projectId: 'aaaaaaaaaaaaaaaaaaaaaaaa' }); await dispatch({ accountId: '' });
    await dispatch({ messages: [{ role: 'user', text: 'a'.repeat(400001) }] });
    await dispatch({ messages: [{ role: 'user', text: 'Question', hidden: 'extra' }] });
    await dispatch({}, { ...sender(), frameId: 1 });
    expect(storage.set).toHaveBeenCalledOnce();
  });
});

describe('durable cross-window prompt queue',()=>{
  it('uses atomic revisions so two windows cannot both mark the same queued item as sending',async()=>{
    let listener!:(raw:any,sender:chrome.runtime.MessageSender,respond:(value:any)=>void)=>boolean|undefined;
    const runtime={id:EXTENSION,onMessage:{addListener:(fn:typeof listener)=>{listener=fn;}}};
    const values:Record<string,unknown>={};const storage={get:vi.fn(async()=>({...values})),set:vi.fn(async(next:Record<string,unknown>)=>{await Promise.resolve();Object.assign(values,next);})};
    registerCodexHistory(runtime as unknown as typeof chrome.runtime,storage as unknown as chrome.storage.StorageArea,allowedNativeSender);
    const dispatch=(data:Record<string,unknown>)=>new Promise<any>(resolve=>listener({type:'opt:codex-queue',projectId:PROJECT,accountId:ACCOUNT,...data},sender(),resolve));
    const item={id:'pending-1',state:'queued',prompt:{question:'Follow up',settings:{enabled:true,model:'',effort:'',instructions:'',contextMode:'project'},files:[{path:'main.tex',content:'Captured source'}],note:'',conversationId:'11111111-2222-3333-4444-555555555555'}};
    expect(await dispatch({action:'write',expectedRevision:'',items:[]})).toEqual({ok:true,revision:''});
    expect(storage.set).not.toHaveBeenCalled();
    const saved=await dispatch({action:'write',expectedRevision:'',items:[item]});expect(saved.ok).toBe(true);
    const snapshotA=await dispatch({action:'read'}),snapshotB=await dispatch({action:'read'});expect(snapshotA.revision).toBe(snapshotB.revision);
    const results=await Promise.all([dispatch({action:'write',expectedRevision:snapshotA.revision,items:[{...item,state:'sending'}]}),dispatch({action:'write',expectedRevision:snapshotB.revision,items:[{...item,state:'sending'}]})]);
    expect(results.filter(r=>r.ok)).toHaveLength(1);expect(results.find(r=>!r.ok)?.message).toContain('another window');
    expect((await dispatch({action:'read'})).items[0].state).toBe('sending');expect(storage.set).toHaveBeenCalledTimes(2);
  });
  it('rejects malformed queue snapshots without writing selected manuscript text',async()=>{
    let listener!:(raw:any,sender:chrome.runtime.MessageSender,respond:(value:any)=>void)=>boolean|undefined;
    const runtime={id:EXTENSION,onMessage:{addListener:(fn:typeof listener)=>{listener=fn;}}},storage={get:vi.fn(async()=>({})),set:vi.fn(async()=>{})};
    registerCodexHistory(runtime as unknown as typeof chrome.runtime,storage as unknown as chrome.storage.StorageArea,allowedNativeSender);
    const result=await new Promise(resolve=>listener({type:'opt:codex-queue',projectId:PROJECT,accountId:ACCOUNT,action:'write',expectedRevision:'',items:[{id:'bad',state:'queued',prompt:{question:'x',files:[{path:'../escape',content:'private'}]}}]},sender(),resolve));
    expect(result).toEqual({ok:false,message:'Invalid queued messages.'});expect(storage.set).not.toHaveBeenCalled();
  });
});
