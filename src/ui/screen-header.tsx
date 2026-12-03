import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/ui/text';
import { OnBrand } from './components';
import { SyncBadge } from './sync-status';
import { colors, font, radius, space } from './theme';

export const BRAND_GRADIENT = `linear-gradient(160deg, ${colors.brandFrom} 0%, ${colors.brandTo} 100%)`;

/**
 * The blue gradient bar every screen starts with. Screens sit in a SafeAreaView with the top edge, so
 * the bar reaches up under the status bar (negative margin) and the gradient fills it too.
 */
export function HeaderBar({ children, style }: { children: ReactNode; style?: ComponentProps<typeof Animated.View>['style'] }) {
  const insets = useSafeAreaInsets();
  return (
    <OnBrand.Provider value>
      <Animated.View style={[styles.bar, { marginTop: -insets.top, paddingTop: insets.top + space.sm }, style]}>{children}</Animated.View>
    </OnBrand.Provider>
  );
}

/** How far the list scrolls before the header is fully compact. */
const COLLAPSE = 48;

/**
 * For a screen whose list should shrink the header as it scrolls (like Home): pass `scrollY` to
 * ScreenHeader and `onScroll` (with scrollEventThrottle 16) to an Animated.FlatList / ScrollView.
 */
export function useCollapsingHeader() {
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });
  return { scrollY, onScroll };
}

/** Round white-on-blue back button. */
export function BackButton({ onPress }: { onPress?: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('common.back')}
      hitSlop={6}
      onPress={onPress ?? (() => (router.canGoBack() ? router.back() : router.replace('/more')))}
      style={({ pressed }) => [styles.back, pressed && styles.pressed]}
    >
      <ChevronLeft size={22} color="#fff" strokeWidth={2.4} />
    </Pressable>
  );
}

/**
 * The top bar of a module screen: back, title, extra buttons, and the Online/Offline pill. Given the
 * list's `scrollY` (useCollapsingHeader), it shrinks into a compact version of itself as the list
 * scrolls - the same content, smaller - and a shadow shows the list passing under it.
 */
export function ScreenHeader({
  title,
  right,
  onBack,
  subtitle,
  scrollY,
}: {
  title: string;
  right?: ReactNode;
  onBack?: () => void;
  subtitle?: string | null;
  scrollY?: SharedValue<number>;
}) {
  const still = useSharedValue(0);
  const y = scrollY ?? still;
  const p = (from: number, to: number) => {
    'worklet';
    return interpolate(y.value, [0, COLLAPSE], [from, to], Extrapolation.CLAMP);
  };
  const barStyle = useAnimatedStyle(() => ({
    paddingBottom: p(space.md, space.sm),
    boxShadow: `0px 4px 12px rgba(11, 67, 199, ${p(0, 0.25)})`,
  }));
  const rowStyle = useAnimatedStyle(() => ({ minHeight: p(44, 36) }));
  const backStyle = useAnimatedStyle(() => ({ transform: [{ scale: p(1, 0.85) }] }));
  const titleStyle = useAnimatedStyle(() => ({ transform: [{ scale: p(1, 0.9) }] }));
  const subtitleStyle = useAnimatedStyle(() => ({ opacity: p(1, 0), maxHeight: p(18, 0) }));
  return (
    <HeaderBar style={barStyle}>
      <Animated.View style={[styles.row, rowStyle]}>
        <Animated.View style={[styles.fromLeft, backStyle]}>
          <BackButton onPress={onBack} />
        </Animated.View>
        <Animated.View style={[styles.titles, styles.fromLeft, titleStyle]}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Animated.View style={subtitleStyle}>
              <Text style={styles.subtitle} numberOfLines={1}>
                {subtitle}
              </Text>
            </Animated.View>
          ) : null}
        </Animated.View>
        {right}
        <SyncBadge />
      </Animated.View>
    </HeaderBar>
  );
}

const styles = StyleSheet.create({
  bar: {
    paddingHorizontal: space.md,
    paddingBottom: space.md,
    backgroundColor: colors.brandFrom,
    experimental_backgroundImage: BRAND_GRADIENT,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  back: { width: 38, height: 38, borderRadius: radius.full, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  titles: { flex: 1, minWidth: 0 },
  fromLeft: { transformOrigin: 'left center' },
  title: { fontSize: font.title, fontWeight: '800', color: '#fff' },
  subtitle: { fontSize: 12, color: 'rgba(255,255,255,0.8)', marginTop: 1 },
});
