import { drawScale, page } from './page';

it('draws at least one screen pixel per printer dot', () => {
  expect(drawScale(280, 576, 1.5)).toBeCloseTo(576 / 420);
  expect(drawScale(280, 576, 1)).toBeCloseTo(576 / 280);
  expect(drawScale(280, 576, 3)).toBe(1); // already sharp: drawn as it is
});

it('zooms the page so it lays out at the paper width, and keeps a receipt from clipping it', () => {
  const receipt = '<!DOCTYPE html><html><head><style>html,body{width:70mm;overflow-x:hidden}</style></head><body>x</body></html>';
  const html = page(receipt, 280, 2);
  expect(html).toContain('width=560');
  expect(html).toContain('body{zoom:2}');
  expect(html).toContain('html{width:560px!important');
  // ours first, so the receipt's own body width still applies; the html width can't be narrowed by it
  expect(html.indexOf('zoom:2')).toBeLessThan(html.indexOf('width:70mm'));
  expect(page('<p>t</p>', 280)).toMatch(/^<!DOCTYPE html><html><head>.*<body><p>t<\/p><\/body><\/html>$/);
});
