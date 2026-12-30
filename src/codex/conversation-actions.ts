import { getLocale } from '../i18n';
import { NOTE_LIMIT, TITLE_LIMIT, type ConversationField } from './conversation-metadata';

type Save = (field: ConversationField, value: string) => Promise<void>;
// TypeScript 5.9's DOM declarations predate the implicit popover anchor.
function showAt(popover: HTMLElement, source: HTMLElement) {
  (popover.showPopover as (options: { source: HTMLElement }) => void)({ source });
}
const labels = {
  en: {
    actions: 'Actions for', title: 'Rename conversation', note: 'Edit note', empty: 'No notes',
    nameNew: 'Name this conversation', skip: 'Skip', draftHint: 'Saved in this browser after you send the first message. Press Esc to skip.',
    titleHint: 'Saved in this browser only. Clear to restore the original title.',
    noteHint: 'Saved in this browser only. Clear to remove the note.',
    cancel: 'Cancel', save: 'Save', saved: 'Saved', failed: 'Could not save. Check browser storage and try again.',
  },
  zh: {
    actions: '对话操作', title: '重命名对话', note: '编辑备注', empty: '无备注',
    nameNew: '为新对话命名', skip: '跳过', draftHint: '发送第一条消息后，名称会保存在此浏览器。按 Esc 跳过。',
    titleHint: '仅保存在此浏览器。留空可恢复原标题。', noteHint: '仅保存在此浏览器。留空可删除备注。',
    cancel: '取消', save: '保存', saved: '已保存', failed: '保存失败，请检查浏览器存储后重试。',
  },
};

function button(label: string, className: string) {
  const control = document.createElement('button');
  control.type = 'button'; control.className = className; control.textContent = label;
  return control;
}

/** Shared by history rows, the current title and the optional new-chat prompt. */
export function createConversationEditor(host: HTMLElement, onSaved?: () => void) {
  let editor: HTMLDialogElement | undefined;
  function closeEditor() {
    if (!editor) return;
    editor.close?.(); editor.remove(); editor = undefined;
  }
  function edit(field: ConversationField, title: string, note: string, trigger: HTMLElement, save: Save, mode: 'edit' | 'draft' | 'prompt' = 'edit', retry = false) {
    closeEditor();
    const t = labels[getLocale()], rename = field === 'title';
    const dialog = document.createElement('dialog'); editor = dialog;
    dialog.className = 'opt-codex-history-editor';
    const form = document.createElement('form'), label = document.createElement('label');
    const input = rename ? document.createElement('input') : document.createElement('textarea');
    label.id = 'opt-codex-edit-label'; label.textContent = mode === 'prompt' ? t.nameNew : t[field];
    dialog.setAttribute('aria-labelledby', label.id);
    input.autofocus = true; input.id = 'opt-codex-edit-' + field; label.htmlFor = input.id;
    input.maxLength = rename ? TITLE_LIMIT : NOTE_LIMIT;
    input.value = rename ? title : note; input.autocomplete = 'off';
    const hint = document.createElement('p'); hint.id = 'opt-codex-edit-hint';
    hint.textContent = mode !== 'edit' ? t.draftHint : rename ? t.titleHint : t.noteHint;
    input.setAttribute('aria-describedby', hint.id);
    const error = document.createElement('p'); error.setAttribute('role', 'alert');
    const buttons = document.createElement('div');
    const cancel = button(mode === 'prompt' ? t.skip : t.cancel, 'opt-codex-edit-cancel'), submit = button(t.save, 'opt-codex-edit-save');
    submit.type = 'submit'; buttons.append(cancel, submit); form.append(label);
    if (!rename) {
      const subject = document.createElement('div'); subject.className = 'opt-codex-edit-subject';
      subject.textContent = title; form.append(subject);
    }
    form.append(hint, input, error, buttons); dialog.append(form); host.append(dialog);
    const finish = () => { closeEditor(); trigger.focus({ preventScroll: true }); };
    cancel.onclick = finish;
    dialog.oncancel = event => { event.preventDefault(); if (!submit.disabled) finish(); };
    dialog.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); if (!submit.disabled) finish(); }
      if (!rename && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault(); form.requestSubmit();
      }
    });
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || editor !== dialog) return;
      const value = input.value.trim();
      if (!retry && value === (rename ? title : note)) { finish(); return; }
      submit.disabled = cancel.disabled = input.readOnly = true; error.textContent = '';
      try {
        await save(field, value);
        if (editor !== dialog) return;
        finish(); onSaved?.();
      } catch {
        if (editor !== dialog) return;
        submit.disabled = cancel.disabled = input.readOnly = false;
        error.textContent = t.failed; input.focus();
      }
    };
    if (dialog.showModal) dialog.showModal(); else dialog.open = true;
    input.focus(); if (rename) input.select();
  }
  return { edit, closeEditor, editing: () => !!editor };
}

