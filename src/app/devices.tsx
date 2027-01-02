import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import * as Network from 'expo-network';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Modal, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { saveHostSettings, useConnection, useHostSettings, type Connection } from '@/lib/connection';
import { can } from '@/lib/line';
import { changeMainAddress, checkMainDevice, isSameMainDevice, type AddressChange } from '@/lib/main-device';
import { useOffline } from '@/lib/offline/provider';
import { formatCode, LAN_PORT, newPairingCode, pairingFrom, pairingLink, parsePairingLink, type Pairing } from '@/lib/pairing';
import { useSession } from '@/lib/session';
import { hasTcp } from '@/local/printing/tcp';
import { Button, Card, Field } from '@/ui/components';
import { QrCode } from '@/ui/qr-sheet';
import { ScreenHeader } from '@/ui/screen-header';
import { Text } from '@/ui/text';
import { colors, font, radius, space } from '@/ui/theme';

type LanHost = typeof import('@/local/lan-host');
// eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when used: phone-only native code, kept out of tests and the web
const lanHost = (): LanHost => require('@/local/lan-host') as LanHost;
const idleSubscribe = () => () => undefined;
const stopped = { running: false, error: null, served: 0, lastRequestAt: null };

/**
 * Shop devices: one device keeps the shop's data (the **main device**) and the others connect to it over the shop's
 * Wi-Fi, so every phone and tablet sees the same store. Here a device is made the main device (its address and pairing
 * code, as a QR code), connects to one (scan or type), goes back to its own data, and the main device's data is backed
 * up and restored. Open signed in or not: a new device connects before anyone can sign in on it.
 */
