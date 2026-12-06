import { readFile, stat } from "node:fs/promises";
import cast from "../netlify/elevenlabs-cast.json" with { type: "json" };

const media = new URL("../public/media/", import.meta.url);
const rooms = ["university", "if110", "oxford"];
const required = [
  "AvatarCatalog.json", "SeatedMotion.bytes", "OverteMotion.bytes",
  ...rooms.flatMap(room => [`rooms/${room}.glb`, `rooms/${room}.json`]),
  "fonts/Inter-Regular.ttf", "fonts/Inter-Bold.ttf",
  "slides/slide_1.jpg", "slides/slide_2.jpg", "slides/slide_3.jpg"
];

try {
  const catalog = JSON.parse((await readFile(new URL("AvatarCatalog.json", media), "utf8")).replace(/^\uFEFF/, ""));
  const avatars = catalog.entries.map(({ id }) => id);
  if (new Set(avatars).size < 24 || avatars.some(id => !/^[a-zA-Z0-9_-]+$/.test(id))) {
    throw new Error("Katalog harus menyediakan minimal 24 avatar dengan ID yang valid.");
  }
  required.push(...avatars.map(id => "avatars/" + id + ".glb"));
  const voices = avatars.flatMap(id => [cast[id]?.id?.voiceId, cast[id]?.en?.voiceId]);
  if (voices.some(id => !/^[A-Za-z0-9]{20}$/.test(id)) || new Set(voices).size !== voices.length) {
    throw new Error("Setiap avatar memerlukan dua ID suara ElevenLabs yang unik dari katalog Vibi.");
  }
  const missing = await Promise.all(required.map(async name => {
    const file = await stat(new URL(name, media)).catch(() => null);
    return file?.isFile() && file.size ? null : name;
  }));
  const absent = missing.filter(Boolean);
  if (absent.length) throw new Error("Aset belum tersedia: " + absent.join(", "));
  console.log(`Aset Netlify siap untuk ${rooms.length} ruang, ${avatars.length} avatar, dan ${voices.length} pemetaan suara.`);
} catch (error) {
  console.error("Build Netlify memerlukan public/media. Ekspor aset NARA sesuai README.md.");
  console.error(error.message);
  process.exitCode = 1;
}
