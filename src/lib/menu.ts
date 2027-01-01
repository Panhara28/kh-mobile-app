import type { Category, MenuProduct } from './api';

/** Variant names kh-pos gives a product with only one variant ("default" / "ns"): not worth showing. */
const PLACEHOLDER_VARIANTS = new Set(['default', 'ns']);

/** kh-pos menu rows are titled "Product (Variant)". */
export function splitTitle(productTitle: string): { name: string; variant: string | null } {
  const m = /^(.*\S)\s*\(([^()]*)\)\s*$/.exec(productTitle.trim());
  if (!m) return { name: productTitle.trim(), variant: null };
  const variant = m[2]!.trim();
  return { name: m[1]!, variant: variant && !PLACEHOLDER_VARIANTS.has(variant.toLowerCase()) ? variant : null };
}

/** A dish name for people: "Product (Variant)" without a placeholder variant. */
export function dishTitle(productTitle: string | null | undefined): string {
  // Reports name it "Product - Variant".
  const { name, variant } = splitTitle((productTitle ?? '').replace(/\s+-\s+(default|ns)\s*$/i, ''));
  return variant ? `${name} (${variant})` : name;
}

/**
 * Price to show, like the web menu card: the variant's discounted price when there is one,
 * with the original price struck through.
 */
/** Whether the product has a price (an imported dish waiting for one has none; it is not free). */
export const hasPrice = (p: { price?: unknown }): boolean => p.price != null && p.price !== '' && Number.isFinite(Number(p.price));

export function cardPrice(p: Pick<MenuProduct, 'price' | 'discountedPrice'>): { price: number; original: number | null } {
  const base = Number(p.price ?? 0) || 0;
  const discounted = p.discountedPrice == null ? null : Number(p.discountedPrice);
  if (discounted != null && Number.isFinite(discounted) && discounted < base) return { price: discounted, original: base };
  return { price: base, original: null };
}

/** Categories worth a chip: the ones with something for sale (the web hides empty ones too). */
export function menuCategories(categories: Category[]): Category[] {
  return categories.filter((c) => c.forSaleCount === undefined || c.forSaleCount > 0);
}

/** Up to two initials for products without a photo. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '?').slice(0, 2)).toUpperCase();
}

/**
 * The picture of one menu item: the one bound to its variant, else the product's own (not bound to a variant),
 * else its first. kh-pos sends every picture of the product with each of its variants.
 */
export function menuImage(p: Pick<MenuProduct, 'variantId' | 'images'> | null | undefined): string | undefined {
  const images = [...(p?.images ?? [])].sort((a, b) => (a.imageOrder ?? 0) - (b.imageOrder ?? 0));
  return (images.find((i) => i.productVariantId === p?.variantId) ?? images.find((i) => !i.productVariantId) ?? images[0])?.url;
}

/** The menu tags of an item, in the order the product form shows them. */
export function menuTags(p: Pick<MenuProduct, 'isPopular' | 'isNew' | 'isMostOrder'>): ('popular' | 'new' | 'mostOrder')[] {
  return [p.isPopular && 'popular', p.isNew && 'new', p.isMostOrder && 'mostOrder'].filter(Boolean) as ('popular' | 'new' | 'mostOrder')[];
}
