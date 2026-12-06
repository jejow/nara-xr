export const pairAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const pairCode = value => typeof value === "string"
  ? value.toUpperCase().replace(/[\s-]/g, "") : "";
export const validPairCode = code => code.length === 8 && [...code].every(letter => pairAlphabet.includes(letter));
export const maxDeckBytes = 35 * 1024 * 1024;
export const deckPartBytes = 2 * 1024 * 1024;
export const imageExtensions = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"];
export const deckExtensions = ["pptx", "ppt", "pdf", ...imageExtensions];
export const deckExtension = name => name.toLowerCase().split(".").at(-1);
export const deckAccept = deckExtensions.map(extension => "." + extension).join(",");
export const maxPreviewLength = 64 * 1024;
