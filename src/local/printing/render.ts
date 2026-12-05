/**
 * The phone's version of kh-pos's core/lib/printing/render.ts (metro.config.js points kh-pos at this file): the
 * same renderHtmlToBitmap, but drawn in a hidden WebView on the tablet (PrintRenderHost) instead of headless
 * Chrome. Pictures, not printer text, so Khmer prints as it shows on screen.
 */
import { type MonoBitmap } from './bitmap';

export interface RenderJob {
  html: string;
  cssWidth: number;
  widthDots: number;
  resolve: (b: MonoBitmap) => void;
  reject: (e: Error) => void;
}

let host: ((job: RenderJob) => void) | null = null;
const waiting: RenderJob[] = [];

/** PrintRenderHost registers itself here; jobs asked for before it was on screen are handed over then. */
export function setRenderHost(fn: ((job: RenderJob) => void) | null) {
  host = fn;
  while (host && waiting.length) host(waiting.shift()!);
}

export function renderHtmlToBitmap(html: string, options: { cssWidth: number; widthDots: number }): Promise<MonoBitmap> {
  return new Promise((resolve, reject) => {
    const job: RenderJob = { html, cssWidth: options.cssWidth, widthDots: options.widthDots, resolve, reject };
    if (host) host(job);
    else waiting.push(job);
  });
}
