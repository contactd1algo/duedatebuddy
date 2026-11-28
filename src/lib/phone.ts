/**
 * Normalizes what people type ("(555) 123-4567", "1 555 123 4567",
 * "+44 7700 900123") to E.164. US numbers may omit the country code.
 * Returns null when it can't be a valid number.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  let e164: string;
  if (trimmed.startsWith("+")) e164 = `+${digits}`;
  else if (digits.length === 10) e164 = `+1${digits}`;
  else if (digits.length === 11 && digits.startsWith("1")) e164 = `+${digits}`;
  else return null;
  return /^\+[1-9]\d{7,14}$/.test(e164) ? e164 : null;
}

/** "+15551234567" -> "(•••) •••-4567" style hint for screens. */
export const maskPhone = (p: string) => `•••${p.slice(-4)}`;
