import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useConnection, useHostSettings } from '@/lib/connection';
import { hasTcp } from '@/local/printing/tcp';

const KEEP_AWAKE_TAG = 'kh-pos-main-device';

/**
 * Runs the main device (local/lan-host.ts) while this device keeps the data and is set as the shop's main device: the
 * other devices are answered for as long as the app is open, so the screen is kept on. Back from the background, it
 * is started again if the system closed it. Draws nothing.
 */
export function MainDeviceRunner() {
  const connection = useConnection();
  const host = useHostSettings();
  const active = connection.kind === 'own' && host.enabled && !!host.code && hasTcp();

  useEffect(() => {
    if (!active) return;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when used: phone-only native code, kept out of tests and the web
    const lan = require('@/local/lan-host') as typeof import('@/local/lan-host');
    lan.startLanHost(host.code);
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && !lan.getLanHostState().running) lan.startLanHost(host.code);
    });
    return () => {
      sub.remove();
      lan.stopLanHost();
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
    };
  }, [active, host.code]);

  return null;
}
