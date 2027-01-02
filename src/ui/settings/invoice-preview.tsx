import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { Setting } from '@/lib/api';
import { useOffline } from '@/lib/offline/provider';
import { printErrorText } from '@/lib/print-error';
import { printableImage, printerLabel, printPages, receiptPrinterIn } from '@/lib/print-invoice';
import { invoicePreviewHtml, sampleInvoicePages } from '@/lib/receipt-templates/preview';
import { useSession } from '@/lib/session';
import { pickSetting } from '@/lib/settings';
import { Button } from '@/ui/components';
import { Text } from '@/ui/text';
import { colors, font, radius, space } from '@/ui/theme';

/**
 * The live preview of the Invoice Receipt setting: the receipt templates the printer uses (lib/receipt-templates,
 * copied from kh-pos web) with the web's sample order, drawn on the tablet as the text is edited. No server needed.
 */
export function InvoicePreview({ value }: { value: string }) {
  const { t } = useTranslation();
  const { api, user } = useSession();
  const { data } = useOffline();
  const warehouseId = user?.currentWarehouseId ?? '';
  const [settings, setSettings] = useState<Setting[]>([]);
  useEffect(() => {
    if (!warehouseId) return;
    let live = true;
    data.settings(warehouseId).then(
      (r) => live && setSettings(r.data),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [data, warehouseId]);

  // redrawn a moment after typing stops
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const h = setTimeout(() => setShown(value), 250);
    return () => clearTimeout(h);
  }, [value]);

  // the shop's QR code, put in the page (the preview and the printer can't open the phone's files)
  const qrSetting = pickSetting(settings, 'QR_CODE', warehouseId);
  const [qrRead, setQrRead] = useState<{ from: string; image: string | null } | null>(null);
  useEffect(() => {
    if (!qrSetting) return;
    let live = true;
    void printableImage(qrSetting).then((image) => live && setQrRead({ from: qrSetting, image }));
    return () => {
      live = false;
    };
  }, [qrSetting]);
  const qrImage = qrSetting && qrRead?.from === qrSetting ? qrRead.image : null;

  const ctx = useMemo(() => {
    const get = (option: string) => pickSetting(settings, option, warehouseId);
    return {
      settings: ['EXCHANGE_RATE', 'RTB'].map((option) => ({ option, value: get(option) })),
      currencyCode: get('CURRENCY') === 'KHR' ? 'KHR' : 'USD',
      userFullname: user?.fullname ?? null,
      printerName: printerLabel(receiptPrinterIn(settings, warehouseId)),
      warehouseName: user?.warehouse?.name ?? null,
      qrImage,
    };
  }, [settings, warehouseId, user, qrImage]);
  const html = useMemo(() => invoicePreviewHtml(shown, ctx), [shown, ctx]);

  // Print test: the sample invoice, as edited, on the receipt printer (or the print dialog when there is none)
  const [printing, setPrinting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const printer = receiptPrinterIn(settings, warehouseId);
  async function printTest() {
    setPrinting(true);
    setResult(null);
    try {
      const name = await printPages({ api, settings, warehouseId, user, currency: ctx.currencyCode }, sampleInvoicePages(value, ctx).slice(0, 1));
      setResult(name ? { ok: true, text: t('receipt.printedOn', { printer: name }) } : null);
    } catch (e) {
      setResult({ ok: false, text: `${t('receipt.printFailed')}: ${await printErrorText(api, e, t)}` });
    } finally {
      setPrinting(false);
    }
  }

  return (
    <View style={styles.stack}>
      <View style={styles.box}>
        <WebView source={{ html }} originWhitelist={['*']} nestedScrollEnabled style={styles.web} />
      </View>
      <Button
        title={`🖨 ${printer ? t('sg.printTestOn', { printer: printer.name || printer.ip }) : t('sg.printTest')}`}
        variant="outline"
        loading={printing}
        disabled={printing}
        onPress={() => void printTest()}
      />
      {result ? <Text style={[styles.note, !result.ok && styles.failed]}>{result.text}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.sm },
  note: { fontSize: font.small, color: colors.mutedForeground },
  failed: { color: colors.destructive },
  box: { height: 460, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', backgroundColor: '#f4f4f5' },
  web: { flex: 1, backgroundColor: '#f4f4f5' },
});
