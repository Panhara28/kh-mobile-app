/**
 * What importing the restaurant menu (dishes.ts) would do to this device's kh-pos, worked out from what is there now,
 * before anything is written:
 * - every dish goes under its sub-category, found by name under its parent; nothing is created, and a sub-category that
 *   can't be found stops the import;
 * - a dish whose code (kept as the barcode) or Khmer name is already used is skipped and listed, never overwritten;
 * - a product named with the wrong word មីជី, that is a dish of the list once corrected to មីឆា, is renamed instead;
 * - products with the codes RN18 and RN19 (dropped from the list) are hidden, not deleted.
 * Pure, so it is tested in Node. Running it again after an import adds nothing.
 */
import type { MenuDish } from './dishes';

export interface PlanCategory {
  id: string;
  title: string;
  parentId: string | null;
}

/** A product of this device: its name, whether it is for sale, and the barcodes of its variants. */
export interface PlanProduct {
  id: string;
  title: string;
  deleted: boolean;
  forSale: boolean;
  barcodes: string[];
}

/**
 * Why a sub-category was not found: no parent of that name; no category of that name at all; one of that name exists but
 * under no parent or another one (its parent is not set); or two of that name under the parent.
 */
export type MissingWhy = 'noParent' | 'noCategory' | 'parentNotSet' | 'twice';

export type SkipReason = 'code' | 'deletedCode' | 'name' | 'renamed';

export interface ImportPlan {
  /** Every parent › sub-category of the list and the category found for it (null = missing, with why). */
  categories: { parent: string; sub: string; id: string | null; why?: MissingWhy }[];
  missing: { parent: string; sub: string }[];
  add: { dish: MenuDish; categoryId: string; active: boolean }[];
  skip: { dish: MenuDish; reason: SkipReason; productTitle: string }[];
  rename: { productId: string; from: string; to: string }[];
  hide: { productId: string; title: string; code: string }[];
  /** Products named with មីជី that are not a dish of the list: left alone, but shown. */
  otherWrongWord: string[];
}

export const WRONG_WORD = 'មីជី';
export const RIGHT_WORD = 'មីឆា';
export const DROPPED_CODES = ['RN18', 'RN19'];

/** Same text whatever the keyboard typed: Unicode NFC, single spaces, trimmed. */
export const norm = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim();

/** The category of each parent › sub-category of the list, found by name. */
function matchCategories(dishes: MenuDish[], categories: PlanCategory[]) {
  const pairs: { parent: string; sub: string }[] = [];
  for (const d of dishes) if (!pairs.some((p) => p.parent === d.parent && p.sub === d.sub)) pairs.push({ parent: d.parent, sub: d.sub });
  const ids = new Set(categories.map((c) => c.id));
  const parents = categories.filter((c) => !c.parentId || !ids.has(c.parentId));
  return pairs.map((p) => {
    const parent = parents.filter((c) => norm(c.title) === norm(p.parent));
    const subs = categories.filter((c) => parent.some((pc) => pc.id === c.parentId) && norm(c.title) === norm(p.sub));
    // two categories with the same name under the same parent: can't tell which one is meant, so it counts as missing
    if (subs.length === 1) return { ...p, id: subs[0]!.id };
    const why: MissingWhy =
      subs.length > 1 ? 'twice' : categories.some((c) => norm(c.title) === norm(p.sub)) ? 'parentNotSet' : parent.length === 0 ? 'noParent' : 'noCategory';
    return { ...p, id: null, why };
  });
}

export function planImport(dishes: MenuDish[], categories: PlanCategory[], products: PlanProduct[]): ImportPlan {
  const matched = matchCategories(dishes, categories);
  const live = products.filter((p) => !p.deleted);
  const byCode = new Map<string, PlanProduct>();
  for (const p of products) for (const b of p.barcodes) if (!byCode.has(norm(b)) || !p.deleted) byCode.set(norm(b), p);
  const byName = new Map(live.map((p) => [norm(p.title), p]));
  const dishNames = new Set(dishes.map((d) => norm(d.km)));

  // the wrong word, corrected: renamed when the corrected name is a dish and no other product has that name yet
  const rename: ImportPlan['rename'] = [];
  const otherWrongWord: string[] = [];
  for (const p of live) {
    if (!p.title.includes(WRONG_WORD)) continue;
    const to = norm(p.title.split(WRONG_WORD).join(RIGHT_WORD));
    if (dishNames.has(to) && !byName.has(to)) rename.push({ productId: p.id, from: p.title, to });
    else otherWrongWord.push(p.title);
  }
  const renamedTo = new Map(rename.map((r) => [r.to, r]));

  const add: ImportPlan['add'] = [];
  const skip: ImportPlan['skip'] = [];
  for (const dish of dishes) {
    const withCode = byCode.get(norm(dish.code));
    const sameName = byName.get(norm(dish.km));
    const renamed = renamedTo.get(norm(dish.km));
    if (withCode) skip.push({ dish, reason: withCode.deleted ? 'deletedCode' : 'code', productTitle: withCode.title });
    else if (sameName) skip.push({ dish, reason: 'name', productTitle: sameName.title });
    else if (renamed) skip.push({ dish, reason: 'renamed', productTitle: renamed.from });
    else {
      const categoryId = matched.find((m) => m.parent === dish.parent && m.sub === dish.sub)?.id;
      if (categoryId) add.push({ dish, categoryId, active: dish.status === 'OK' });
    }
  }

  const hide: ImportPlan['hide'] = [];
  for (const code of DROPPED_CODES) {
    const p = byCode.get(code);
    if (p && !p.deleted && p.forSale && !hide.some((h) => h.productId === p.id)) hide.push({ productId: p.id, title: p.title, code });
  }

  return {
    categories: matched,
    missing: matched.filter((m) => !m.id).map(({ parent, sub }) => ({ parent, sub })),
    add,
    skip,
    rename,
    hide,
    otherWrongWord,
  };
}

/** How many of a list there are per sub-category, in the list's order. */
export function perSubCategory(items: { dish: MenuDish }[]): { parent: string; sub: string; count: number }[] {
  const out: { parent: string; sub: string; count: number }[] = [];
  for (const { dish } of items) {
    const row = out.find((r) => r.parent === dish.parent && r.sub === dish.sub);
    if (row) row.count++;
    else out.push({ parent: dish.parent, sub: dish.sub, count: 1 });
  }
  return out;
}

/**
 * Whether the import can make the missing categories itself: only when they are simply not there. A category of the
 * right name with no parent set, or two of a name, is for the owner to sort out in Categories (making another one
 * would leave two of the same name).
 */
export const categoriesCreatable = (plan: Pick<ImportPlan, 'categories'>): boolean => plan.categories.every((c) => c.id || c.why === 'noParent' || c.why === 'noCategory');
