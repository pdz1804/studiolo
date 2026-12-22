/** The longest page address accepted into the capture field. */
export const MAX_CAPTURE_URL = 2000;

/** A plain web address from a capture link, or null when it is not one. */
export function captureLinkUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  const chars = [...raw];
  const invalid = chars.some(
    (char) => char.trim() === "" || char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f,
  );
  if (!raw || chars.length > MAX_CAPTURE_URL || invalid) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname || parsed.username || parsed.password) return null;
  return raw;
}

export type CaptureSearch = { url?: string };

export function validateCaptureSearch(raw: Record<string, unknown>): CaptureSearch {
  return { url: captureLinkUrl(raw.url) ?? undefined };
}
