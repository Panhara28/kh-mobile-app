/**
 * Imports the restaurant menu (dishes.ts) into this device's kh-pos, as planned by plan.ts: every new dish through
 * kh-pos's own product API (POST /api/product-v2, the request the product form sends), the renames and hides as plain
 * updates, all inside ONE transaction: if anything fails nothing is saved. No React Native here, so it is tested in
 * Node on a real kh-pos database; on the phone it runs as the phone route POST /api/local/menu-import (phone.ts).
 */
import type { SqlDriver } from '../driver';
import { RESTAURANT_MENU, type MenuDish } from './dishes';
import { categoriesCreatable, planImport, type ImportPlan, type PlanCategory, type PlanProduct } from './plan';

export interface MenuImportDeps {
  sql: SqlDriver;
  /** One kh-pos call (local/server.ts `dispatch`: not queued, it runs inside the import's turn). */
  dispatch(path: string, init: { method: string; headers: Record<string, string>; body: string }): Promise<{ status: number; text(): Promise<string> }>;
  /** kh-pos's transaction (core/db): calls made inside it join it. */
  tx<T>(fn: () => Promise<T>): Promise<T>;
  newId(): string;
  now(): string;
}

export interface MenuImportResult {
  plan: ImportPlan;
  /** The branch menu shows only products for sale (Settings > General > Product menu): needed for hidden dishes to stay hidden. */
  onlyForSale: boolean;
  /** The branch menu shows only products in stock: dishes have no stock, so with this on none of them shows. */
  onlyInStock: boolean;
  applied: boolean;
}

/** Thrown when a sub-category of the list can't be found: nothing has been written. */
export class MissingCategoriesError extends Error {}

/** What is on this device now, for the plan. */
function snapshot(sql: SqlDriver): { categories: PlanCategory[]; products: PlanProduct[] } {
  const categories = sql
    .all('SELECT id, title, parent_id FROM product_category WHERE delete_date IS NULL ORDER BY sort_order, title', [])
    .map((r) => ({ id: String(r.id), title: String(r.title ?? ''), parentId: r.parent_id ? String(r.parent_id) : null }));
  // every product and variant, deleted ones too: a barcode stays taken after its product is deleted
  const rows = sql.all('SELECT p.id, p.title, p.deleted_at, p.is_for_sale, v.barcode FROM product p LEFT JOIN product_variant v ON v.product_id = p.id', []);
  const byId = new Map<string, PlanProduct>();
  for (const r of rows) {
    const id = String(r.id);
    let p = byId.get(id);
    if (!p) byId.set(id, (p = { id, title: String(r.title ?? ''), deleted: !!r.deleted_at, forSale: Number(r.is_for_sale) === 1, barcodes: [] }));
    if (r.barcode) p.barcodes.push(String(r.barcode));
  }
  return { categories, products: [...byId.values()] };
}

/** The branch's Product menu settings (Settings > General). */
function menuSetting(sql: SqlDriver, warehouseId: string | null): { onlyForSale: boolean; onlyInStock: boolean } {
  const row = warehouseId
    ? sql.all("SELECT value FROM setting WHERE option = 'PRODUCT_MENU' AND warehouse = ? LIMIT 1", [warehouseId])[0]
    : sql.all("SELECT value FROM setting WHERE option = 'PRODUCT_MENU' LIMIT 1", [])[0];
  try {
    const v = (row?.value ? JSON.parse(String(row.value)) : {}) as { onlyForSale?: boolean; onlyInStock?: boolean };
    return { onlyForSale: !!v.onlyForSale, onlyInStock: !!v.onlyInStock };
  } catch {
    return { onlyForSale: false, onlyInStock: false };
  }
}

/** The request the product form sends for a product with one variant: name in Khmer, English as the description. */
function productBody(dish: MenuDish, categoryId: string, active: boolean, newId: () => string) {
  const value = { id: newId(), value: 'default' };
  return {
    productBasic: { title: dish.km, description: dish.en, isForSale: active, trackStock: false },
    productCategories: [{ categoryId }],
    productImages: [],
    productOption: [{ id: newId(), name: 'option', values: [value] }],
    productVariants: [
      {
        id: newId(),
        name: 'default',
        barcode: dish.code,
        // riel, whole; a price not known yet stays empty (never 0)
        price: dish.price === null ? null : Math.round(dish.price),
        available: true,
        isDefault: true,
        optionValues: [value],
        purchasedCost: 0,
        visible: true,
      },
    ],
    productConversions: [],
  };
}

/**
 * The plan (`dryRun`), or the import. `authorization` is the signed-in owner's `Bearer …` header, so kh-pos checks
 * their permission and records them as the creator.
 */
