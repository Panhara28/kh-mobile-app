import { useEffect, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type TextInputProps, type ViewStyle } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import type { LucideIcon } from 'lucide-react-native';
import { Text, TextInput } from '@/ui/text';
import { colors, font } from '@/ui/theme';

/**
 * Pieces of the sign-in screens (login, register): a filled input with an icon that lights up when
 * focused, a primary button that presses in, a frosted language switch for the blue background,
 * and the soft circles behind it. Motion is kept to plain, short fades and colour changes.
 */

const FIELD_BG = '#f4f6fb';

export function AuthInput({
  label,
  icon: Icon,
  error,
  right,
  onFocus,
  onBlur,
  ref,
  ...input
}: TextInputProps & {
  label: string;
  icon: LucideIcon;
  error?: string;
  right?: ReactNode;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}) {
  const [focused, setFocused] = useState(false);
  const focus = useSharedValue(0);
  const invalid = !!error;

  useEffect(() => {
    focus.set(withTiming(focused ? 1 : 0, { duration: 180 }));
  }, [focused, focus]);

  const frame = useAnimatedStyle(() => ({
    borderColor: invalid ? colors.destructive : interpolateColor(focus.value, [0, 1], [FIELD_BG, colors.brandFrom]),
    backgroundColor: interpolateColor(focus.value, [0, 1], [FIELD_BG, '#ffffff']),
    boxShadow: `0px 0px 0px ${focus.value * 4}px rgba(11, 67, 199, ${invalid ? 0 : 0.12})`,
  }));

  const tint = invalid ? colors.destructive : focused ? colors.brandFrom : '#9aa1b2';

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Animated.View style={[styles.inputFrame, frame]}>
        <Icon size={20} color={tint} strokeWidth={2} />
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor="#a1a7b6"
          selectionColor={colors.brandFrom}
          cursorColor={colors.brandFrom}
          {...input}
          style={styles.input}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
        />
        {right}
      </Animated.View>
      {error ? (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)}>
          <Text style={styles.error}>{error}</Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

/** Brand-gradient button; it dims a little while pressed. */
export function PrimaryButton({
  label,
  onPress,
  busy,
  testID,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.primary, (busy || pressed) && styles.primaryBusy]}
    >
      {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{label}</Text>}
    </Pressable>
  );
}

/** White outlined button, for "Continue with Google". */
export function OutlineButton({
  label,
  icon,
  onPress,
  testID,
}: {
  label: string;
  icon?: ReactNode;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.outline, pressed && styles.outlinePressed]}
    >
      {icon}
      <Text style={styles.outlineText}>{label}</Text>
    </Pressable>
  );
}

const SWITCH_ITEM = 52;

/** Two-option switch on the blue background, with a white thumb that slides to the chosen side. */
export function LanguageSwitch<T extends string>({
  options,
  value,
  onChange,
}: {
  options: [{ value: T; label: string }, { value: T; label: string }];
  value: T;
  onChange: (value: T) => void;
}) {
  const index = options[1].value === value ? 1 : 0;
  const x = useSharedValue(index * SWITCH_ITEM);
  useEffect(() => {
    x.set(withTiming(index * SWITCH_ITEM, { duration: 180 }));
  }, [index, x]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <View style={styles.switch} accessibilityRole="radiogroup">
      <Animated.View style={[styles.switchThumb, thumb]} />
      {options.map((o, i) => (
        <Pressable
          key={o.value}
          accessibilityRole="radio"
          accessibilityState={{ selected: i === index }}
          onPress={() => onChange(o.value)}
          hitSlop={6}
          style={styles.switchItem}
        >
          <Text style={[styles.switchText, i === index && styles.switchTextOn]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Soft light circles on the brand gradient, for depth. */
export function BrandBackdrop() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <View style={[styles.circle, circle(360, -120, undefined, -140, 0.09)]} />
      <View style={[styles.circle, circle(240, undefined, 260, -110, 0.06)]} />
      <View style={[styles.circle, circle(140, 180, undefined, 40, 0.05)]} />
    </View>
  );
}

function circle(size: number, top: number | undefined, bottom: number | undefined, side: number, alpha: number): ViewStyle {
  return {
    width: size,
    height: size,
    borderRadius: size / 2,
    top,
    bottom,
    ...(side < 0 ? { right: side } : { left: side }),
    backgroundColor: `rgba(255,255,255,${alpha})`,
  };
}

const styles = StyleSheet.create({
  field: { gap: 8 },
  label: { fontSize: 13, fontWeight: '600', color: '#3f4554', letterSpacing: 0.2 },
  inputFrame: {
    height: 56,
    borderRadius: 16,
    borderWidth: 1.5,
    paddingLeft: 16,
    paddingRight: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  input: { flex: 1, height: '100%', fontSize: font.body, color: colors.foreground, paddingVertical: 0 },
  error: { fontSize: 13, color: colors.destructive, marginLeft: 4 },

  primary: {
    height: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.brandFrom,
    experimental_backgroundImage: `linear-gradient(90deg, ${colors.brandFrom} 0%, ${colors.brandTo} 100%)`,
    boxShadow: '0px 10px 20px rgba(11, 67, 199, 0.28)',
  },
  primaryBusy: { opacity: 0.85 },
  primaryText: { fontSize: 16, fontWeight: '700', color: '#fff', letterSpacing: 0.3 },

  outline: {
    height: 54,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e3e6ee',
    backgroundColor: '#fff',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  outlinePressed: { backgroundColor: '#f4f6fb' },
  outlineText: { fontSize: font.body, fontWeight: '600', color: colors.foreground },

  switch: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  switchThumb: {
    position: 'absolute',
    top: 3,
    left: 3,
    width: SWITCH_ITEM,
    bottom: 3,
    borderRadius: 999,
    backgroundColor: '#fff',
    boxShadow: '0px 2px 6px rgba(0, 0, 0, 0.15)',
  },
  switchItem: { width: SWITCH_ITEM, height: 32, alignItems: 'center', justifyContent: 'center' },
  switchText: { fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.9)' },
  switchTextOn: { color: colors.brandFrom },

  circle: { position: 'absolute' },
});
