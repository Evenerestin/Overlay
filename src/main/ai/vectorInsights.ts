import type { FolderSuggestion, GifKey } from '../../shared/types'
import { centroid, dot } from './vectorMath'

// Starting values — calibrate against a real library.
export const DUPLICATE_THRESHOLD = 0.95
export const SUGGEST_MIN_MEMBERS = 3
export const SUGGEST_MIN_SCORE = 0.75
export const SUGGEST_LIMIT = 3
export const CLUSTER_THRESHOLD = 0.8
export const CLUSTER_MIN_SIZE = 3

export type Vec = { key: GifKey; vector: Float32Array }

/** Groups (size >= 2) of vectors linked by pairwise similarity >= threshold (union-find, so transitive). */
export function findDuplicates(vs: Vec[], threshold = DUPLICATE_THRESHOLD): GifKey[][] {
  const parent = vs.map((_, i) => i)
  const find = (i: number): number => {
    let root = i
    while (parent[root] !== root) root = parent[root]
    while (parent[i] !== root) {
      const next = parent[i]
      parent[i] = root
      i = next
    }
    return root
  }
  for (let i = 0; i < vs.length; i++) {
    for (let j = i + 1; j < vs.length; j++) {
      if (dot(vs[i].vector, vs[j].vector) >= threshold) parent[find(j)] = find(i)
    }
  }
  const groups = new Map<number, GifKey[]>()
  vs.forEach((v, i) => {
    const root = find(i)
    const group = groups.get(root)
    if (group) group.push(v.key)
    else groups.set(root, [v.key])
  })
  return [...groups.values()].filter((g) => g.length >= 2)
}

/** Ranks folders by similarity of `target` to each folder's centroid, best first. */
export function suggestFolders(
  target: Float32Array,
  folders: { folderId: string; members: Float32Array[] }[],
  opts: { minMembers?: number; minScore?: number; limit?: number } = {}
): FolderSuggestion[] {
  const minMembers = opts.minMembers ?? SUGGEST_MIN_MEMBERS
  const minScore = opts.minScore ?? SUGGEST_MIN_SCORE
  const limit = opts.limit ?? SUGGEST_LIMIT
  return folders
    .filter((f) => f.members.length >= minMembers)
    .map((f) => ({ folderId: f.folderId, score: dot(target, centroid(f.members)) }))
    .filter((s) => s.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

/**
 * Greedy clustering: take the first unassigned vector (callers pass oldest first) as a seed,
 * attach every unassigned vector with dot >= threshold to the seed, drop groups < minSize.
 */
export function clusterVectors(
  vs: Vec[],
  opts: { threshold?: number; minSize?: number } = {}
): GifKey[][] {
  const threshold = opts.threshold ?? CLUSTER_THRESHOLD
  const minSize = opts.minSize ?? CLUSTER_MIN_SIZE
  const assigned = new Set<number>()
  const groups: GifKey[][] = []
  for (let i = 0; i < vs.length; i++) {
    if (assigned.has(i)) continue
    assigned.add(i)
    const group = [vs[i].key]
    for (let j = i + 1; j < vs.length; j++) {
      if (assigned.has(j)) continue
      if (dot(vs[i].vector, vs[j].vector) >= threshold) {
        assigned.add(j)
        group.push(vs[j].key)
      }
    }
    if (group.length >= minSize) groups.push(group)
  }
  return groups
}
