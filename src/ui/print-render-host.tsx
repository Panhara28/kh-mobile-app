import { Buffer } from 'buffer';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { parseRawCapture, toMonoBitmap } from '@/local/printing/bitmap';
import { setRenderHost, type RenderJob } from '@/local/printing/render';

/** Reports the page height once it is laid out and its fonts and pictures are loaded. */
const MEASURE = `(function () {
  function send() { window.ReactNativeWebView.postMessage(String(Math.ceil(document.documentElement.scrollHeight))); }
  var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  var images = Array.prototype.map.call(document.images, function (img) {
    return img.complete ? null : new Promise(function (r) { img.onload = img.onerror = r; });
  });
  Promise.all([fonts].concat(images)).then(function () { setTimeout(send, 50); });
})(); true;`;

/** White paper, no margins, laid out at the paper's width (kh-pos render.ts does the same in Chrome). */
function page(html: string, cssWidth: number): string {
  const head = `<meta name="viewport" content="width=${cssWidth}, initial-scale=1"><style>html,body{margin:0;padding:0;background:#fff;color:#000;width:${cssWidth}px}</style>`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : `<!DOCTYPE html><html><head>${head}</head><body>${html}</body></html>`;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Draws kh-pos's printouts (kitchen tickets, receipts) for the network printer, one at a time, in a WebView kept
 * behind the app's screens: the tablet's own browser engine lays out the HTML, and the picture is captured at the
 * printer's resolution (src/local/printing/render.ts). Mounted once, in the root layout.
 */
export function PrintRenderHost() {
  const [job, setJob] = useState<RenderJob | null>(null);
  const [height, setHeight] = useState(1);
  const queue = useRef<RenderJob[]>([]);
  const busy = useRef(false);
  const box = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    const next = () => {
      const j = queue.current.shift();
      busy.current = !!j;
      setHeight(1);
      setJob(j ?? null);
    };
    setRenderHost((j) => {
      // each job settles, then the next one starts
      const done = (fn: () => void) => () => {
        fn();
        next();
      };
      queue.current.push({ ...j, resolve: (b) => done(() => j.resolve(b))(), reject: (e) => done(() => j.reject(e))() });
      if (!busy.current) next();
    });
    return () => setRenderHost(null);
  }, []);

  // a page that never reports its height fails instead of holding up the printer
  useEffect(() => {
    if (!job) return;
    const timer = setTimeout(() => job.reject(new Error('The printout could not be drawn')), 20000);
    return () => clearTimeout(timer);
  }, [job]);

  async function onMessage(e: WebViewMessageEvent) {
    if (!job) return;
    const h = Math.max(1, Number(e.nativeEvent.data) || 1);
    setHeight(h);
    try {
      await wait(150); // the new height is laid out and drawn
      const scale = job.widthDots / job.cssWidth;
      const data = await captureRef(box, { format: 'raw', result: 'base64', width: job.widthDots, height: Math.round(h * scale) });
      const raw = parseRawCapture(data, (b64) => new Uint8Array(Buffer.from(b64, 'base64')));
      job.resolve(toMonoBitmap(raw.pixels, raw.width, raw.height, job.widthDots));
    } catch (err) {
      job.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  if (!job) return null;
  return (
    <View ref={box} collapsable={false} pointerEvents="none" style={[styles.box, { width: job.cssWidth, height }]}>
      <WebView
        source={{ html: page(job.html, job.cssWidth) }}
        originWhitelist={['*']}
        injectedJavaScript={MEASURE}
        onMessage={(e) => void onMessage(e)}
        onError={() => job.reject(new Error('The printout could not be drawn'))}
        scrollEnabled={false}
        style={styles.web}
        allowFileAccess
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // behind every screen (drawn, so it can be captured, but never seen or touched)
  box: { position: 'absolute', left: 0, top: 0, zIndex: -1, backgroundColor: '#fff' },
  web: { flex: 1, backgroundColor: '#fff' },
});
