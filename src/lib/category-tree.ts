/**
 * Parent categories and their sub-categories (kh-pos `product_category.parent_id`), two levels deep: a parent such as
 * "Breakfast" holds sub-categories such as "Rice noodles"; a sub-category holds no further ones. A category whose
 * parent is gone (deleted) counts as a parent. The order is the list's own (kh-pos sorts by sort order).
 */

export interface TreeNode {
  id: string;
  parentId?: string | null;
}

/** The id of a category's parent, or null when it is a parent itself (or its parent is gone). */
function parentOf<T extends TreeNode>(c: T, ids: Set<string>): string | null {
  return c.parentId && c.parentId !== c.id && ids.has(c.parentId) ? c.parentId : null;
}

/** The parents, in list order. */
export function topLevel<T extends TreeNode>(all: T[]): T[] {
  const ids = new Set(all.map((c) => c.id));
  return all.filter((c) => parentOf(c, ids) === null);
}

/** The sub-categories of one parent, in list order. */
export function childrenOf<T extends TreeNode>(all: T[], parentId: string): T[] {
  const ids = new Set(all.map((c) => c.id));
  return all.filter((c) => parentOf(c, ids) === parentId);
}

export const hasChildren = (all: TreeNode[], id: string): boolean => childrenOf(all, id).length > 0;

/** Every parent followed by its sub-categories: the list of the Categories screen. */
export function treeRows<T extends TreeNode>(all: T[]): { item: T; depth: 0 | 1 }[] {
  const rows: { item: T; depth: 0 | 1 }[] = [];
  for (const p of topLevel(all)) {
    rows.push({ item: p, depth: 0 });
    for (const c of childrenOf(all, p.id)) rows.push({ item: c, depth: 1 });
  }
  return rows;
}

/**
 * The parents a category may be put under: any parent but itself. None for a category that has sub-categories of its
 * own (that would make three levels).
 */
export function parentChoices<T extends TreeNode>(all: T[], editingId?: string | null): T[] {
  if (editingId && hasChildren(all, editingId)) return [];
  return topLevel(all).filter((c) => c.id !== editingId);
}

/** The categories whose items a chip shows: a parent shows its own items and those of its sub-categories. */
export function categoryKeys(all: TreeNode[], id: string): string[] {
  return [id, ...childrenOf(all, id).map((c) => c.id)];
}

/**
 * The order screen's categories: a sub-category with nothing for sale is left out, and a parent too unless one of its
 * sub-categories has something. (`forSaleCount` unknown = shown.)
 */
export function menuTree<T extends TreeNode & { forSaleCount?: number }>(all: T[]): T[] {
  const selling = (c: T) => c.forSaleCount === undefined || c.forSaleCount > 0;
  const ids = new Set(all.map((c) => c.id));
  return all.filter((c) => {
    if (parentOf(c, ids) !== null) return selling(c);
    return selling(c) || childrenOf(all, c.id).some(selling);
  });
}

/**
 * The order screen's categories with their parents. kh-pos's menu list (/api/category/menu) has only categories that
 * hold products themselves, so a parent such as "Breakfast" (its dishes are in its sub-categories) is not in it; it is
 * added from the full category list, before the rest, in that list's order.
 */
export function withMissingParents<T extends TreeNode & { title: string; forSaleCount?: number }>(menu: T[], all: (TreeNode & { title: string })[]): T[] {
  const have = new Set(menu.map((c) => c.id));
  const wanted = new Set(menu.map((c) => c.parentId).filter((id): id is string => !!id && !have.has(id)));
  const parents = all.filter((c) => wanted.has(c.id)).map((c) => ({ id: c.id, title: c.title, parentId: null, forSaleCount: 0 }) as unknown as T);
  return [...parents, ...menu];
}

/** Whether some category of the menu list has a parent that is not in it. */
export const missingParents = (menu: TreeNode[]): boolean => {
  const have = new Set(menu.map((c) => c.id));
  return menu.some((c) => !!c.parentId && !have.has(c.parentId));
};
