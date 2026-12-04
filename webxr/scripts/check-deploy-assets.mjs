import { readFile, stat } from "node:fs/promises";
import { castOpening, castReference } from "../src/voice-cast.js";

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
  for (const id of avatars) {
    const profile = { id };
    for (const language of ["id", "en"]) {
      required.push(castReference(profile, language).replace("/media/", ""));
      required.push(castOpening(profile, language).replace("/media/", ""));
    }
  }
  const missing = await Promise.all(required.map(async name => {
    const file = await stat(new URL(name, media)).catch(() => null);
    return file?.isFile() && file.size ? null : name;
  }));
  const absent = missing.filter(Boolean);
  if (absent.length) throw new Error("Aset belum tersedia: " + absent.join(", "));
  console.log(`Aset Netlify siap untuk ${rooms.length} ruang dan ${avatars.length} avatar.`);
} catch (error) {
  console.error("Build Netlify memerlukan public/media. Ekspor aset NARA sesuai README.md.");
  console.error(error.message);
  process.exitCode = 1;
}
