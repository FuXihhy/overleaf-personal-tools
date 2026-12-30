import { getLocale } from '../i18n';
import { codexAccessLabel, panelText, type PanelMessageKey } from '../settings/messages';
import { groupModelVariants } from '../settings/model-variants';
import { chooseModel, codexEffortLevels } from '../settings/model-choice';
import { externalEffort } from '../settings/external-effort';
import { ANTIGRAVITY_PROVIDER_ID, codexAccessMode, codexCacheMode, type APIProfile, type CodexModel, type CodexSettings } from './types';

export interface ComposerState {
  settings: CodexSettings;
  models?: CodexModel[];
  profile?: APIProfile;
  cacheFailureMessage?:string;
  snapshot?: {count:number; syncedAt:number; mode:ReturnType<typeof codexCacheMode>};
}
export interface ComposerOptions {
  getComposerState?(): ComposerState;
  onSaveComposer?(previous:CodexSettings, next:CodexSettings): Promise<void>;
  onSyncProjectCache?(): Promise<string>;
}

const effortKeys:Record<string,PanelMessageKey> = {
  none:'codexEffortNone',minimal:'codexEffortMinimal',low:'codexEffortLow',medium:'codexEffortMedium',
  high:'codexEffortHigh',xhigh:'codexEffortXhigh',max:'codexEffortMax',ultra:'codexEffortUltra',
};
const modes = ['project','research','full'] as const;

function selector(parent:HTMLElement, id:string) {
  const field = document.createElement('div');
  const label = document.createElement('label');
  const select = document.createElement('select');
  select.id = 'opt-quick-' + id;
  label.htmlFor = select.id;
  label.className = 'opt-codex-input-label';
  field.append(label,select);
  parent.append(field);
  return {label,select};
}

function choices(field:ReturnType<typeof selector>, title:string, items:[string,string][], value:string, unavailable:string) {
  const { select,label } = field;
  label.textContent = title;
  const options = items.map(([id,text])=>new Option(text,id));
  if (!items.some(([id])=>id===value)) options.push(new Option(value+' · '+unavailable,value));
  select.replaceChildren(...options);
  select.value=value;
  select.dataset.tooltip=title+' · '+select.selectedOptions[0].textContent;
}