export async function runMenuImport(deps: MenuImportDeps, opts: { dryRun: boolean; authorization: string; warehouseId: string | null; dishes?: MenuDish[] }): Promise<MenuImportResult> {
  const dishes = opts.dishes ?? RESTAURANT_MENU;
  const look = () => {
    const { categories, products } = snapshot(deps.sql);
    return planImport(dishes, categories, products);
  };
  const menu = menuSetting(deps.sql, opts.warehouseId);
  if (opts.dryRun) {
    const { categories, products } = snapshot(deps.sql);
    const plan = planImport(dishes, categories, products);
    if (plan.missing.length === 0 || !categoriesCreatable(plan)) return { plan, ...menu, applied: false };
    // the one-button import makes the missing categories first: show the dishes as they will be added then
    const made: PlanCategory[] = [];
    for (const m of plan.missing) {
      const found = plan.categories.find((c) => c.parent === m.parent && c.sub === m.sub);
      let parentId = categories.find((c) => !c.parentId && c.title === m.parent)?.id ?? made.find((c) => !c.parentId && c.title === m.parent)?.id;
      if (!parentId) made.push({ id: (parentId = `new:${m.parent}`), title: m.parent, parentId: null } as PlanCategory);
      if (found && !found.id) made.push({ id: `new:${m.parent}/${m.sub}`, title: m.sub, parentId } as PlanCategory);
    }
    const then = planImport(dishes, [...categories, ...made], products);
    return { plan: { ...plan, add: then.add, skip: then.skip }, ...menu, applied: false };
  }

  const plan = await deps.tx(async () => {
    // planned again inside the transaction, from what is there at this moment
    const p = look();
    if (p.missing.length > 0) throw new MissingCategoriesError(p.missing.map((m) => `${m.parent} › ${m.sub}`).join(', '));
    for (const a of p.add) {
      const res = await deps.dispatch('/api/product-v2', {
        method: 'POST',
        headers: { authorization: opts.authorization, 'content-type': 'application/json' },
        body: JSON.stringify(productBody(a.dish, a.categoryId, a.active, deps.newId)),
      });
      if (res.status < 200 || res.status >= 300) throw new Error(`${a.dish.code} ${a.dish.km}: ${(await res.text()).slice(0, 300)}`);
    }
    const now = deps.now();
    for (const r of p.rename) deps.sql.run('UPDATE product SET title = ?, updated_at = ? WHERE id = ?', [r.to, now, r.productId]);
    for (const h of p.hide) {
      deps.sql.run('UPDATE product SET is_for_sale = 0, updated_at = ? WHERE id = ?', [now, h.productId]);
      deps.sql.run('UPDATE product_warehouse_visibility SET is_for_sale = 0 WHERE product_id = ?', [h.productId]);
    }
    return p;
  });
  return { plan, ...menu, applied: true };
}

/** Parents of the menu with no dishes in this list, made with the others (Drinks gets its sub-categories later). */
export const EXTRA_PARENTS = ['ភេសជ្ជៈ'];

/**
 * Makes the categories of the menu that this device does not have yet: each parent, then each sub-category under it,
 * with the exact names of the list and in its order, through kh-pos's own category API, in ONE transaction. Categories
 * that are there already are left as they are (one of the right name with no parent set is not moved: the plan shows
 * it). Returns how many were made. Running it again makes nothing.
 */
export async function createMenuCategories(deps: MenuImportDeps, opts: { authorization: string; dishes?: MenuDish[] }): Promise<{ parents: number; subs: number }> {
  const dishes = opts.dishes ?? RESTAURANT_MENU;
  const tree: { parent: string; subs: string[] }[] = [];
  for (const d of dishes) {
    let node = tree.find((n) => n.parent === d.parent);
    if (!node) tree.push((node = { parent: d.parent, subs: [] }));
    if (!node.subs.includes(d.sub)) node.subs.push(d.sub);
  }
  for (const p of EXTRA_PARENTS) if (!tree.some((n) => n.parent === p)) tree.push({ parent: p, subs: [] });

  return deps.tx(async () => {
    const { categories } = snapshot(deps.sql);
    const same = (a: string, b: string) => a.normalize('NFC').replace(/\s+/g, ' ').trim() === b.normalize('NFC').replace(/\s+/g, ' ').trim();
    const ids = new Set(categories.map((c) => c.id));
    const isTop = (c: PlanCategory) => !c.parentId || !ids.has(c.parentId);
    const create = async (title: string, parentId: string | null, sortOrder: number): Promise<string> => {
      const res = await deps.dispatch('/api/category', {
        method: 'POST',
        headers: { authorization: opts.authorization, 'content-type': 'application/json' },
        body: JSON.stringify({ title, imageUrl: null, parentId, printerId: null, sortOrder }),
      });
      const text = await res.text();
      if (res.status < 200 || res.status >= 300) throw new Error(`${title}: ${text.slice(0, 300)}`);
      return (JSON.parse(text) as { result: { id: string } }).result.id;
    };
    let parents = 0;
    let subs = 0;
    for (const [i, node] of tree.entries()) {
      let parentId = categories.find((c) => isTop(c) && same(c.title, node.parent))?.id;
      if (!parentId) {
        parentId = await create(node.parent, null, i + 1);
        parents++;
      }
      for (const [j, sub] of node.subs.entries()) {
        if (categories.some((c) => c.parentId === parentId && same(c.title, sub))) continue;
        await create(sub, parentId, j + 1);
        subs++;
      }
    }
    return { parents, subs };
  });
}

/**
 * The one-button import: the menu's missing categories, then the dishes, in ONE transaction (the inner ones join it):
 * if anything fails, neither the categories nor the dishes are saved.
 */
export async function importMenu(
  deps: MenuImportDeps,
  opts: { authorization: string; warehouseId: string | null; dishes?: MenuDish[] },
): Promise<MenuImportResult & { made: { parents: number; subs: number } }> {
  return deps.tx(async () => {
    const before = await runMenuImport(deps, { ...opts, dryRun: true });
    if (!categoriesCreatable(before.plan)) {
      const blocked = before.plan.categories.filter((c) => !c.id && !(c.why === 'noParent' || c.why === 'noCategory'));
      throw new MissingCategoriesError(blocked.map((m) => `${m.parent} › ${m.sub}`).join(', '));
    }
    const made = await createMenuCategories(deps, opts);
    const result = await runMenuImport(deps, { ...opts, dryRun: false });
    return { ...result, made };
  });
}
