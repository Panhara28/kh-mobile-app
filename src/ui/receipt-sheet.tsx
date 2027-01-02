import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { printReceipt } from '@/lib/print';
import { Alert, Modal, ScrollView, Share, StyleSheet, View } from 'react-native';
import { Text } from '@/ui/text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { splitTitle } from '@/lib/menu';
import { formatMoney } from '@/lib/money';
import { otherCurrencyValue } from '@/lib/payment';
import { receiptHtml, receiptText, type Receipt, type ReceiptLabels } from '@/lib/receipt';
import { useOffline } from '@/lib/offline/provider';
import { useSession } from '@/lib/session';
import type { Setting } from '@/lib/api';
import { printErrorText } from '@/lib/print-error';
import { invoicePagesOf, printerLabel, receiptPrinterIn } from '@/lib/print-invoice';
import type { ServerPrinter } from '@/lib/settings-general';
import { Badge, Button, Card } from './components';
import { colors, font, radius, space } from './theme';

/**
 * The receipt of a paid order, with Share (text) and Print. Print goes to the receipt printer chosen in Settings →
 * Print Server (a network printer, no dialog); with none chosen, to the tablet's print dialog. `autoPrint`: just paid,
 * so it prints on the receipt printer at once.
 */
export function ReceiptSheet({ receipt, onClose, autoPrint = false }: { receipt: Receipt | null; onClose: () => void; autoPrint?: boolean }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { api, user } = useSession();
  const { data } = useOffline();
  const warehouseId = user?.currentWarehouseId ?? '';
  // undefined: not read yet; null: none chosen
  const [printer, setPrinter] = useState<ServerPrinter | null | undefined>(undefined);
  /** The branch settings (invoice template, exchange rate, RTB...) the printed receipt uses. */
  const [settings, setSettings] = useState<(Setting & { warehouse?: string | null })[]>([]);
  const [printing, setPrinting] = useState(false);
  /** What happened to the receipt on the printer, shown under it (so a receipt that didn't print says why). */
  const [printState, setPrintState] = useState<{ kind: 'printed' | 'failed'; text: string } | null>(null);
  const printedFor = useRef<Receipt | null>(null);
  // another receipt: what was said about the last one goes
  const [stateFor, setStateFor] = useState<Receipt | null>(receipt);
  if (stateFor !== receipt) {
    setStateFor(receipt);
    setPrintState(null);
  }
  useEffect(() => {
    if (!receipt || !warehouseId) return;
    let live = true;
    data.settings(warehouseId).then(
      (r) => {
        if (!live) return;
        setSettings(r.data);
        setPrinter(receiptPrinterIn(r.data, warehouseId));
      },
      () => live && setPrinter(null),
    );
    return () => {
      live = false;
    };
  }, [data, warehouseId, receipt]);

  const labels: ReceiptLabels = {
    title: t('receipt.title'),
    invoice: t('receipt.invoice'),
    table: t('receipt.table'),
    cashier: t('receipt.cashier'),
    guests: t('receipt.guests'),
    date: t('receipt.date'),
    total: t('receipt.total'),
    discount: t('receipt.discount'),
    paid: t('receipt.paid'),
    change: t('receipt.change'),
    thanks: t('receipt.thanks'),
    notSent: t('receipt.notSent'),
  };

  /**
   * The pages to print: the order as kh-pos has it, in the invoice template of Settings → Invoice (kh-pos web's
   * templates). A receipt made offline isn't in kh-pos yet, so it prints the app's own receipt.
   */
  async function pages(r: Receipt): Promise<string[]> {
    if (r.offline || !r.orderId) return [receiptHtml(r, labels, printerLabel(printer))];
    return invoicePagesOf({ api, settings, warehouseId, user, currency: r.currency }, r.orderId, false);
  }

  /** On the receipt printer (no dialog). */
  async function printOnPrinter(r: Receipt, p: ServerPrinter) {
    setPrinting(true);
    setPrintState(null);
    const name = p.name || p.ip;
    try {
      await api.call('POST', '/api/print', { content: await pages(r), printer_info: { id: p.id, ip: p.ip, port: p.port } });
      setPrintState({ kind: 'printed', text: t('receipt.printedOn', { printer: name }) });
    } catch (e) {
      const why = await printErrorText(api, e, t);
      setPrintState({ kind: 'failed', text: `${t('receipt.printFailed')} (${name}): ${why}` });
    } finally {
      setPrinting(false);
    }
  }

  // just paid: printed once, as soon as the receipt printer is known
  useEffect(() => {
    if (!autoPrint || !receipt || !printer || printedFor.current === receipt) return;
    printedFor.current = receipt;
    void printOnPrinter(receipt, printer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per receipt
  }, [autoPrint, receipt, printer]);

  if (!receipt) return null;

  const money = (v: number) => formatMoney(v, receipt.currency);
  const other = otherCurrencyValue(receipt.total, receipt.currency, receipt.exchangeRate);

  async function share() {
    try {
      await Share.share({ message: receiptText(receipt!, labels) });
    } catch {
      // closed without sharing
    }
  }

  async function print() {
    // printed again by hand: counted, as kh-pos web's "Print Receipt" does (the invoice then says "Re-Print Invoice")
    if (!receipt!.offline && receipt!.orderId) await api.call('POST', `/api/pos/order/${encodeURIComponent(receipt!.orderId)}/print`, {}).catch(() => undefined);
    if (printer) return printOnPrinter(receipt!, printer);
    try {
      // the dialog has its own copies count
      await printReceipt((await pages(receipt!))[0]!);
    } catch (e) {
      Alert.alert(t('receipt.printFailed'), e instanceof Error ? e.message : undefined);
    }
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <ScrollView contentContainerStyle={styles.content}>
          <Card style={styles.card}>
            <Text style={styles.title}>{t('receipt.title')}</Text>
            {receipt.offline ? <Badge tone="info" text={t('receipt.notSent')} /> : null}
            {receipt.invoiceNo ? <Text style={styles.meta}>{t('receipt.invoice')}: #{receipt.invoiceNo}</Text> : null}
            {receipt.tableName ? <Text style={styles.meta}>{t('receipt.table')}: {receipt.tableName}</Text> : null}
            {receipt.cashier ? <Text style={styles.meta}>{t('receipt.cashier')}: {receipt.cashier}</Text> : null}
            {receipt.paidAt ? <Text style={styles.meta}>{t('receipt.date')}: {receipt.paidAt}</Text> : null}
            <View style={styles.rule} />
            {receipt.lines.map((l, i) => (
              <View key={i}>
                <View style={styles.row}>
                  <Text style={styles.item}>
                    {l.qty} × {splitTitle(l.title).name}
                  </Text>
                  <Text style={styles.item}>{money(l.total)}</Text>
                </View>
                {l.extras.map((e, k) => (
                  <Text key={k} style={styles.extra}>
                    + {e}
                  </Text>
                ))}
              </View>
            ))}
            <View style={styles.rule} />
            {receipt.discount > 0 ? (
              <View style={styles.row}>
                <Text style={styles.item}>{t('receipt.discount')}</Text>
                <Text style={styles.item}>-{money(receipt.discount)}</Text>
              </View>
            ) : null}
            <View style={styles.row}>
              <Text style={styles.totalLabel}>{t('receipt.total')}</Text>
              <View style={styles.right}>
                <Text style={styles.totalLabel}>{money(receipt.total)}</Text>
                <Text style={styles.meta}>≈ {formatMoney(other.amount, other.currency)}</Text>
              </View>
            </View>
            {receipt.payments.map((p, i) => (
              <View key={i} style={styles.row}>
                <Text style={styles.item}>
                  {t('receipt.paid')} · {p.method}
                </Text>
                <Text style={styles.item}>{formatMoney(p.amount, p.currency)}</Text>
              </View>
            ))}
            {receipt.change > 0 ? (
              <View style={styles.row}>
                <Text style={styles.item}>{t('receipt.change')}</Text>
                <Text style={styles.item}>{money(receipt.change)}</Text>
              </View>
            ) : null}
            <Text style={[styles.meta, styles.center]}>{t('receipt.thanks')}</Text>
          </Card>
        </ScrollView>
        {printing ? <Text style={styles.printNote}>{t('receipt.printingOn', { printer: printer?.name || printer?.ip || '' })}</Text> : null}
        {!printing && printState ? <Text style={[styles.printNote, printState.kind === 'failed' && styles.printFailed]}>{printState.text}</Text> : null}
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.md }]}>
          <Button title={t('receipt.share')} variant="outline" onPress={() => void share()} style={styles.flex} />
          <Button title={t('receipt.print')} variant="outline" loading={printing} onPress={() => void print()} style={styles.flex} />
          <Button title={t('receipt.done')} onPress={onClose} style={styles.flex} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  printNote: { fontSize: font.small, color: colors.mutedForeground, textAlign: 'center', marginBottom: space.sm },
  printFailed: { color: colors.destructive, fontWeight: '600' },
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.page },
  content: { padding: space.md },
  card: { padding: space.lg, gap: space.sm, borderRadius: radius.lg },
  title: { fontSize: font.heading, fontWeight: '700', color: colors.foreground, textAlign: 'center' },
  meta: { fontSize: font.small, color: colors.mutedForeground },
  center: { textAlign: 'center', marginTop: space.md },
  rule: { borderTopWidth: 1, borderTopColor: colors.border, borderStyle: 'dashed', marginVertical: space.xs },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
  right: { alignItems: 'flex-end' },
  item: { fontSize: font.body, color: colors.foreground, flexShrink: 1 },
  extra: { fontSize: 12, color: colors.mutedForeground, paddingLeft: space.md },
  totalLabel: { fontSize: font.title, fontWeight: '700', color: colors.foreground },
  footer: { flexDirection: 'row', gap: space.sm, padding: space.md, backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
