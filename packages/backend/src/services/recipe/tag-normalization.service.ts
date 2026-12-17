import { AppDataSource } from '../../db/data-source';
import { Taxonomy, Recipe } from '../../db/entities';
import { CUISINES, type Cuisine } from '@nommable/shared';

/** Hard cap on tags per recipe — issue #170. */
export const MAX_TAGS_PER_RECIPE = 12;

/**
 * Tag patterns that are machine noise, not tags (issue #170): the
 * "<something> Cuisine" tags that AI imports invented from scraped page
 * content ("Olive Oil Cuisine", "Alternative Medicine Cuisine").
 */
const AUTO_CUISINE_TAG_RE = /\bcuisine$/i;

export function normalizeTag(tag: string): string {
  return tag.replace(/\s+/g, ' ').trim();
}

export function isAutoCuisineTag(tag: string): boolean {
  return AUTO_CUISINE_TAG_RE.test(tag.trim());
}

/**
 * Collapse case/whitespace-duplicate tags, keeping the first-seen spelling
 * (preserves taxonomy casing like "Gluten-Free" over "gluten free").
 * Empty strings, "<X> Cuisine" noise, and duplicates are dropped.
 */
export function dedupeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const tag = normalizeTag(raw);
    if (!tag || isAutoCuisineTag(tag)) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }
  return result;
}

/**
 * Normalize a cuisine value to the curated enum, or null when unset.
 * Unknown values are dropped for automated imports (callers decide whether
 * to coerce them to "Other" for manual entry).
 */
export function normalizeCuisine(value: unknown): Cuisine | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = CUISINES.find((c) => c.toLowerCase() === trimmed.toLowerCase());
  return match ?? null;
}

export interface NormalizedTagsResult {
  /** Capped, deduped, cuisine-junk-free tags in stable order. */
  tags: string[];
  /** True when the incoming list exceeded the cap and was truncated. */
  truncated: boolean;
}

/**
 * Single choke point for every tag write (manual, AI, scraper) — issue #170.
 *
 * 1. Dedupe (case/whitespace) and drop "<X> Cuisine" noise
 * 2. Enforce the MAX_TAGS_PER_RECIPE cap, preserving caller order
 * 3. Best-effort: a taxonomy lookup failure degrades to dedupe-only
 *    rather than failing the recipe write
 */
export async function normalizeTagsForUser(userId: string, tags: string[] | undefined): Promise<NormalizedTagsResult> {
  const cleaned = dedupeTags(tags ?? []);
  const truncated = cleaned.length > MAX_TAGS_PER_RECIPE;
  const capped = truncated ? cleaned.slice(0, MAX_TAGS_PER_RECIPE) : cleaned;

  // Unknown-but-valid tags are added to the user's taxonomy so the picker
  // stays in sync with what recipes actually use (free-tag escape hatch,
  // issue #170 design decision). Best-effort: never block the write.
  if (capped.length > 0) {
    try {
      await ensureTaxonomyEntries(userId, capped, 'tag');
    } catch {
      // Taxonomy sync is advisory; the recipe write must not fail because of it.
    }
  }

  return { tags: capped, truncated };
}

/** Idempotently insert missing taxonomy entries for the given values. */
export async function ensureTaxonomyEntries(
  userId: string,
  values: string[],
  type: 'category' | 'tag'
): Promise<void> {
  const repo = AppDataSource.getRepository(Taxonomy);
  const existing = await repo.find({ where: { userId, type }, select: ['name'] });
  const known = new Set(existing.map((t) => t.name.toLowerCase()));

  let maxOrder = existing.length - 1;
  for (const value of dedupeTags(values)) {
    if (known.has(value.toLowerCase())) continue;
    known.add(value.toLowerCase());
    maxOrder += 1;
    await repo
      .createQueryBuilder()
      .insert()
      .into(Taxonomy)
      .values({ userId, name: value, type, sortOrder: maxOrder })
      .orIgnore()
      .execute();
  }
}

export interface TagCleanupCandidate {
  recipeId: string;
  title: string;
  before: string[];
  after: string[];
}

export interface TagCleanupScanReport {
  scanned: number;
  recipesChanged: number;
  tagsRemoved: number;
  candidates: TagCleanupCandidate[];
}

export interface TagCleanupReport extends TagCleanupScanReport {
  repaired: number;
}

/**
 * One-time cleanup for pre-#170 tag data (issue #170): drops "<X> Cuisine"
 * junk, collapses case/whitespace duplicates, and enforces the cap.
 * `scan` is the dry-run report; `repair` applies it in one transaction,
 * mirroring IngredientRepairService (#174).
 */
export class TagCleanupService {
  static async scan(): Promise<TagCleanupScanReport> {
    const repo = AppDataSource.getRepository(Recipe);
    const recipes = await repo.find({ select: ['id', 'title', 'tags'] });
    const candidates: TagCleanupCandidate[] = [];

    for (const recipe of recipes) {
      const before = recipe.tags ?? [];
      if (before.length === 0) continue;
      const after = dedupeTags(before).slice(0, MAX_TAGS_PER_RECIPE);
      if (after.length !== before.length) {
        candidates.push({ recipeId: recipe.id, title: recipe.title, before, after });
      }
    }

    return {
      scanned: recipes.length,
      recipesChanged: candidates.length,
      tagsRemoved: candidates.reduce((sum, c) => sum + (c.before.length - c.after.length), 0),
      candidates,
    };
  }

  static async repair(): Promise<TagCleanupReport> {
    const report = await this.scan();
    if (report.candidates.length === 0) {
      return { ...report, repaired: 0 };
    }

    await AppDataSource.transaction(async (manager) => {
      for (const candidate of report.candidates) {
        await manager.update(Recipe, candidate.recipeId, { tags: candidate.after });
      }
    });

    return { ...report, repaired: report.candidates.length };
  }
}