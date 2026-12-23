// Lightweight catalog envelope decoder so archival metadata and years
// aren't sitting in plain readable JSON or chronological array order.

export const CATALOG_KEY = "sparta-ad-lines-press-1906";

export function decodeCatalog(envelope) {
  if (!envelope || typeof envelope.p !== "string") {
    throw new Error("Invalid catalog envelope");
  }
  const binary =
    typeof atob === "function"
      ? atob(envelope.p)
      : Buffer.from(envelope.p, "base64").toString("binary");
  const keyBytes = new TextEncoder().encode(CATALOG_KEY);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i) ^ keyBytes[i % keyBytes.length];
  }
  const jsonText = new TextDecoder("utf-8").decode(out);
  const records = JSON.parse(jsonText);
  if (!Array.isArray(records)) {
    throw new Error("Decoded catalog is not an array");
  }
  return records;
}
