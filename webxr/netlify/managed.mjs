import { getStore } from "@netlify/blobs";

const reads = new Map();

function readManagedValue(blob, variable) {
  const configured = variable && process.env[variable]?.trim();
  if (configured) return Promise.resolve(configured);
  const cached = reads.get(blob);
  if (cached && Date.now() < cached.expiresAt) return cached.value;
  const entry = { expiresAt: Date.now() + 60000 };
  entry.value = Promise.resolve()
    .then(() => getStore({ name: "nara-runtime", consistency: "strong" }).get(blob, { type: "text" }))
    .then(value => value?.trim() || "")
    .catch(() => {
      if (reads.get(blob) === entry) reads.delete(blob);
      return "";
    });
  reads.set(blob, entry);
  return entry.value;
}

export const readManagedKey = () => readManagedValue("aisubs-key", "NARA_AISUBS_API_KEY");
export const readManagedElevenLabsKey = () => readManagedValue("elevenlabs-key", "ELEVENLABS_API_KEY");
export const readManagedVoxSettings = () => readManagedValue("voxcpm-config");
