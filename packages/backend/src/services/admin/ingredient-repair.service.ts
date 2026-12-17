import { IsNull, Not, QueryDeepPartialEntity } from 'typeorm';
import { AppDataSource } from '../../db/data-source';
import { Ingredient } from '../../db/entities';
import { parseIngredientLine } from '../../utils/recipe-text-parser';

/**
 * Units the pre-fix scraper parser (issue #171) could emit. Rows whose unit
 * is not in this set cannot have been produced by the buggy parser, so they
 * are never repair candidates.
 */
const LEGACY_SCRAPER_UNITS = new Set([
  'cup',
  'cups',
  'tablespoon',
  'tablespoons',
  'tbsp',
  'teaspoon',
  'teaspoons',
  'tsp',
  'ounce',
  'ounces',
  'oz',
  'pound',
  'pounds',
  'lb',
  'lbs',
  'gram',
  'grams',
  'g',
  'kilogram',
  'kilograms',
  'kg',
  'milliliter',
  'milliliters',
  'ml',
  'liter',
  'liters',
  'l',
  'pinch',
  'dash',
  'clove',
  'cloves',
  'can',
  'cans',
  'package',
  'packages',
  'pkg',
]);

export interface CorruptIngredientRow {
  id: string;
  recipeId: string;
  name: string;
  unit?: string;
  quantity?: number;
  notes?: string;
  originalText?: string;
}

export interface RepairCandidate extends CorruptIngredientRow {
  /** What the fixed parser produces for `originalText`. */
  proposed: {
    quantity?: number;
    unit?: string;
    name: string;
    notes?: string;
  };
}

export interface IngredientRepairScanReport {
  scanned: number;
  corrupted: number;
  candidates: RepairCandidate[];
}

export interface IngredientRepairReport extends IngredientRepairScanReport {
  repaired: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeQuantity(quantity?: number | string | null): number | undefined {
  if (quantity === undefined || quantity === null) return undefined;
  const numeric = Number(quantity);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function hasChanges(row: CorruptIngredientRow, reparsed: NonNullable<ReturnType<typeof parseIngredientLine>>): boolean {
  return (
    normalizeQuantity(row.quantity) !== normalizeQuantity(reparsed.quantity) ||
    (row.unit ?? undefined) !== (reparsed.unit ?? undefined) ||
    row.name.trim() !== reparsed.name.trim() ||
    (row.notes ?? undefined) !== (reparsed.notes ?? undefined)
  );
}

/**
 * Detects ingredients corrupted by the pre-fix scraper parser (#171): the
 * old parser matched units mid-word without word boundaries and with an
 * unsorted alternation, storing e.g. unit "l" + name "arge russet potatoes"
 * for "5 large russet potatoes", or unit "clove" + name "s garlic" for
 * "2 cloves garlic, minced".
 *
 * A row is a candidate only when BOTH hold:
 *  1. its unit is one the legacy parser could emit, and
 *  2. the stored unit concatenated with the first word of the stored name
 *     forms a word-start token in `originalText` — the signature of a
 *     mid-word unit match (unit + name fragment = the original word).
 *
 * Deliberately conservative: false negatives are acceptable (re-scraping
 * covers them), false positives are not. Repairs are idempotent — a row
 * whose re-parse equals the stored values is never reported.
 */
export function findLegacyCorruptions(rows: CorruptIngredientRow[]): RepairCandidate[] {
  const candidates: RepairCandidate[] = [];
  for (const row of rows) {
    if (!row.originalText || !row.unit || !row.name) continue;

    const unit = row.unit.trim().toLowerCase();
    if (!LEGACY_SCRAPER_UNITS.has(unit)) continue;

    const firstWord = row.name.trim().split(/\s+/)[0];
    if (!firstWord) continue;

    const signature = new RegExp(
      `(^|[^a-z0-9])${escapeRegExp(unit)}${escapeRegExp(firstWord)}`,
      'i'
    );
    if (!signature.test(row.originalText)) continue;

    const reparsed = parseIngredientLine(row.originalText);
    if (!reparsed) continue;
    if (!hasChanges(row, reparsed)) continue;

    candidates.push({
      ...row,
      proposed: {
        quantity: reparsed.quantity,
        unit: reparsed.unit,
        name: reparsed.name,
        notes: reparsed.notes,
      },
    });
  }
  return candidates;
}

/**
 * One-time repair tooling for the #171 scraper corruption (issue #174).
 * `scan` is the dry-run report; `repair` applies it in a single transaction.
 */
export class IngredientRepairService {
  static async scan(): Promise<IngredientRepairScanReport> {
    const repo = AppDataSource.getRepository(Ingredient);
    const rows = await repo.find({
      where: { originalText: Not(IsNull()) },
      select: {
        id: true,
        recipeId: true,
        name: true,
        unit: true,
        quantity: true,
        notes: true,
        originalText: true,
      },
    });
    const candidates = findLegacyCorruptions(rows);
    return { scanned: rows.length, corrupted: candidates.length, candidates };
  }

  static async repair(): Promise<IngredientRepairReport> {
    const report = await this.scan();
    if (report.candidates.length === 0) {
      return { ...report, repaired: 0 };
    }

    await AppDataSource.transaction(async (manager) => {
      for (const candidate of report.candidates) {
        // undefined would make TypeORM skip the column, leaving the fake
        // unit in place — null explicitly clears nullable columns. The cast
        // works around QueryDeepPartialEntity's typing, which rejects null
        // on nullable columns even though update() honors it at runtime.
        const payload = {
          quantity: candidate.proposed.quantity ?? null,
          unit: candidate.proposed.unit ?? null,
          name: candidate.proposed.name,
          notes: candidate.proposed.notes ?? null,
        } as unknown as QueryDeepPartialEntity<Ingredient>;
        await manager.update(Ingredient, candidate.id, payload);
      }
    });

    return { ...report, repaired: report.candidates.length };
  }
}