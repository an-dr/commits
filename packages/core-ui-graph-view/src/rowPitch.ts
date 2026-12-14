/**
 * Computes the uniform vertical pitch between commit rows from their top offsets.
 *
 * Uses the mean of all normal consecutive gaps (discarding any outlier gap
 * inflated by an expanded inline details panel) so sub-pixel DPI rounding on
 * individual rows never accumulates into visible drift down the graph.
 */
export function computeRowPitch(tops: readonly number[]): number | null {
  const gaps: number[] = [];
  for (let i = 1; i < tops.length; i++) {
    const gap = tops[i] - tops[i - 1];
    if (Number.isFinite(gap) && gap > 0) {
      gaps.push(gap);
    }
  }
  if (gaps.length === 0) {
    return null;
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const maxNormal = median * 1.5;
  let sum = 0;
  let count = 0;
  for (const gap of gaps) {
    if (gap <= maxNormal) {
      sum += gap;
      count++;
    }
  }
  return count > 0 ? sum / count : median;
}
