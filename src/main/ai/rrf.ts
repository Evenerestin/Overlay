/** Damps the weight of top ranks; 60 is the value from the original RRF paper. */
export const RRF_K = 60

/**
 * Reciprocal rank fusion: each list adds 1 / (k + rank) to the score of every id
 * it holds (rank starts at 1). Only positions matter, so sources whose raw scores
 * aren't comparable can be combined. The map is in first-seen order.
 */
export function reciprocalRankFusion(lists: string[][], k = RRF_K): Map<string, number> {
  const scores = new Map<string, number>()
  for (const list of lists) {
    list.forEach((id, index) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1))
    })
  }
  return scores
}
