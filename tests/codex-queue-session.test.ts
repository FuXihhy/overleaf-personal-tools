import {afterEach,describe,expect,it,vi} from 'vitest';
import {QueueSession, QueueConflict} from '../src/codex/queue-session';
import {PromptQueue,type QueuedPrompt} from '../src/codex/prompt-queue';
import {DEFAULT_CODEX_SETTINGS} from '../src/codex/types';

const scope={projectId:'0'.repeat(24),accountId:'1'.repeat(24)};
const entry=(id:string):QueuedPrompt=>({id,state:'queued',prompt:{
  question:id,settings:{...DEFAULT_CODEX_SETTINGS,contextMode:'selection'},files:[],note:''
}});
async function tabs(initial:QueuedPrompt[]=[]){
  let revision=0,stored=initial;
  const sendMessage=vi.fn(async req=>{
    if(req.action==='read')return {ok:true,revision:String(revision),items:structuredClone(stored)};
    if(req.expectedRevision!==String(revision))return {ok:false,conflict:true};
    stored=structuredClone(req.items);return {ok:true,revision:String(++revision)};
  });
  vi.stubGlobal('chrome',{runtime:{sendMessage}});
  const a=new QueueSession(scope),b=new QueueSession(scope);
  await Promise.all([a.restore(new PromptQueue()),b.restore(new PromptQueue())]);
  return {a,b,stored:()=>stored,writes:()=>revision};
}
afterEach(()=>vi.unstubAllGlobals());
describe('project queue across pages',()=>{
  it('never writes for ordinary turns and rebases a new follow-up after the other tab drains',async()=>{
    const {a,b,writes,stored}=await tabs();
    await a.save([]);await a.save([]);expect(writes()).toBe(0);
    await a.save([entry('one')]);await a.save([]);
    await b.save([entry('two')]);expect(stored()).toEqual([entry('two')]);
  });
  it('preserves independent appends through edits, promotion and removal',async()=>{
    const {a,b,stored}=await tabs();
    await Promise.all([a.save([entry('a')]),b.save([entry('b')])]);
    expect(stored().map(x=>x.id)).toEqual(['a','b']);
    const edit=entry('b');edit.prompt.question='edited';
    await b.save([edit]);
    await a.save([{...entry('a'),state:'sending'}]);
    expect(stored()[1]).toEqual(edit);
    await a.save([]);expect(stored()).toEqual([edit]);
    await b.save([]);expect(stored()).toEqual([]);
  });
  it('does not claim the same entry twice, even with identical sending markers',async()=>{
    const {a,b,stored}=await tabs([entry('a')]);
    const sending:QueuedPrompt={...entry('a'),state:'sending'};
    await a.save([sending]);await expect(b.save([sending])).rejects.toBeInstanceOf(QueueConflict);
    expect(stored()).toEqual([sending]);await a.save([]);
    await expect(b.save([sending])).rejects.toBeInstanceOf(QueueConflict);
    expect(stored()).toEqual([]);
  });
  it('preserves a live admission marker when a second page restores it',async()=>{
    const marker:QueuedPrompt={...entry('a'),state:'sending'};
    const {b,stored}=await tabs([marker]);
    expect(b.canEdit('a')).toBe(false);
    await expect(b.save([entry('a')])).rejects.toBeInstanceOf(QueueConflict);
    expect(stored()).toEqual([marker]);
  });
  it('drops snapshots queued behind a failed write and permits a fresh attempt',async()=>{
    const {a,writes,stored}=await tabs();
    vi.mocked(chrome.runtime.sendMessage).mockRejectedValueOnce(new Error('Transient failure'));
    const results=await Promise.allSettled([a.save([entry('q')]),a.save([entry('q')])]);
    expect(results.map(r=>r.status)).toEqual(['rejected','rejected']);
    expect(writes()).toBe(0);
    await a.save([entry('retry')]);expect(stored()).toEqual([entry('retry')]);
  });
  it('compares stored values independent of key order and undefined properties',async()=>{
    const {a,b,stored}=await tabs([entry('one')]);
    await b.save([entry('one'),entry('two')]);
    const row=stored()[0];stored()[0]={state:row.state,prompt:{...row.prompt,selection:undefined},id:row.id};
    await a.save([{...entry('one'),state:'sending'}]);
    expect(stored().map(r=>r.state)).toEqual(['sending','queued']);
  });
  it('does not silently promote a stale question after another page edited it',async()=>{
    const {a,b,stored}=await tabs([entry('one')]);
    const changed=entry('one'); changed.prompt.question='new';
    await a.save([changed]);await b.save([entry('one'),entry('two')]);
    await expect(b.save([{...entry('one'),state:'sending'},entry('two')])).rejects.toBeInstanceOf(QueueConflict);
    expect(stored()).toEqual([changed,entry('two')]);
  });
});
