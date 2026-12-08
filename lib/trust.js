// Source and event-type trust as a Beta(alpha, beta). A closed trade that beat SPY adds to alpha, one that lagged
// adds to beta, weighted by how far it beat or lagged (capped). Trust = alpha / (alpha + beta).
export const PRIORS = {
  'source:sec_8k': [6, 4],
  'source:globenewswire': [5.5, 4.5],
  'source:prnewswire': [5.5, 4.5],
  'source:benzinga': [5, 5],
};
export const DEFAULT_PRIOR = [5, 5];
export const prior = (key) => PRIORS[key] || DEFAULT_PRIOR;

export const trustOf = (alpha, beta) => alpha / (alpha + beta);

/** How much a trust value scales a score: 0.5 trust → ×1; clamped to [0.5, 1.5]. */
export const trustWeight = (t) => Math.min(1.5, Math.max(0.5, t / 0.5));

/**
 * Update after a closed trade. `excessPct` is the trade's return minus SPY's over the same time, in percent.
 * Returns the new { alpha, beta }. Throws on a non-number.
 */
export function updateTrust({ alpha, beta }, excessPct) {
  if (![alpha, beta, excessPct].every((x) => typeof x === 'number' && Number.isFinite(x))) throw new Error('trust update needs numbers');
  if (alpha <= 0 || beta <= 0) throw new Error('alpha and beta must be positive');
  const w = Math.min(2, 1 + Math.abs(excessPct) / 100 * 20);
  return excessPct > 0 ? { alpha: alpha + w, beta } : { alpha, beta: beta + w };
}
