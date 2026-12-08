// The 14 client families and their share of the pilot portfolio. The brief does not give the split, so this one is
// ILLUSTRATIVE (Anchorline to confirm); it sums to 100%. Families are identified by code only, never by name.
export const FAMILIES = [
  ['F01', 11], ['F02', 10], ['F03', 9], ['F04', 8.5], ['F05', 8], ['F06', 7.5], ['F07', 7],
  ['F08', 7], ['F09', 6.5], ['F10', 6], ['F11', 5.5], ['F12', 5], ['F13', 4.5], ['F14', 4.5],
].map(([code, sharePct]) => ({ code, sharePct, label: `Family ${code.slice(1)}` }));

/** 'F07', 'f7', '7' → the family, or null. Anything else (negative, 0, 15, text) → null. */
export function findFamily(raw) {
  const s = String(raw ?? '').trim().toUpperCase();
  const m = /^F?0*([1-9]\d?)$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 1 || n > FAMILIES.length) return null;
  return FAMILIES[n - 1];
}
