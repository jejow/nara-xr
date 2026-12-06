// The Vite preview uses the same storage contract as Netlify Blobs.
export function createMemoryStore() {
  const entries = new Map();
  let version = 0;
  const lookup = (key, options) => {
    const entry = entries.get(key);
    if (!entry) return null;
    return { etag: entry.etag, data: options?.type === "json" ? JSON.parse(entry.data) : entry.data.slice(0) };
  };
  function set(key, data, options = {}) {
    const current = entries.get(key);
    if ((options.onlyIfNew && current) || (options.onlyIfMatch && options.onlyIfMatch !== current?.etag)) {
      return { modified: false };
    }
    const etag = String(++version);
    entries.set(key, { data, etag });
    return { modified: true, etag };
  }
  return {
    get: async (key, options) => lookup(key, options)?.data ?? null,
    getWithMetadata: async (key, options) => lookup(key, options),
    set: async (key, data, options) => set(key, data.slice(0), options),
    setJSON: async (key, data, options) => set(key, JSON.stringify(data), options),
    delete: async key => { entries.delete(key); },
    async *list({ prefix }) {
      yield { blobs: [...entries.keys()].filter(key => key.startsWith(prefix)).map(key => ({ key })) };
    }
  };
}