/** Local history actions never select a thread or touch the question composer. */
export function createConversationActions(host: HTMLElement, hideTooltip?: () => void) {
  let sequence = 0;
  let activeMenu: HTMLElement | undefined, activeHint: HTMLElement | undefined;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  const feedback = document.createElement('span');
  feedback.className = 'opt-codex-history-feedback'; feedback.setAttribute('role', 'status'); host.append(feedback);
  let feedbackTimer: ReturnType<typeof setTimeout> | undefined;

  function closeHint() {
    clearTimeout(hoverTimer);
    if (activeHint) {
      const hint = activeHint; activeHint = undefined;
      if (typeof hint.hidePopover === 'function') hint.hidePopover(); else hint.hidden = true;
      hint.textContent = '';
    }
  }
  function closePopovers() {
    closeHint();
    if (activeMenu) {
      if (activeMenu.hidePopover) activeMenu.hidePopover();
      else {
        activeMenu.hidden = true;
        activeMenu.previousElementSibling?.setAttribute('aria-expanded', 'false');
      }
      activeMenu = undefined;
    }
  }
  const { edit, closeEditor, editing } = createConversationEditor(host, () => {
    feedback.textContent = labels[getLocale()].saved;
    feedbackTimer = setTimeout(() => { feedback.textContent = ''; }, 1400);
  });
  function dismiss() {
    closePopovers(); closeEditor();
    clearTimeout(feedbackTimer); feedback.textContent = '';
  }
  host.addEventListener('scroll', closePopovers);

  function attach(row: HTMLElement, choose: HTMLButtonElement, save: Save, readOnly = false) {
    const t = labels[getLocale()], id = 'opt-codex-history-' + ++sequence;
    let title = '', note = '';
    const hint = document.createElement('div');
    hint.id = id + '-note'; hint.className = 'opt-codex-history-note';
    hint.setAttribute('popover', 'hint'); hint.setAttribute('role', 'tooltip');
    // Anchor to the whole row, including the two action buttons, so moving
    // between conversations never crosses the previous row's note.
    row.style.setProperty('anchor-name', '--' + id);
    hint.style.setProperty('position-anchor', '--' + id);
    choose.setAttribute('aria-describedby', hint.id);
    // Keep the full note out of the page until the user previews it.
    function preview() {
      if (editing() || activeMenu || choose.disabled || !choose.isConnected) return false;
      if (activeHint !== hint) closeHint();
      activeHint = hint; hint.textContent = note || t.empty; return true;
    }
    hint.addEventListener('beforetoggle', event => {
      if ((event as ToggleEvent).newState === 'open') { if (!preview()) event.preventDefault(); }
      else { hint.textContent = ''; if (activeHint === hint) activeHint = undefined; }
    });
    if ('interestForElement' in HTMLButtonElement.prototype) {
      choose.setAttribute('interestfor', hint.id);
    } else {
      if (!hint.showPopover) hint.hidden = true;
      const show = () => {
        if (!preview()) return;
        if (typeof hint.showPopover === 'function') showAt(hint, choose); else hint.hidden = false;
      };
      const leave = () => { clearTimeout(hoverTimer); hoverTimer = setTimeout(closeHint, 150); };
      choose.addEventListener('pointerenter', () => { closeHint(); hoverTimer = setTimeout(show, 300); });
      choose.addEventListener('pointerleave', leave); choose.onfocus = show; choose.onblur = leave;
      hint.addEventListener('pointerenter', () => clearTimeout(hoverTimer)); hint.addEventListener('pointerleave', leave);
    }
    if (readOnly) {
      row.append(hint);
      return (_name: string, value?: string) => { note = value || ''; };
    }
    const anchor = document.createElement('span'); anchor.className = 'opt-codex-menu-anchor';
    const trigger = button('⋯', 'opt-codex-icon-button opt-codex-history-actions');
    trigger.disabled = choose.disabled; trigger.id = id + '-trigger';
    trigger.setAttribute('aria-haspopup', 'menu'); trigger.setAttribute('aria-expanded', 'false');
    const menu = document.createElement('div'); menu.id = id + '-menu'; menu.className = 'opt-codex-history-menu';
    menu.setAttribute('popover', 'auto');
    trigger.setAttribute('commandfor', menu.id); trigger.setAttribute('command', 'toggle-popover');
    const group = document.createElement('div'); group.setAttribute('focusgroup', 'menu nomemory');
    group.setAttribute('aria-labelledby', trigger.id); menu.append(group);
    const entries = (['title', 'note'] as const).map(field => {
      const entry = button(t[field], 'opt-codex-history-' + field + '-action');
      entry.onclick = () => { dismiss(); hideTooltip?.(); edit(field, title, note, trigger, save); };
      group.append(entry); return entry;
    });
    row.append(hint, anchor, trigger, menu);
    function expanded(open: boolean) {
      trigger.setAttribute('aria-expanded', String(open));
      if (open) { closeHint(); hideTooltip?.(); activeMenu = menu; }
      else if (activeMenu === menu) activeMenu = undefined;
    }
    menu.addEventListener('beforetoggle', event => expanded((event as ToggleEvent).newState === 'open'));
    menu.addEventListener('toggle', () => { if (activeMenu === menu) entries[0].focus({ preventScroll: true }); });
    function open(source: HTMLElement) {
      if (trigger.disabled || editing()) return;
      closePopovers();
      if (typeof menu.showPopover === 'function') showAt(menu, source);
      else { menu.hidden = false; expanded(true); entries[0].focus(); }
    }
    if (!menu.showPopover) menu.hidden = true;
    if (!('commandForElement' in HTMLButtonElement.prototype)) trigger.onclick = () => {
      if (activeMenu === menu) { closePopovers(); expanded(false); } else open(trigger);
    };
    row.oncontextmenu = event => {
      if (menu.contains(event.target as Node) || trigger.disabled) return;
      event.preventDefault(); event.stopPropagation();
      anchor.style.left = event.clientX + 'px'; anchor.style.top = event.clientY + 'px';
      open(event.clientX || event.clientY ? anchor : trigger);
    };
    row.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey || event.key === 'ArrowDown' && event.target === trigger) {
        event.preventDefault(); event.stopPropagation(); open(trigger);
      } else if (event.key === 'Escape') {
        if (activeMenu === menu) {
          event.preventDefault(); event.stopPropagation(); closePopovers(); expanded(false); trigger.focus();
        } else closeHint();
      }
    };
    if (!('focusGroup' in HTMLElement.prototype)) {
      group.setAttribute('role', 'menu');
      for (const entry of entries) { entry.setAttribute('role', 'menuitem'); entry.tabIndex = -1; }
      group.onkeydown = event => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const first = event.key === 'Home' || event.key !== 'End' && event.target !== entries[0];
        entries[first ? 0 : 1].focus();
      };
    }
    return (name: string, value?: string) => {
      title = name; note = value || '';
      trigger.setAttribute('aria-label', t.actions + ' · ' + title);
      if (activeHint === hint) hint.textContent = note || t.empty;
    };
  }
  return { attach, dismiss, closePopovers };
}
