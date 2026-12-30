import { categoryKeys, childrenOf, hasChildren, menuTree, missingParents, parentChoices, topLevel, treeRows, withMissingParents } from './category-tree';

// the restaurant's menu: Breakfast and Lunch & Dinner with sub-categories, Drinks on its own
const all = [
  { id: 'bf', title: 'អាហារពេលព្រឹក', parentId: null, forSaleCount: 0 },
  { id: 'kt', title: 'គុយទាវ', parentId: 'bf', forSaleCount: 4 },
  { id: 'mi', title: 'មី', parentId: 'bf', forSaleCount: 0 },
  { id: 'ld', title: 'អាហារថ្ងៃត្រង់ និងពេលល្ងាច', parentId: null, forSaleCount: 0 },
  { id: 'fish', title: 'ត្រី', parentId: 'ld', forSaleCount: 0 },
  { id: 'drinks', title: 'ភេសជ្ជៈ', parentId: null, forSaleCount: 6 },
  { id: 'lost', title: 'Old', parentId: 'deleted-parent', forSaleCount: 1 },
];
const ids = (rows: { id: string }[]) => rows.map((c) => c.id);

describe('category tree', () => {
  it('finds parents and sub-categories; a category whose parent is gone is a parent', () => {
    expect(ids(topLevel(all))).toEqual(['bf', 'ld', 'drinks', 'lost']);
    expect(ids(childrenOf(all, 'bf'))).toEqual(['kt', 'mi']);
    expect(hasChildren(all, 'drinks')).toBe(false);
  });

  it('lists each parent followed by its sub-categories', () => {
    expect(treeRows(all).map((r) => `${r.depth}:${r.item.id}`)).toEqual(['0:bf', '1:kt', '1:mi', '0:ld', '1:fish', '0:drinks', '0:lost']);
  });

  it('offers only parents as a parent, never itself, and nothing for a category with sub-categories', () => {
    expect(ids(parentChoices(all, 'drinks'))).toEqual(['bf', 'ld', 'lost']);
    expect(ids(parentChoices(all, 'kt'))).toEqual(['bf', 'ld', 'drinks', 'lost']);
    expect(parentChoices(all, 'bf')).toEqual([]); // would make three levels
    expect(ids(parentChoices(all))).toEqual(['bf', 'ld', 'drinks', 'lost']); // a new category
  });

  it('a parent chip shows the items of its sub-categories too', () => {
    expect(categoryKeys(all, 'bf')).toEqual(['bf', 'kt', 'mi']);
    expect(categoryKeys(all, 'kt')).toEqual(['kt']);
  });

  it('on the order screen hides what has nothing for sale, keeping a parent whose sub-category sells', () => {
    expect(ids(menuTree(all))).toEqual(['bf', 'kt', 'drinks', 'lost']);
  });
});

describe('parents missing from the menu list', () => {
  // kh-pos's menu list: only categories holding products, so no parents
  const menu = [
    { id: 'kt', title: 'គុយទាវ', parentId: 'bf', forSaleCount: 4 },
    { id: 'drinks', title: 'ភេសជ្ជៈ', parentId: null, forSaleCount: 6 },
  ];
  const everything = [
    { id: 'bf', title: 'អាហារពេលព្រឹក', parentId: null },
    { id: 'ld', title: 'អាហារថ្ងៃត្រង់ និងពេលល្ងាច', parentId: null },
    { id: 'kt', title: 'គុយទាវ', parentId: 'bf' },
    { id: 'drinks', title: 'ភេសជ្ជៈ', parentId: null },
  ];

  it('are added from the full list, so a parent chip shows with its sub-categories', () => {
    expect(missingParents(menu)).toBe(true);
    const tree = menuTree(withMissingParents(menu, everything));
    expect(ids(topLevel(tree))).toEqual(['bf', 'drinks']); // Lunch has nothing for sale: not added
    expect(ids(childrenOf(tree, 'bf'))).toEqual(['kt']);
  });

  it('without the full list, sub-categories show on their own', () => {
    expect(ids(topLevel(menuTree(menu)))).toEqual(['kt', 'drinks']);
  });
});
