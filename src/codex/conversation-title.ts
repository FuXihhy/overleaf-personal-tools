import { getLocale } from '../i18n';
import { createConversationEditor } from './conversation-actions';
import type { ConversationMetadataStore } from './conversation-metadata';

interface TitleState {
  store?: ConversationMetadataStore;
  id?: string;
  original?: string;
  alias?: string;
  edited?: boolean;
  unsaved?: boolean;
}

/** A new chat has no ID until admission. Never attach its draft name to a
 * passive history refresh, another tab's selection or a different provider. */
export function createConversationTitle(host: HTMLElement, getStore: () => ConversationMetadataStore | undefined,
  showError: (message: string) => void) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'opt-codex-title-button';
  button.setAttribute('aria-haspopup', 'dialog');
  const editor = createConversationEditor(host);
  let current: TitleState = { store: getStore() };
  let unsubscribe: (() => void) | undefined;

  function render() {
    const zh = getLocale() === 'zh';
    const name = current.alias || current.original || (current.id
      ? (zh ? '未命名对话' : 'Untitled conversation') : (zh ? '新建对话' : 'New conversation'));
    if (button.textContent !== name) button.textContent = name;
    button.disabled = !current.store;
    const action = zh ? '重命名对话' : 'Rename conversation';
    const label = button.disabled ? name : action + ' · ' + name;
    if (button.getAttribute('aria-label') !== label) {
      button.setAttribute('aria-label', label);
      button.dataset.tooltip = name + ' · ' + action;
    }
  }

  function applyAlias(id: string, value?: string) {
    if (current.id !== id) return;
    if (current.unsaved) showError('');
    current.edited = true; current.alias = value || undefined; current.unsaved = false;
    render();
  }

  function reset(next: TitleState) {
    unsubscribe?.(); unsubscribe = undefined; editor.closeEditor();
    if (current.unsaved) showError('');
    current = next;
  }
  function setConversation(id?: string, original?: string, started = false) {
    const store = getStore();
    if (id === current.id && current.store === store) {
      if (original?.trim() && original.trim() !== current.original) {
        current.original = original.trim(); render();
      }
      return;
    }
    // A title editor can still be open while the first turn is being prepared.
    // Promote that same draft in place so the dialog and its input survive.
    if (!(started && id && !current.id && current.store === store)) reset({ store });
    const next = current, alias = next.alias;
    next.id = id; next.original = original?.trim(); render();
    if (!id || !store) return;
    unsubscribe = store.subscribe((changed, field, value) => {
      if (next === current && field === 'title' && changed === id && store === getStore()) applyAlias(id, value);
    });
    if (alias) {
      void store.write(id, 'title', alias).catch(() => {
        if (next !== current || next.edited) return;
        next.unsaved = true;
        showError(getLocale() === 'zh' ? '对话名称未保存，请点击顶部名称重试。'
          : 'Could not save the conversation name. Click the title to retry.');
      });
    } else {
      void store.read([id]).then(records => {
        if (next !== current || next.edited || store !== getStore()) return;
        next.alias = records.get(id)?.title; render();
      }).catch(() => { /* The original title remains available. */ });
    }
  }

  function edit(trigger: HTMLElement, prompt = false) {
    const target = current, { store, id } = target;
    if (!store || store !== getStore()) return;
    editor.edit('title', target.alias || target.original || '', '', trigger, async (_, value) => {
      if (target !== current || store !== getStore()) throw new Error('Conversation changed.');
      if (!target.id) { target.alias = value || undefined; render(); return; }
      await store.write(target.id, 'title', value);
      if (current === target) applyAlias(target.id, value);
    }, prompt ? 'prompt' : id ? 'edit' : 'draft', target.unsaved);
  }
  button.onclick = () => edit(button);
  return {
    button, render, setConversation, applyAlias, close: editor.closeEditor,
    resetSource() { if (current.store !== getStore()) setConversation(); },
    startNew(promptTrigger?: HTMLElement) {
      reset({ store: getStore() }); render();
      if (promptTrigger) edit(promptTrigger, true);
    },
    destroy() { reset({}); },
  };
}
