import { PromptQueue, type QueuedPrompt } from './prompt-queue';

export class QueueConflict extends Error {}
// chrome.storage can reorder object properties and omit undefined fields.
const canonical = (value: unknown) => JSON.stringify(value, (_key, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const same = (a: unknown, b: unknown) => a===b || canonical(a)===canonical(b);

/**
 * A page drains only entries it has displayed. Rebase its edits on top of
 * other pages' entries without copying those into a second live sender.
 * The worker still serializes every compare-and-set, including admission.
 */
export function mergeQueueChanges(before: QueuedPrompt[], next: QueuedPrompt[], remote: QueuedPrompt[]) {
  const merged = remote.slice();
  for (const old of before) {
    const item = next.find(row => row.id === old.id);
    if (same(old, item)) continue;
    const index = merged.findIndex(row => row.id === old.id);
    if (index < 0 && !item) continue;
    // Never treat another page's identical 'sending' marker as our own.
    if (index < 0 || !same(merged[index], old)) throw new QueueConflict();
    if (item) merged[index] = item;
    else merged.splice(index, 1);
  }
  for (const item of next) {
    if (before.some(row => row.id === item.id)) continue;
    if (merged.some(row => row.id === item.id)) throw new QueueConflict();
    merged.push(item);
  }
  if (merged.filter(row => row.state === 'sending').length > 1) throw new QueueConflict();
  return merged;
}

type QueueRead = { revision: string; items: QueuedPrompt[]; cacheError?: string };
type Scope = {projectId: string; accountId: string};
export class QueueSession {
  private tail?: Promise<void>;
  private uncertain = new Set<string>();
  canEdit(id:string) { return !this.uncertain.has(id); }
  private local: QueuedPrompt[] = [];
  private baseline: QueuedPrompt[] = [];
  private stored: QueuedPrompt[] = [];
  private revision = '';
  constructor(private scope: Scope) {}

  private async read(): Promise<QueueRead> {
    const result = await chrome.runtime.sendMessage({type:'opt:codex-queue', ...this.scope, action:'read'});
    const validated = new PromptQueue();
    validated.restore(result?.items);
    if (!result?.ok || typeof result.revision !== 'string' || !Array.isArray(result.items) ||
        validated.length !== result.items.length) throw new Error('Queue unavailable');
    return result;
  }

  async restore(queue: PromptQueue) {
    const result = await this.read();
    queue.restore(result.items);
    this.uncertain = new Set(result.items.filter(row=>row.state==='sending').map(row=>row.id));
    this.local = queue.snapshot();
    this.baseline = this.stored = result.items;
    this.revision = result.revision;
    return result.cacheError;
  }

  async save(items: QueuedPrompt[]) {
    const previous = this.tail;
    const write = async () => {
      // A queued write was captured before the caller could undo a failed
      // edit/add. Reject that stale snapshot too. Later fresh writes can retry.
      if (previous) await previous;
      for(const item of items) {
        if(this.uncertain.has(item.id) && !same(item,this.local.find(row=>row.id===item.id)))
          throw new QueueConflict();
      }
      if (same(this.local, items)) return;
      let revision = this.revision, stored = this.stored;
      for (let attempt = 0; attempt < 3; attempt++) {
        // Restoring marks uncertain submissions as failed in the UI. Keep the
        // original stored marker until the user explicitly edits/removes it.
        const base = this.baseline;
        const next = items.map(row => same(row, this.local.find(old => old.id === row.id))
          ? base.find(old => old.id === row.id) ?? row : row);
        const merged = mergeQueueChanges(base, next, stored);
        const result = await chrome.runtime.sendMessage({type:'opt:codex-queue', ...this.scope,
          action:'write', expectedRevision:revision, items:merged});
        if (result?.ok && typeof result.revision === 'string') {
          this.local = items; this.baseline = next; this.stored = merged; this.revision = result.revision;
          return;
        }
        if (!result?.conflict) throw new Error(result?.message || 'Could not persist queued messages.');
        const latest = await this.read();
        if (latest.cacheError) throw new Error(latest.cacheError);
        revision = latest.revision; stored = latest.items;
      }
      throw new QueueConflict();
    };
    const task = this.tail = write();
    try { await task; }
    finally { if (this.tail === task) this.tail = undefined; }
  }
}