// Construct once. Streaming tokens and draft keystrokes must not close an
// active native menu, steal focus or rebuild a provider's whole model list.
export function composerSettings(options:ComposerOptions, bind:(node:HTMLElement)=>void,
  refresh:()=>void, fail:(error:unknown)=>void, userAction:(e:Event)=>boolean) {
  const row = document.createElement('div');
  row.className='opt-codex-quick';
  const model=selector(row,'model'), effort=selector(row,'effort'), access=selector(row,'access');
  // Only the closed label is clipped at the start. Keep native options, hover
  // text, accessibility names and keyboard interaction intact.
  const shortLabel=document.createElement('span');
  shortLabel.className='opt-codex-model-name';
  shortLabel.setAttribute('aria-hidden','true');
  const name=document.createElement('bdi');
  shortLabel.append(name);
  model.select.after(shortLabel);
  const notice=document.createElement('span');
  notice.className='opt-codex-effort-note';
  notice.setAttribute('role','status');
  row.append(notice);
  let clearNotice:ReturnType<typeof setTimeout>|undefined;
  const cache=document.createElement('button');
  cache.className='opt-codex-cache-summary';
  cache.type='button';
  const cacheLabel=document.createElement('span');
  cache.append(cacheLabel);
  for(const el of [model.select,effort.select,access.select,cache])bind(el);
  let saving=false, last:ComposerState|undefined, lastLocale='', lastProblem='', lastDisabled=false;
  let change:(target:HTMLSelectElement,value:string)=>ReturnType<typeof chooseModel>|undefined;
  async function save(event:Event) {
    const target=event.currentTarget as HTMLSelectElement;
    if (!last || !options.onSaveComposer || saving || target.disabled || !userAction(event)
      || (target===access.select && !event.isTrusted)) { last=undefined; refresh();return; }
    const previous=last.settings, choice=change(target,target.value);
    if (!choice) { last=undefined;refresh();return; }
    clearTimeout(clearNotice);notice.textContent='';
    saving=true;
    let saved=false;
    try {
      refresh();
      await options.onSaveComposer(previous,choice.next);
      saved=true;
    } catch(error) { fail(error); }
    finally { saving=false;last=undefined;refresh(); }
    if (saved && choice.unavailable && row.isConnected && effort.select.selectedOptions.length) {
      notice.textContent=panelText(getLocale(),'codexEffortAdjusted',{level:effort.select.selectedOptions[0].text});
      clearNotice=setTimeout(()=>{notice.textContent='';},2600);
    }
  }
  for(const control of [model,effort,access])control.select.onchange=save;

  function update(disabled:boolean, problem:string|null, sync:''|'busy'|'done'='', receipt?:string) {
    const state=options.getComposerState?.();
    if(row.hidden!==!state)row.hidden=!state;
    const noBadge=!state || problem==='error';
    if(cache.hidden!==noBadge)cache.hidden=noBadge;
    if(!state)return;
    const {settings,models,profile,snapshot}=state;
    const locale=getLocale(),zh=locale==='zh', blocked=saving||disabled;
    if(last?.settings===settings && last.models===models && last.profile===profile && last.snapshot===snapshot &&
      lastLocale===locale && lastProblem===(problem||'') && lastDisabled===blocked && cache.dataset.sync===sync)return;
    last=state;lastLocale=locale;lastProblem=problem||'';lastDisabled=blocked;
    const t=(key:PanelMessageKey)=>panelText(locale,key);
    const external=!!settings.providerId, cli=settings.providerId===ANTIGRAVITY_PROVIDER_ID;
    const available=models??[];
    const groups=external?groupModelVariants(available):[];
    const selected=external?settings.apiModel||'':settings.model;
    const effective=selected||profile?.model;
    const group=groups.find(g=>g.id===effective || g.variants.some(v=>v.id===effective));
    const variant=external?externalEffort(settings,group,profile):undefined;
    const listed=external?groups:available;
    const defaultModel=cli?t('codexAntigravityDefaultModel'):external?profile?.model||t('codexDefaultEffort'):t('codexDefaultModel');
    choices(model,t('codexModel'),[['',defaultModel],...listed.map(m=>[m.id,m.displayName] as [string,string])],
      selected && group ? group.id : selected,t('codexEffortUnavailable'));
    model.select.disabled=blocked || (!listed.length && !selected);
    const compactModel=!selected && (!external||cli) ? (cli?'Antigravity':'Codex') : '';
    model.select.parentElement!.dataset.compact=compactModel;
    shortLabel.hidden=!!compactModel;
    name.textContent=selected && !listed.some(item=>item.id===model.select.value)
      ? selected : model.select.selectedOptions[0].text;
    if(external && !cli && !selected && profile)model.select.dataset.tooltip=panelText(locale,'codexAPIDefaultModel',{model:profile.model});
    const levels=variant?.levels ?? codexEffortLevels(available,settings.model);
    choices(effort,t('codexEffort'),levels.map(level=>[level,t(!level?variant?.emptyLabel??'codexDefaultEffort':
      level==='none'&&external&&!variant?.variants?'codexEffortAPINone':effortKeys[level])]),variant?.value??settings.effort,t('codexEffortUnavailable'));
    effort.select.disabled=blocked||levels.length<2;
    if(variant && levels.length<2)effort.select.dataset.tooltip=t(variant.hint);
    row.dataset.external=String(external);
    access.select.parentElement!.hidden=external;
    const mode=codexAccessMode(settings);
    choices(access,t('codexAccessMode'),modes.map(id=>[id,codexAccessLabel(locale,id)]),mode,'');
    access.select.dataset.tooltip+=' · '+t(mode==='project'?'codexAccessProjectDescription':mode==='research'?'codexAccessResearchDescription':'codexAccessFullDescription');
    access.select.disabled=blocked||external;
    access.select.parentElement!.dataset.compact=zh?({project:'仅项目',research:'研究',full:'完整'}[mode]):
      ({project:'Project',research:'Research',full:'Full'}[mode]);
    effort.select.parentElement!.dataset.compact=effort.select.value==='xhigh'?(zh?'超高':'X-high'):'';
    change=(target,value)=>{
      const next={...settings};
      if(target===model.select) {
        if(value && !listed.some(m=>m.id===value))return;
        return chooseModel(settings,value,available,profile);
      } else if(target===effort.select) {
        if(!levels.includes(value))return;
        if(!external)next.effort=value;
        else if(variant?.variants) {
          const selectedVariant=variant.variants.find(v=>v.effort===value);
          if(!selectedVariant)return;
          next.apiModel=selectedVariant.id;delete next.apiEffort;
        } else if(!cli) {
          if(value)next.apiEffort=value;else delete next.apiEffort;
        } else return;
      } else if(target===access.select && !external) {
        if(value==='full'||value==='research') next.accessMode=value;
        else if(value==='project')delete next.accessMode;
        else return;
      } else return;
      return {next,unavailable:false};
    };
    const storage=codexCacheMode(settings);
    const normal=storage==='normal', synced=snapshot?.mode===storage?snapshot:undefined;
    const modeLabel=normal?t('codexContextNormal'):storage==='persistent'?(zh?'长期保存':'Keep locally'):(zh?'按需缓存':'On-demand cache');
    const detail=synced?(zh?'上次同步 ':'Last sync ')+new Date(synced.syncedAt).toLocaleString(zh?'zh-CN':'en-US'):(zh?'此页尚未同步':'No sync in this tab yet');
    const count=synced?(zh?synced.count+' 个文件':synced.count+(synced.count===1?' file':' files')):'';
    const label=normal?(zh?'选区附近':'Nearby text'):problem==='error'?(zh?'同步失败':'Sync failed'):
      problem==='stale'?(zh?'待同步':'Out of date'):count || (zh?'同步项目':'Sync project');
    cacheLabel.textContent=label;
    cache.dataset.short=normal?(zh?'附近':'Nearby'):problem==='stale'?(zh?'待同步':'Stale'):count||(zh?'同步':'Sync');
    cache.dataset.warning=String(!!problem);
    cache.disabled=normal || blocked || !options.onSyncProjectCache;
    cache.dataset.tooltip=normal?modeLabel+' · '+(zh?'仅选区与附近的正文':'Selection and surrounding text only'):
      [modeLabel,count,detail,problem==='saved'?(zh?'仅确认了已保存的正文':'Only saved text verified'):'',
        zh?'点击同步项目缓存':'Click to sync project cache'].filter(Boolean).join(' · ');
    cache.dataset.sync=sync;
    cache.setAttribute('aria-busy',String(sync==='busy'));
    cacheLabel.setAttribute('aria-live','polite');
    if(sync){
      const result=sync==='busy'?(zh?'同步中…':'Syncing…'):(zh?'已同步':'Synced');
      cacheLabel.textContent=result;
      cache.dataset.short=sync==='done'?'✓':'';
      cache.dataset.tooltip=receipt || result;
    }
    cache.setAttribute('aria-label',cache.dataset.tooltip);
  }
  return {row,cache,update,isSaving:()=>saving};
}
