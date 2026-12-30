import { Buffer } from 'buffer';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { isBlank, toMonoBitmapInSteps } from '@/local/printing/bitmap';
import { drawScale, page } from '@/local/printing/page';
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

const zoomOf = (job: RenderJob) => drawScale(job.cssWidth, job.widthDots, PixelRatio.get());
const boxWidth = (job: RenderJob) => Math.ceil(job.cssWidth * zoomOf(job));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Draws kh-pos's printouts (kitchen tickets, receipts) for the network printer, one at a time, in a WebView kept
 * behind the app's screens: the tablet's own browser engine lays out the HTML, and the picture is captured at the
 * printer's resolution (src/local/printing/render.ts). Mounted once, in the root layout.
 */
export function PrintRenderHost() {
  const [job, setJob] = useState<(RenderJob & { n: number }) | null>(null);
  const count = useRef(0);
  const [height, setHeight] = useState(1);
  const queue = useRef<RenderJob[]>([]);
  const busy = useRef(false);
  const box = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    const next = () => {
      const j = queue.current.shift();
      busy.current = !!j;
      setHeight(1);
      // a new number per job: its WebView is a new one, and messages from the page before are ignored
      setJob(j ? { ...j, n: ++count.current } : null);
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

  const capturing = useRef(0);
  async function onMessage(n: number, e: WebViewMessageEvent) {
    if (!job || job.n !== n || capturing.current === n) return; // an old page's message, or already capturing
    capturing.current = n;
    const h = Math.max(1, Number(e.nativeEvent.data) || 1);
    setHeight(h);
    try {
      // the page's height is in the (zoomed) box's pixels
      const scale = job.widthDots / boxWidth(job);
      // A capture taken before the page is painted comes out white (Android): never print that. Try again a
      // little later; a ticket that stays white fails, and the print worker tries it again on its next round.
      for (let attempt = 1; ; attempt++) {
        await wait(attempt === 1 ? 250 : 400); // the new height is laid out and drawn
        const data = await captureRef(box, { format: 'raw', result: 'base64', width: job.widthDots, height: Math.round(h * scale) });
        // decoded and converted in slices, so taps and the cart keep working while the ticket is prepared
        const bitmap = await toMonoBitmapInSteps(data, job.widthDots, (b64) => new Uint8Array(Buffer.from(b64, 'base64')));
        if (!isBlank(bitmap)) {
          job.resolve(bitmap);
          return;
        }
        if (attempt >= 5) throw new Error('The printout came out blank');
      }
    } catch (err) {
      job.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  if (!job) return null;
  return (
    <View ref={box} collapsable={false} pointerEvents="none" style={[styles.box, { width: boxWidth(job), height }]}>
      <WebView
        key={job.n}
        source={{ html: page(job.html, job.cssWidth, zoomOf(job)) }}
        originWhitelist={['*']}
        injectedJavaScript={MEASURE}
        onMessage={(e) => void onMessage(job.n, e)}
        onError={() => job.reject(new Error('The printout could not be drawn'))}
        scrollEnabled={false}
        // no scroll bars: Android draws one on the right while the page is taller than the box, and the capture
        // printed it as a thick line down the right of every printout
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        overScrollMode="never"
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