export default function DevicesScreen() {
  const { t } = useTranslation();
  const { status, user, switchConnection, moveMainDevice } = useSession();
  const { state: offline, engine } = useOffline();
  const connection = useConnection();
  const params = useLocalSearchParams<{ u?: string; k?: string }>();
  const signedIn = status === 'signedIn';
  const mayManage = signedIn && (user?.role?.role === 'OWNER' || can(user, 'setting', 'update'));

  /** Asks before leaving the kh-pos in use, twice when changes not sent yet would be lost. */
  const confirmSwitch = useCallback(
    (to: Connection, title: string, text: string, after?: () => void) => {
      const unsent = offline.pending + offline.failed;
      const run = () =>
        void (async () => {
          try {
            await switchConnection(to);
            await engine.refresh();
            after?.();
            router.replace('/');
          } catch (e) {
            Alert.alert(t('errors.server'), e instanceof Error ? e.message : undefined);
          }
        })();
      Alert.alert(title, text, [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('devices.continue'),
          onPress: () =>
            unsent > 0
              ? Alert.alert(t('wipe.unsentTitle'), t('wipe.unsent', { count: unsent }), [
                  { text: t('common.cancel'), style: 'cancel' },
                  { text: t('wipe.confirmLose'), style: 'destructive', onPress: run },
                ])
              : run(),
        },
      ]);
    },
    [offline.pending, offline.failed, switchConnection, engine, t],
  );

  /** The main device's address changed: nothing is cleared and nobody is signed out. */
  const changeAddress = useCallback(
    async (address: string): Promise<AddressChange> => {
      if (connection.kind !== 'main') return 'badAddress';
      const r = await changeMainAddress(connection, address, { check: checkMainDevice, hold: () => engine.hold(), save: moveMainDevice });
      if (r === 'ok') Alert.alert(t('devices.addressChanged'), t('devices.addressChangedText'));
      return r;
    },
    [connection, engine, moveMainDevice, t],
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScreenHeader title={t('devices.title')} onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.lead}>{t('devices.intro')}</Text>

        {connection.kind === 'server' ? (
          <Card style={styles.card}>
            <Text style={styles.section}>{t('devices.thisDevice')}</Text>
            <Text style={styles.body}>{t('devices.onServer', { url: connection.url })}</Text>
          </Card>
        ) : null}

        {connection.kind === 'main' ? (
          <ConnectedCard
            connection={connection}
            onChangeAddress={changeAddress}
            onLeave={() => confirmSwitch({ kind: 'own' }, t('devices.leaveTitle'), t('devices.leaveText'))}
          />
        ) : null}

        {connection.kind === 'own' ? (
          <>
            <Card style={styles.card}>
              <Text style={styles.section}>{t('devices.thisDevice')}</Text>
              <Text style={styles.body}>{t('devices.ownData')}</Text>
            </Card>
            <MainDeviceCard mayManage={mayManage} />
            <BackupCard mayManage={mayManage} />
          </>
        ) : null}

        {connection.kind !== 'server' ? (
          <ConnectCard
            initial={pairingFrom(params.u, params.k)}
            current={connection.kind === 'main' ? connection : null}
            onChangeAddress={changeAddress}
            onConnect={(p) =>
              confirmSwitch(
                { kind: 'main', ...p },
                t('devices.connectTitle'),
                connection.kind === 'own' ? t('devices.connectTextOwn') : t('devices.connectTextOther'),
                // this device stops serving others: it no longer keeps the data
                () => saveHostSettings({ enabled: false, code: '' }),
              )
            }
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const ADDRESS_PROBLEM = {
  badAddress: 'devices.badAddress',
  sameAddress: 'devices.sameAddress',
  unreachable: 'devices.unreachableMain',
  wrongCode: 'devices.notSameMain',
} as const;

/** Connected to a main device: its address (which can be changed), whether it answers now, and the way back to this device's own data. */
function ConnectedCard({ connection, onChangeAddress, onLeave }: { connection: Pairing; onChangeAddress: (address: string) => Promise<AddressChange>; onLeave: () => void }) {
  const { t } = useTranslation();
  /** The new address being typed; null: not changing it. */
  const [address, setAddress] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  async function saveAddress() {
    setSaving(true);
    setProblem(null);
    try {
      const r = await onChangeAddress(address ?? '');
      if (r === 'ok') setAddress(null);
      else setProblem(t(ADDRESS_PROBLEM[r]));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }
  const [reach, setReach] = useState<'checking' | 'ok' | 'unreachable' | 'wrongCode'>('checking');
  useEffect(() => {
    let live = true;
    const check = () => void checkMainDevice(connection).then((r) => live && setReach(r));
    check();
    const h = setInterval(check, 8_000);
    return () => {
      live = false;
      clearInterval(h);
    };
  }, [connection]);
  const tone = reach === 'ok' ? colors.success : reach === 'checking' ? colors.mutedForeground : colors.destructive;
  return (
    <Card style={styles.card}>
      <Text style={styles.section}>{t('devices.thisDevice')}</Text>
      <Text style={styles.body}>{t('devices.usesMain')}</Text>
      <View style={styles.info}>
        <Text style={styles.mono}>{connection.url}</Text>
        <Text style={[styles.status, { color: tone }]}>{t(`devices.reach_${reach}`)}</Text>
      </View>
      {address === null ? (
        <>
          {reach === 'unreachable' ? <Text style={styles.muted}>{t('devices.addressHint')}</Text> : null}
          <Button testID="change-address" title={t('devices.changeAddress')} variant={reach === 'unreachable' ? undefined : 'outline'} onPress={() => setAddress('')} />
        </>
      ) : (
        <>
          <Text style={styles.muted}>{t('devices.changeAddressHint')}</Text>
          <Field testID="new-address" label={t('devices.newAddress')} value={address} onChangeText={setAddress} placeholder={`192.168.1.20:${LAN_PORT}`} autoCapitalize="none" autoCorrect={false} keyboardType="url" error={problem ?? undefined} />
          <Button testID="save-address" title={t('devices.saveAddress')} loading={saving} onPress={() => void saveAddress()} />
          <Button title={t('common.cancel')} variant="ghost" disabled={saving} onPress={() => { setAddress(null); setProblem(null); }} />
        </>
      )}
      <Button title={t('devices.leave')} variant="outline" disabled={saving} onPress={onLeave} />
    </Card>
  );
}

/** Make this device the main device: on/off, its address, pairing code and QR code. */
function MainDeviceCard({ mayManage }: { mayManage: boolean }) {
  const { t } = useTranslation();
  const host = useHostSettings();
  const tcp = hasTcp();
  const lan = useSyncExternalStore(tcp ? lanHost().subscribeLanHost : idleSubscribe, () => (tcp ? lanHost().getLanHostState() : stopped));
  const [ip, setIp] = useState<string | null>(null);

  useEffect(() => {
    if (!host.enabled) return;
    let live = true;
    const read = () =>
      void Network.getIpAddressAsync().then(
        (a) => live && setIp(a && a !== '0.0.0.0' ? a : null),
        () => live && setIp(null),
      );
    read();
    const h = setInterval(read, 10_000); // the router may give the device another address
    return () => {
      live = false;
      clearInterval(h);
    };
  }, [host.enabled]);

  const newCode = () => newPairingCode(Crypto.getRandomBytes(16));
  function toggle(on: boolean) {
    if (!on) {
      Alert.alert(t('devices.stopTitle'), t('devices.stopText'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('devices.stop'), style: 'destructive', onPress: () => saveHostSettings({ ...host, enabled: false }) },
      ]);
      return;
    }
    saveHostSettings({ enabled: true, code: host.code || newCode() });
  }
  function changeCode() {
    Alert.alert(t('devices.newCodeTitle'), t('devices.newCodeText'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('devices.newCode'), style: 'destructive', onPress: () => saveHostSettings({ ...host, code: newCode() }) },
    ]);
  }

  const url = ip ? `http://${ip}:${LAN_PORT}` : null;
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text style={styles.heading}>{t('devices.mainTitle')}</Text>
          <Text style={styles.muted}>{t('devices.mainHint')}</Text>
        </View>
        <Switch value={host.enabled} disabled={!mayManage || !tcp} onValueChange={toggle} trackColor={{ true: colors.brandFrom }} />
      </View>
      {!tcp ? <Text style={styles.warn}>{t('devices.needsApp')}</Text> : !mayManage ? <Text style={styles.muted}>{t('devices.ownerOnly')}</Text> : null}

      {host.enabled && tcp ? (
        <>
          {lan.error ? <Text style={styles.warn}>{t('devices.hostError', { error: lan.error })}</Text> : null}
          {!url ? <Text style={styles.warn}>{t('devices.noWifi')}</Text> : null}
          {url && lan.running ? (
            <View style={styles.pair}>
              <Text style={styles.muted}>{t('devices.scanThis')}</Text>
              <QrCode value={pairingLink({ url, code: host.code })} />
              <View style={styles.info}>
                <Text style={styles.muted}>{t('devices.address')}</Text>
                <Text style={styles.big}>{`${ip}:${LAN_PORT}`}</Text>
                <Text style={styles.muted}>{t('devices.code')}</Text>
                <Text style={styles.big}>{formatCode(host.code)}</Text>
              </View>
              <Text style={styles.muted}>{t('devices.served', { count: lan.served })}</Text>
            </View>
          ) : null}
          <Text style={styles.muted}>{t('devices.keepOn')}</Text>
          {mayManage ? <Button title={t('devices.newCode')} variant="ghost" size="sm" onPress={changeCode} /> : null}
        </>
      ) : null}
    </Card>
  );
}

