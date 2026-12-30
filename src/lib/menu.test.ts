import { cardPrice, hasPrice, initials, menuCategories, menuImage, menuTags, splitTitle } from './menu';

describe('menu helpers', () => {
  it('splits "Product (Variant)" titles', () => {
    expect(splitTitle('Iced Latte (Regular)')).toEqual({ name: 'Iced Latte', variant: 'Regular' });
    expect(splitTitle('Fried Rice')).toEqual({ name: 'Fried Rice', variant: null });
    expect(splitTitle('Tea (Hot) (Large)')).toEqual({ name: 'Tea (Hot)', variant: 'Large' });
    expect(splitTitle('Soup ()')).toEqual({ name: 'Soup', variant: null });
  });

  it('shows the discounted price with the original struck through', () => {
    expect(cardPrice({ price: '5.00', discountedPrice: 4 })).toEqual({ price: 4, original: 5 });
    expect(cardPrice({ price: 3, discountedPrice: null })).toEqual({ price: 3, original: null });
    expect(cardPrice({ price: 3, discountedPrice: 3 })).toEqual({ price: 3, original: null });
    expect(cardPrice({ price: undefined })).toEqual({ price: 0, original: null });
  });

  it('hides categories with nothing for sale', () => {
    expect(
      menuCategories([
        { id: 'a', title: 'Drinks', forSaleCount: 3 },
        { id: 'b', title: 'Old', forSaleCount: 0 },
        { id: 'c', title: 'Unknown' },
      ]).map((c) => c.id),
    ).toEqual(['a', 'c']);
  });

  it('makes initials for the image placeholder', () => {
    expect(initials('Beef Lok Lak')).toBe('BL');
    expect(initials('Amok')).toBe('AM');
    expect(initials('  ')).toBe('?');
  });
});

describe('menuImage', () => {
  const images = [
    { url: 'beef.jpg', imageOrder: 0, productVariantId: 'v-beef' },
    { url: 'seafood.jpg', imageOrder: 1, productVariantId: 'v-sea' },
    { url: 'soup.jpg', imageOrder: 2, productVariantId: null },
  ];
  it("shows each variant's own picture", () => {
    expect(menuImage({ variantId: 'v-beef', images })).toBe('beef.jpg');
    expect(menuImage({ variantId: 'v-sea', images })).toBe('seafood.jpg');
  });
  it("falls back to the product's own picture, then the first", () => {
    expect(menuImage({ variantId: 'v-other', images })).toBe('soup.jpg');
    expect(menuImage({ variantId: 'v-other', images: images.slice(0, 2) })).toBe('beef.jpg');
    expect(menuImage({ variantId: 'v', images: [] })).toBeUndefined();
  });
});

describe('menuTags', () => {
  it('lists the tags set on the variant', () => {
    expect(menuTags({ isPopular: true, isNew: false, isMostOrder: true })).toEqual(['popular', 'mostOrder']);
    expect(menuTags({})).toEqual([]);
  });
});

describe('a product with no price', () => {
  it('has no price (not a free one): an empty price is not 0', () => {
    expect(hasPrice({ price: null })).toBe(false);
    expect(hasPrice({ price: undefined })).toBe(false);
    expect(hasPrice({ price: '' })).toBe(false);
    expect(hasPrice({ price: 0 })).toBe(true);
    expect(hasPrice({ price: '10000' })).toBe(true);
  });
});
