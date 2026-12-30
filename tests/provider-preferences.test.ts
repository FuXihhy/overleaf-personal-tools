import { afterEach, describe,expect,it,vi } from 'vitest';
import { projectSettings,switchCodexProvider } from '../src/codex/provider-preferences';
import { ANTIGRAVITY_PROVIDER_ID as agy,DEFAULT_CODEX_SETTINGS as base, validateCodexSettings } from '../src/codex/types';
import { loadCodexSettings,readCodexDefaults,saveCodexSettings,saveCodexDefaults,loadCodexPanelPosition } from '../src/codex/storage';
import { chooseModel } from '../src/settings/model-choice';

const api='11111111-2222-4444-5555-666666666666';
describe('per-project source choices',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it.each(['research','full'] as const)('preserves %s across providers and only sends active settings',mode=>{
    const codex={...base,model:'a',effort:'high',accessMode:mode};
    const away=switchCodexProvider(codex,agy);
    const custom={...switchCodexProvider({...away,apiModel:'sample-xhigh'},api),apiModel:'model',apiEffort:'max',apiMaxReadRounds:3};
    const before=structuredClone(custom);
    const back=switchCodexProvider(custom,'');
    expect(custom).toEqual(before);
    expect(validateCodexSettings(back)).toEqual(codex);
    expect(validateCodexSettings(switchCodexProvider(back,agy))).toEqual({...base,model:'a',effort:'high',providerId:agy,apiModel:'sample-xhigh'});
    expect(validateCodexSettings(switchCodexProvider(back,api))).toEqual(validateCodexSettings(custom));
    const revoked={...back};delete revoked.accessMode;
    expect(switchCodexProvider(switchCodexProvider(revoked,api),'').accessMode).toBeUndefined();
  });
  it('strips stale access, invalid remembered data and CLI budgets',()=>{
    const dirty={...base,providerPreferences:{codex:'full',external:{[agy]:{apiModel:'bad id',apiMaxReadRounds:5},bad:{apiModel:'x'}}}};
    expect(projectSettings(dirty)).toEqual(base);
    expect(projectSettings({...dirty,providerId:api,accessMode:'full'}).accessMode).toBeUndefined();
  });
  it('isolates the model history across providers, projects and accounts and excludes it from requests and defaults',async()=>{
    const values:Record<string,unknown>={};
    vi.stubGlobal('chrome',{storage:{local:{get:async(k:string)=>({[k]:values[k]}),set:async(v:object)=>Object.assign(values,v)}}});
    const models=[{id:'first',displayName:'A',efforts:['low','high']},{id:'second',displayName:'B',efforts:['low']}];
    const original={...base,accessMode:'research' as const,model:'first',effort:'high'};
    const second=chooseModel(original,'second',models);
    expect(second.unavailable).toBe(true);
    expect(second.next.effort).toBe('');
    const away=switchCodexProvider(second.next,api);
    const selected=chooseModel(away,'first',models).next;
    expect(selected.apiEffort).toBeUndefined();
    const apiSecond=chooseModel({...selected,apiEffort:'low'},'second',models).next;
    expect(apiSecond.apiEffort).toBeUndefined();
    const stored=switchCodexProvider(apiSecond,'');
    await saveCodexSettings('P','A',stored);
    const restored=await loadCodexSettings('P','A');
    expect(validateCodexSettings(restored)).toEqual({...original,model:'second',effort:''});
    expect(chooseModel(restored,'first',models).next).toMatchObject(original);
    expect(chooseModel(switchCodexProvider(restored,api),'first',models).next.apiEffort).toBe('low');
    await saveCodexDefaults('A',{settings:stored,panelPosition:'left',busyMessageBehavior:'queue',askForTitle:false,clickToCopy:false,copyToast:false});
    for (const [project,user] of [['P','B'],['Q','A']]) {
      const unrelated=await loadCodexSettings(project,user);
      expect(unrelated).not.toHaveProperty('providerPreferences');
      expect(chooseModel(unrelated,'first',models).next.effort).toBe('');
    }
  });
  it('remembers an explicit Default and verifies saved tiers against a new catalogue',()=>{
    const models=['a','b'].map(id=>({id,displayName:id,efforts:['high','low']}));
    const second=chooseModel({...base,model:'a',effort:'high'},'b',models).next;
    expect(second.effort).toBe('high');
    const back=chooseModel({...second,effort:''},'a',models).next;
    expect(back.effort).toBe('high');
    const again=chooseModel(back,'b',models).next;
    expect(again.effort).toBe('');
    const dropped=chooseModel(again,'a',[{...models[0],efforts:['low']}]);
    expect(dropped.next.effort).toBe('');expect(dropped.unavailable).toBe(true);
  });
  it('restores only real advertised variants and honors manual API identifiers',()=>{
    const models=['a-low','a-medium','a-high','b-medium','b-xhigh'].map(id=>({id,displayName:id}));
    for(const providerId of [api,agy]) {
      const from={...base,providerId,apiModel:'a-high'};
      const b=chooseModel(from,'b-medium',models).next;
      expect(b.apiModel).toBe('b-medium');
      const a=chooseModel({...b,apiModel:'b-xhigh'},'a-medium',models).next;
      expect(a.apiModel).toBe('a-high');
      expect(a).not.toHaveProperty('apiEffort');
      const fewer=chooseModel(a,'b-medium',models.filter(m=>m.id!=='b-xhigh'));
      expect(fewer.next.apiModel).toBe('b-medium');
      expect(fewer.next).not.toHaveProperty('apiEffort');
      if(providerId===api)expect(chooseModel(a,'b-medium',models,undefined,true).next.apiModel).toBe('b-medium');
    }
  });
  it('sanitizes a bounded project-only effort list even for untrusted model names',()=>{
    const bad=[{model:'invalid model',effort:'high'},{providerId:'invalid',model:'good',effort:'high'},
      {model:'a',effort:'invented'},{providerId:api,model:'ok',effort:'ultra'}];
    expect(projectSettings({...base,providerPreferences:{efforts:bad}})).toEqual(base);
    const many=Array.from({length:140},(_,i)=>({model:'m'+i,effort:'low',instructions:'ignored'}));
    const prefs=projectSettings({...base,providerPreferences:{efforts:many}}).providerPreferences!;
    expect(prefs.efforts?.length).toBe(128);
    expect(prefs.efforts?.at(-1)).toEqual({model:'m139',effort:'low'});
  });
  it('isolates inactive choices and restores saved defaults without leaking project instructions',async()=>{
    const values:Record<string,unknown>={};
    vi.stubGlobal('chrome',{storage:{local:{get:async(k:string)=>({[k]:values[k]}),set:async(v:object)=>Object.assign(values,v)}}});
    const initial=switchCodexProvider({...base,accessMode:'research',instructions:'only in A'},agy);
    await saveCodexSettings('A','owner',initial);
    expect(switchCodexProvider(await loadCodexSettings('A','owner'),'').accessMode).toBe('research');
    await saveCodexDefaults('owner',{settings:initial,panelPosition:'right',busyMessageBehavior:'steer',askForTitle:true,clickToCopy:true,copyToast:false});
    const other=await loadCodexSettings('B','owner');
    expect(other.instructions).toBe('');expect(switchCodexProvider(other,'').accessMode).toBeUndefined();
    const defaults=await readCodexDefaults('owner');
    await saveCodexSettings('A','owner',{...defaults.settings,instructions:initial.instructions},'project',agy,defaults);
    expect(await loadCodexPanelPosition('A','owner')).toBe('right');
    expect((await loadCodexSettings('A','owner')).instructions).toBe('only in A');
    expect(await loadCodexSettings('A','someone')).toEqual(base);
  });
});
