import { codexStorageKey } from './storage';

export interface ConversationMetadata { title?: string; note?: string }
export type ConversationField = keyof ConversationMetadata;
export const TITLE_LIMIT = 300;
export const NOTE_LIMIT = 2000;

export interface ConversationMetadataStore {
  read(ids: readonly string[]): Promise<Map<string, ConversationMetadata>>;
  write(id: string, field: ConversationField, value: string): Promise<void>;
  subscribe(listener: (id: string, field: ConversationField, value: string | undefined) => void): () => void;
}

const overleafId = /^[a-f\d]{24}$/i;
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const fields = ['title', 'note'] as const;
const limit = { title: TITLE_LIMIT, note: NOTE_LIMIT };
function normalized(field: ConversationField, value: unknown) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text.length <= limit[field] ? text : undefined;
}

/** Presentation only. One key per field lets two tabs edit a title and a note
 * independently, without rewriting the message cache or native conversation. */
export function createConversationMetadataStore(projectId: string, accountId: string | undefined, providerId?: string): ConversationMetadataStore {
  const identified = !!accountId && overleafId.test(accountId) && overleafId.test(projectId)
    && (providerId === undefined || uuid.test(providerId));
  const prefix = codexStorageKey(projectId, accountId, providerId) + ':conversation:';
  const key = (id: string, field: ConversationField) => prefix + id + ':' + field;

  return {
    async read(ids) {
      const result = new Map<string, ConversationMetadata>();
      if (!identified) return result;
      const valid = [...new Set(ids)].filter(id => uuid.test(id));
      if (!valid.length) return result;
      const data = await chrome.storage.local.get(valid.flatMap(id => fields.map(field => key(id, field))));
      for (const id of valid) {
        const metadata: ConversationMetadata = {};
        for (const field of fields) {
          const value = normalized(field, data[key(id, field)]);
          if (value) metadata[field] = value;
        }
        if (metadata.title || metadata.note) result.set(id, metadata);
      }
      return result;
    },
    async write(id, field, value) {
      if (!identified || !uuid.test(id) || !fields.includes(field)) throw new Error('Invalid conversation scope.');
      const text = value.trim();
      if (text.length > limit[field]) throw new Error('Conversation field is too long.');
      if (text) await chrome.storage.local.set({ [key(id, field)]: text });
      else await chrome.storage.local.remove(key(id, field));
    },
    subscribe(listener) {
      if (!identified || !chrome.storage.onChanged) return () => {};
      const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
        if (area !== 'local') return;
        for (const [name, change] of Object.entries(changes)) {
          if (!name.startsWith(prefix)) continue;
          const [id, field, extra] = name.slice(prefix.length).split(':');
          if (extra !== undefined || !uuid.test(id) || (field !== 'title' && field !== 'note')) continue;
          listener(id, field, normalized(field, change.newValue));
        }
      };
      chrome.storage.onChanged.addListener(changed);
      return () => {
        try { chrome.storage.onChanged.removeListener(changed); } catch { /* Extension reloaded. */ }
      };
    },
  };
}