/** Backup of this device's data (a file to keep on Drive, Telegram, a computer...) and restoring one. */
function BackupCard({ mayManage }: { mayManage: boolean }) {
  const { t } = useTranslation();
  const { api, switchConnection } = useSession();
  const { engine } = useOffline();
  const [busy, setBusy] = useState<'save' | 'restore' | null>(null);
  /** A new device (no store yet) may restore without signing in; a set-up one needs the owner. */
  const [blank, setBlank] = useState(false);
  useEffect(() => {
    if (mayManage) return;
    let live = true;
    api.call<{ result?: boolean }>('GET', '/api/user/has-user').then(
      (r) => live && setBlank(r.result === false),
      () => live && setBlank(false),
    );
    return () => {
      live = false;
    };
  }, [mayManage, api]);

  async function save() {
    setBusy('save');
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when used: phone-only native code, kept out of tests and the web
      const uri = await (require('@/local/phone') as typeof import('@/local/phone')).exportPhoneBackup();
      if (!(await Sharing.isAvailableAsync())) throw new Error(t('devices.noShare'));
      await Sharing.shareAsync(uri, { mimeType: 'application/octet-stream', dialogTitle: t('devices.backupSave') });
    } catch (e) {
      Alert.alert(t('devices.backupFailed'), e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(null);
    }
  }

  async function restore() {
    const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: '*/*' });
    if (picked.canceled || !picked.assets[0]) return;
    const uri = picked.assets[0].uri;
    Alert.alert(t('devices.restoreTitle'), t('devices.restoreText', { name: picked.assets[0].name }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('devices.restore'),
        style: 'destructive',
        onPress: () =>
          void (async () => {
            setBusy('restore');
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when used: phone-only native code, kept out of tests and the web
            const phone = require('@/local/phone') as typeof import('@/local/phone');
            try {
              await phone.restorePhoneBackup(uri);
              // the signed-in staff member and the saved copies belong to the old data
              await switchConnection({ kind: 'own' });
              await engine.refresh();
              Alert.alert(t('devices.restored'));
              router.replace('/');
            } catch (e) {
              Alert.alert(t('devices.restoreFailed'), e instanceof phone.NotABackupError ? t('devices.notABackup') : e instanceof Error ? e.message : undefined);
            } finally {
              setBusy(null);
            }
          })(),
      },
    ]);
  }

  return (
    <Card style={styles.card}>
      <Text style={styles.heading}>{t('devices.backupTitle')}</Text>
      <Text style={styles.muted}>{t('devices.backupHint')}</Text>
      {mayManage ? <Button title={t('devices.backupSave')} variant="outline" loading={busy === 'save'} disabled={!!busy} onPress={() => void save()} /> : null}
      {mayManage || blank ? <Button title={t('devices.restoreButton')} variant="outline" loading={busy === 'restore'} disabled={!!busy} onPress={() => void restore()} /> : null}
      {!mayManage && !blank ? <Text style={styles.muted}>{t('devices.ownerOnly')}</Text> : null}
    </Card>
  );
}

