import { router, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Extrapolation,
  FadeIn,
  FadeOut,
  interpolate,
  LinearTransition,
  useAnimatedKeyboard,
  useAnimatedStyle,
  type AnimatedKeyboardInfo,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { Eye, EyeOff, LockKeyhole, UserRound } from 'lucide-react-native';
import { isLanguage, type Language } from '@/i18n';
import { useConnection } from '@/lib/connection';
import { useSession } from '@/lib/session';
import { AuthInput, BrandBackdrop, LanguageSwitch, OutlineButton, PrimaryButton } from '@/ui/auth-kit';
import { errorKind } from '@/ui/states';
import { Text, TextInput } from '@/ui/text';
import { colors } from '@/ui/theme';

/** The web app's brand gradient (globals.css --brand-from / --brand-to). */
const BRAND_GRADIENT = `linear-gradient(160deg, ${colors.brandFrom} 0%, ${colors.brandTo} 100%)`;
/** Plain, short layout change, so the form moves up evenly when parts of it hide. */
const GLIDE = LinearTransition.duration(200);
/** How far the keyboard has risen when the big brand is fully tucked away. */
const COLLAPSE_AT = 220;
const BRAND_TEXT_HEIGHT = 44;
/** The BongIT mark cropped to what shows (the full image is mostly faint pattern around a small mark). */
const LOGO = require('../../assets/brand/bongit-mark-white-cropped.png');
/** Width / height of the cropped mark. */
const LOGO_RATIO = 745 / 852;

/**
 * Staff login, built like a native sign-in screen.
 *
 * Phone: the BongIT brand on the blue gradient and a white sheet at the bottom. Tablet (shortest
 * side 600 or more): the brand above a floating card in the middle of the screen.
 *
 * The keyboard is followed frame by frame (Reanimated's keyboard height, which works on Android's
 * edge-to-edge screens where the window is no longer resized): the form rides up on top of it,
 * the big logo tucks away into a small one in the top bar, and while a field is focused only the
 * form shows (Google, the divider and the footer fade out). A wrong login buzzes the phone.
 * Signs in through kh-pos /api/auth/login.
 */
export default function Login() {
  const { t, i18n } = useTranslation();
  const { login, api } = useSession();
  const connection = useConnection();

  // Like the web: a kh-pos with no users yet (new, or all its data wiped) opens on Register.
  // Unreachable: stay here (staff who signed in on this phone before can log in offline).
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      api.call<{ result?: boolean }>('GET', '/api/user/has-user').then(
        (r) => {
          if (!cancelled && r.result === false) router.replace('/register');
        },
        () => undefined,
      );
      return () => {
        cancelled = true;
      };
    }, [api]),
  );

  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const tablet = Math.min(width, height) >= 600;
  const language: Language = isLanguage(i18n.language) ? i18n.language : 'km';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ username?: string; password?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usernameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<ComponentRef<typeof Animated.ScrollView>>(null);

  // "Focused" mode: only the form shows. Moving from one field to the next blurs then focuses, so
  // leaving the mode waits a moment to avoid a flicker.
  const [focused, setFocused] = useState(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onFieldFocus = () => {
    clearTimeout(blurTimer.current);
    setFocused(true);
  };
  const onFieldBlur = () => {
    clearTimeout(blurTimer.current);
    blurTimer.current = setTimeout(() => setFocused(false), 120);
  };
  useEffect(() => {
    // Android's back button closes the keyboard but leaves the field focused: blur it too.
    const sub = Keyboard.addListener('keyboardDidHide', () => {
      usernameRef.current?.blur();
      passwordRef.current?.blur();
    });
    return () => {
      sub.remove();
      clearTimeout(blurTimer.current);
    };
  }, []);

  // Keyboard, followed on the UI thread.
  const keyboard = useAnimatedKeyboard({ isStatusBarTranslucentAndroid: true, isNavigationBarTranslucentAndroid: true });
  const progress = (h: number) => {
    'worklet';
    return interpolate(h, [0, COLLAPSE_AT], [0, 1], Extrapolation.CLAMP);
  };
  // Tablet: the whole screen gets shorter by the keyboard, so the card stays centred above it.
  const tabletLift = useAnimatedStyle(() => ({ paddingBottom: Math.max(keyboard.height.value, insets.bottom + 24) }));
  // Phone: the sheet runs to the bottom edge, its padding covering the home bar until the keyboard takes over.
  const sheetPad = useAnimatedStyle(() => ({
    paddingBottom: interpolate(keyboard.height.value, [0, 80], [insets.bottom + 24, 20], Extrapolation.CLAMP),
  }));
  const logoSize = tablet ? 150 : 128;
  const bigLogo = useAnimatedStyle(() => {
    const p = progress(keyboard.height.value);
    return { width: logoSize * LOGO_RATIO * (1 - p), height: logoSize * (1 - p), opacity: 1 - p };
  });
  const bigText = useAnimatedStyle(() => {
    const p = progress(keyboard.height.value);
    return { height: BRAND_TEXT_HEIGHT * (1 - p), opacity: 1 - p * 1.4, transform: [{ scale: 1 - p * 0.25 }] };
  });
  const heroPad = useAnimatedStyle(() => ({
    paddingVertical: interpolate(keyboard.height.value, [0, COLLAPSE_AT], [tablet ? 32 : 20, 0], Extrapolation.CLAMP),
  }));
  const miniBrand = useAnimatedStyle(() => {
    const p = interpolate(keyboard.height.value, [COLLAPSE_AT * 0.5, COLLAPSE_AT], [0, 1], Extrapolation.CLAMP);
    return { opacity: p, transform: [{ translateY: (1 - p) * 8 }] };
  });

  // Wrong login: a short buzz.
  function reject() {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
  }

  async function submit() {
    if (busy) return;
    const next = {
      username: username.trim() ? undefined : t('login.usernameRequired'),
      password: password ? undefined : t('login.passwordRequired'),
    };
    setErrors(next);
    setFailure(null);
    if (next.username || next.password) {
      reject();
      (next.username ? usernameRef : passwordRef).current?.focus();
      return;
    }

    setBusy(true);
    Keyboard.dismiss();
    try {
      // On success the session switches to the first screen.
      await login(username.trim(), password);
    } catch (e) {
      setFailure(t(`errors.${errorKind(e)}`));
      setBusy(false);
      reject();
    }
  }

  function google() {
    // Google sign-in needs the Google Cloud client ids and a kh-pos-v2 route (see docs/DECISIONS.md).
    setFailure(t('login.googleNotReady'));
  }

  const form = (
    <>
      <Animated.View layout={GLIDE} style={styles.heading}>
        <Text style={styles.title}>{t('login.welcome')}</Text>
        {focused ? null : (
          <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)}>
            <Text style={styles.subtitle}>{t('login.description')}</Text>
          </Animated.View>
        )}
      </Animated.View>

      {focused ? null : (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} layout={GLIDE} style={styles.block}>
          <OutlineButton testID="login-google" label={t('login.google')} icon={<GoogleMark />} onPress={google} />
          <View style={styles.or}>
            <View style={styles.orLine} />
            <Text style={styles.orText}>{t('login.or')}</Text>
            <View style={styles.orLine} />
          </View>
        </Animated.View>
      )}

      <Animated.View layout={GLIDE} style={styles.block}>
        <AuthInput
          ref={usernameRef}
          testID="login-username"
          icon={UserRound}
          label={t('login.username')}
          placeholder={t('login.usernamePlaceholder')}
          value={username}
          onChangeText={(v) => {
            setUsername(v);
            if (errors.username) setErrors((e) => ({ ...e, username: undefined }));
          }}
          error={errors.username}
          onFocus={onFieldFocus}
          onBlur={onFieldBlur}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          returnKeyType="next"
          onSubmitEditing={() => passwordRef.current?.focus()}
          submitBehavior="submit"
        />
        <AuthInput
          ref={passwordRef}
          testID="login-password"
          icon={LockKeyhole}
          label={t('login.password')}
          placeholder={t('login.passwordPlaceholder')}
          value={password}
          onChangeText={(v) => {
            setPassword(v);
            if (errors.password) setErrors((e) => ({ ...e, password: undefined }));
          }}
          error={errors.password}
          onFocus={onFieldFocus}
          onBlur={onFieldBlur}
          secureTextEntry={!showPassword}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          right={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={showPassword ? t('login.hidePassword') : t('login.showPassword')}
              onPress={() => setShowPassword((s) => !s)}
              hitSlop={8}
              style={styles.eye}
            >
              {showPassword ? <EyeOff size={20} color="#7b8293" /> : <Eye size={20} color="#7b8293" />}
            </Pressable>
          }
        />

        {failure ? (
          <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} style={styles.failure} accessibilityRole="alert">
            <Text style={styles.failureText}>{failure}</Text>
          </Animated.View>
        ) : null}

        <View style={styles.submitGap}>
          <PrimaryButton testID="login-submit" label={t('login.submit')} busy={busy} onPress={() => void submit()} />
        </View>
      </Animated.View>

      {focused ? null : (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} layout={GLIDE} style={styles.footer}>
          <Pressable onPress={() => router.push('/register')} accessibilityRole="link" hitSlop={8}>
            <Text style={styles.register}>
              {t('login.newStore')} <Text style={styles.registerLink}>{t('login.register')}</Text>
            </Text>
          </Pressable>
          <Pressable testID="login-devices" onPress={() => router.push('/devices')} accessibilityRole="link" hitSlop={8}>
            <Text style={styles.register}>
              {connection.kind === 'main' ? t('login.onMainDevice') : t('login.otherDevice')} <Text style={styles.registerLink}>{t('login.devices')}</Text>
            </Text>
          </Pressable>
          <Text style={styles.powered}>
            Powered by <Text style={styles.poweredStrong}>BongIT</Text>
          </Text>
        </Animated.View>
      )}
    </>
  );

  return (
    <View style={styles.page}>
      <StatusBar style="light" />
      <BrandBackdrop />

      <Animated.View style={[styles.flex, { paddingTop: insets.top }, tablet && tabletLift]}>
        <View style={[styles.topBar, { paddingLeft: insets.left + 20, paddingRight: insets.right + 20 }]}>
          {/* the brand, small, once the keyboard has pushed the big one away */}
          <Animated.View style={[styles.miniBrand, miniBrand]} pointerEvents="none">
            <Animated.Image source={LOGO} style={styles.miniLogo} resizeMode="contain" />
            <Text style={styles.miniText}>Point Of Sale</Text>
          </Animated.View>
          <LanguageSwitch
            options={[
              { value: 'km', label: 'ខ្មែរ' },
              { value: 'en', label: 'EN' },
            ]}
            value={language}
            onChange={(l) => void i18n.changeLanguage(l)}
          />
        </View>

        <Animated.ScrollView
          ref={scrollRef}
          style={styles.flex}
          contentContainerStyle={[styles.scroll, tablet && styles.scrollTablet]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          bounces={false}
          showsVerticalScrollIndicator={false}
          // While typing, keep the bottom of the form (the Login button) in view as the space shrinks.
          onLayout={() => {
            if (focused) scrollRef.current?.scrollToEnd({ animated: false });
          }}
        >
          <Animated.View style={[styles.hero, tablet && styles.heroTablet, heroPad]}>
            <Animated.Image source={LOGO} style={bigLogo} resizeMode="contain" accessibilityLabel="BongIT" />
            <Animated.View style={[styles.bigTextBox, bigText]}>
              <Text style={styles.product}>Point Of Sale</Text>
            </Animated.View>
          </Animated.View>

          {tablet ? (
            <Animated.View layout={GLIDE} style={styles.card}>
              {form}
            </Animated.View>
          ) : (
            <Animated.View
              layout={GLIDE}
              style={[styles.sheet, { paddingLeft: insets.left + 24, paddingRight: insets.right + 24 }, sheetPad]}
            >
              <View style={styles.grabber} />
              <View style={styles.sheetBody}>{form}</View>
            </Animated.View>
          )}
        </Animated.ScrollView>

        {/* Phone: the sheet rides on top of the keyboard. */}
        {tablet ? null : <KeyboardSpacer keyboard={keyboard} />}
      </Animated.View>
    </View>
  );
}

