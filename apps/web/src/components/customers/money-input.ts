import { parseTakaToPoisha } from '@dokanflow/shared';

/** A credit limit field: blank means no limit; otherwise taka, e.g. 5000 or 5000.50. */
export function parseCreditLimitInput(
  input: string,
): { ok: true; value: number | null } | { ok: false } {
  if (input.trim() === '') return { ok: true, value: null };
  const value = parseTakaToPoisha(input);
  return value === null ? { ok: false } : { ok: true, value };
}

/** Poisha as a plain taka string for an input field, e.g. 123450 → "1234.50". */
export function poishaToInput(poisha: number | null): string {
  if (poisha === null) return '';
  const taka = Math.trunc(poisha / 100);
  const rest = Math.abs(poisha % 100);
  return rest === 0 ? String(taka) : `${String(taka)}.${String(rest).padStart(2, '0')}`;
}
