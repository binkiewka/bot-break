let sequence = 0;

/** Deduplication key, never an authentication token. HTTP LAN pages may lack randomUUID. */
export function newCommandId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `tag_${Date.now().toString(36)}_${(sequence++).toString(36)}_${Math.random().toString(36).slice(2)}`;
}