/** White space under the phone sheet, exactly as tall as the keyboard, frame by frame. */
function KeyboardSpacer({ keyboard }: { keyboard: AnimatedKeyboardInfo }) {
  const style = useAnimatedStyle(() => ({ height: keyboard.height.value }));
  return <Animated.View style={[styles.spacer, style]} />;
}

/** Google's multicolour "G". */
function GoogleMark() {
  return (
    <Svg width={20} height={20} viewBox="0 0 48 48" accessibilityElementsHidden importantForAccessibility="no">
      <Path
        fill="#FFC107"
        d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"
      />
      <Path
        fill="#FF3D00"
        d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"
      />
      <Path
        fill="#4CAF50"
        d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"
      />
      <Path
        fill="#1976D2"
        d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.brandFrom, experimental_backgroundImage: BRAND_GRADIENT },
  flex: { flex: 1 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, paddingBottom: 8 },
  miniBrand: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  miniLogo: { width: 64 * LOGO_RATIO, height: 64 },
  miniText: { fontSize: 24, fontWeight: '800', color: '#fff', letterSpacing: 0.3 },

  scroll: { flexGrow: 1, justifyContent: 'flex-end' },
  scrollTablet: { justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 },

  hero: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  heroTablet: { flexGrow: 0, width: '100%' },
  bigTextBox: { overflow: 'hidden', justifyContent: 'center' },
  product: { fontSize: 30, fontWeight: '800', color: '#fff', letterSpacing: 0.4, textAlign: 'center' },

  sheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    paddingTop: 10,
    boxShadow: '0px -8px 30px rgba(3, 20, 70, 0.18)',
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: '#e3e6ee', marginBottom: 18 },
  sheetBody: { gap: 20, width: '100%', maxWidth: 520, alignSelf: 'center' },
  spacer: { backgroundColor: '#fff' },

  card: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: '#fff',
    borderRadius: 28,
    padding: 32,
    gap: 22,
    boxShadow: '0px 30px 60px rgba(3, 20, 70, 0.28)',
  },

  heading: { gap: 6 },
  title: { fontSize: 26, fontWeight: '800', color: colors.foreground, lineHeight: 34 },
  subtitle: { fontSize: 14, color: '#6b7183', lineHeight: 21 },

  block: { gap: 18 },
  or: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  orLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: '#d9dde6' },
  orText: { fontSize: 12, color: '#8a90a0', textTransform: 'uppercase', letterSpacing: 1 },

  eye: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  failure: {
    backgroundColor: '#fef2f2',
    borderColor: '#fecaca',
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  failureText: { color: colors.destructive, fontSize: 13.5, lineHeight: 20 },
  submitGap: { marginTop: 4 },

  footer: { gap: 10, alignItems: 'center', paddingTop: 2 },
  register: { textAlign: 'center', fontSize: 14, color: '#6b7183' },
  registerLink: { fontWeight: '700', color: colors.brandFrom },
  powered: { textAlign: 'center', fontSize: 12, color: '#9aa1b2' },
  poweredStrong: { fontWeight: '700', color: colors.brandFrom },
});