/** Connect to a main device: scan its QR code, or type its address and pairing code. */
function ConnectCard({ initial, current, onChangeAddress, onConnect }: { initial: Pairing | null; current: Pairing | null; onChangeAddress: (address: string) => Promise<AddressChange>; onConnect: (p: Pairing) => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [address, setAddress] = useState(initial?.url.replace(/^http:\/\//, '') ?? '');
  const [code, setCode] = useState(initial?.code ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  const tryConnect = useCallback(
    async (p: Pairing | null) => {
      setProblem(null);
      if (!p) {
        setProblem(t('devices.badPairing'));
        return;
      }
      if (current && current.url === p.url && current.code === p.code) {
        setProblem(t('devices.alreadyConnected'));
        return;
      }
      setBusy(true);
      if (current && isSameMainDevice(current, p)) {
        // the main device this one already uses, at a new address: not a switch, so nothing is cleared
        try {
          const moved = await onChangeAddress(p.url);
          if (moved !== 'ok') setProblem(t(ADDRESS_PROBLEM[moved]));
        } catch (e) {
          setProblem(e instanceof Error ? e.message : String(e));
        } finally {
          setBusy(false);
        }
        return;
      }
      const r = await checkMainDevice(p);
      setBusy(false);
      if (r === 'ok') onConnect(p);
      else setProblem(t(r === 'wrongCode' ? 'devices.wrongCode' : 'devices.unreachableMain'));
    },
    [current, onChangeAddress, onConnect, t],
  );

  // opened from a scanned link (khpos://devices?u=…&k=…): check it straight away
  useEffect(() => {
    if (initial) void Promise.resolve(initial).then(tryConnect);
    // only for the link the screen was opened with
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function scan() {
    if (!permission?.granted && !(await requestPermission()).granted) {
      Alert.alert(t('devices.cameraNeeded'));
      return;
    }
    setScanning(true);
  }

  function scanned(data: string) {
    if (!scanning) return;
    const p = parsePairingLink(data);
    if (!p) return; // keep looking: some other code
    setScanning(false);
    setAddress(p.url.replace(/^http:\/\//, ''));
    setCode(p.code);
    void tryConnect(p);
  }

  return (
    <Card style={styles.card}>
      <Text style={styles.heading}>{t('devices.connectHeading')}</Text>
      <Text style={styles.muted}>{t('devices.connectHint')}</Text>
      <Button title={t('devices.scan')} onPress={() => void scan()} disabled={busy} />
      <Text style={styles.or}>{t('devices.orType')}</Text>
      <Field label={t('devices.address')} value={address} onChangeText={setAddress} placeholder={`192.168.1.20:${LAN_PORT}`} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      <Field label={t('devices.code')} value={code} onChangeText={setCode} placeholder="ABCD 2345" autoCapitalize="characters" autoCorrect={false} />
      {problem ? <Text style={styles.warn}>{problem}</Text> : null}
      <Button title={t('devices.connect')} variant="outline" loading={busy} onPress={() => void tryConnect(pairingFrom(address, code))} />

      <Modal visible={scanning} animationType="slide" onRequestClose={() => setScanning(false)}>
        <View style={styles.scanner}>
          <CameraView style={styles.flex} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(r) => scanned(r.data)} />
          <View style={[styles.scanFooter, { paddingBottom: insets.bottom + space.md }]}>
            <Text style={styles.scanText}>{t('devices.scanHint')}</Text>
            <Button title={t('common.cancel')} variant="outline" onPress={() => setScanning(false)} />
          </View>
        </View>
      </Modal>
    </Card>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.page },
  content: { padding: space.md, gap: space.md, paddingBottom: 64 },
  card: { padding: space.md, gap: space.sm, borderRadius: radius.lg },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  lead: { fontSize: font.small, color: colors.mutedForeground, lineHeight: 20 },
  section: { fontSize: font.small, fontWeight: '700', color: colors.mutedForeground, textTransform: 'uppercase' },
  heading: { fontSize: font.body, fontWeight: '700', color: colors.foreground },
  body: { fontSize: font.body, color: colors.foreground, lineHeight: 22 },
  muted: { fontSize: font.small, color: colors.mutedForeground, lineHeight: 20 },
  warn: { fontSize: font.small, color: colors.destructive, lineHeight: 20 },
  status: { fontSize: font.small, fontWeight: '700' },
  info: { backgroundColor: colors.muted, borderRadius: radius.md, padding: space.sm, gap: 2, alignSelf: 'stretch' },
  mono: { fontSize: font.small, color: colors.foreground, fontFamily: 'monospace' },
  big: { fontSize: font.title, fontWeight: '700', color: colors.foreground, letterSpacing: 1 },
  pair: { alignItems: 'center', gap: space.sm },
  or: { fontSize: font.small, color: colors.mutedForeground, textAlign: 'center' },
  scanner: { flex: 1, backgroundColor: '#000' },
  scanFooter: { padding: space.md, gap: space.sm, backgroundColor: colors.card },
  scanText: { fontSize: font.body, color: colors.foreground, textAlign: 'center' },
});
