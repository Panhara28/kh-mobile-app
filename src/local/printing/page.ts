/** The page the print WebView draws (ui/print-render-host.tsx). */

/**
 * How much bigger than the paper's width the page is drawn, so the screen has at least one pixel per printer dot.
 * Drawn at 280 px on a 1.5x screen and stretched to 576 dots, thin strokes (Khmer, the riel sign) blur and are lost
 * when the picture is turned black and white; drawn bigger and shrunk to 576 dots they stay sharp.
 */
export function drawScale(cssWidth: number, widthDots: number, pixelRatio: number): number {
  return Math.max(1, widthDots / (cssWidth * Math.max(pixelRatio, 0.5)));
}

/**
 * White paper, no margins, laid out at the paper's width (kh-pos render.ts does the same in Chrome), drawn `scale`
 * times bigger: the page is zoomed, so it lays out exactly as at the paper's width.
 */
export function page(html: string, cssWidth: number, scale = 1): string {
  const box = Math.ceil(cssWidth * scale);
  const head =
    `<meta name="viewport" content="width=${box}, initial-scale=1">` +
    `<style>html,body{margin:0;padding:0;background:#fff;color:#000;width:${cssWidth}px}` +
    `html{width:${box}px!important;max-width:none!important;overflow:hidden!important}body{zoom:${scale}}` +
    // and none from the page either
    `::-webkit-scrollbar{display:none;width:0;height:0}html,body{scrollbar-width:none}</style>`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : `<!DOCTYPE html><html><head>${head}</head><body>${html}</body></html>`;
}
