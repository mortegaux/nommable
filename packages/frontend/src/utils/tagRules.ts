/**
 * Client-side mirror of the backend tag rules — issue #170.
 * The server is authoritative (RecipeService normalizes every write);
 * these helpers keep the UI consistent with what will be persisted.
 */

/** Hard cap on tags per recipe (must match backend MAX_TAGS_PER_RECIPE). */
export const MAX_TAGS_PER_RECIPE = 12;

/** "<something> Cuisine" tags are machine noise (pre-#170 AI imports). */
export function isAutoCuisineTag(tag: string): boolean {
  return /\bcuisine$/i.test(tag.trim());
}

/** Collapse case/whitespace-duplicate tags, keeping the first-seen spelling. */
export function dedupeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = raw.replace(/\s+/g, ' ').trim();
    if (!tag || isAutoCuisineTag(tag)) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }
  return result;
}