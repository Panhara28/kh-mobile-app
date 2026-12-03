import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Dimensions, Keyboard, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedKeyboard, useAnimatedReaction, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

/**
 * Makes room for the on-screen keyboard: the view's bottom padding grows by exactly the part of it
 * the keyboard covers, so a form (and its Save button) stays above the keyboard. Use it where
 * KeyboardAvoidingView was used.
 *
 * Why not KeyboardAvoidingView: Android draws edge to edge, so the window is no longer resized when
 * the keyboard opens, and KeyboardAvoidingView only moved things on iPhone. Here the keyboard height
 * is followed frame by frame on the UI thread (Reanimated), on Android and iPhone alike, and only the
 * part that overlaps this view counts: a view that doesn't reach the bottom of the screen, or a
 * window Android did resize (some pop-ups), gets no more room than it needs.
 */
export function KeyboardView({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const keyboard = useAnimatedKeyboard({ isStatusBarTranslucentAndroid: true, isNavigationBarTranslucentAndroid: true });
  /** Space between this view's bottom and the bottom of the screen. */
  const below = useSharedValue(0);
  /** Keyboard height from React Native's events, for windows the frame-by-frame value doesn't reach. */
  const fromEvents = useSharedValue(0);
  /** Whether the frame-by-frame value has ever moved here (then it is the one to trust). */
  const live = useSharedValue(false);

  useAnimatedReaction(
    () => keyboard.height.value,
    (h) => {
      if (h > 0 && !live.value) live.set(true);
    },
  );

  const measure = () => {
    ref.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
      below.set(Math.max(0, Dimensions.get('screen').height - (y + h)));
    });
  };

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      fromEvents.set(e.endCoordinates.height);
      measure();
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      fromEvents.set(0);
      measure();
    });
    return () => {
      show.remove();
      hide.remove();
    };
    // measure reads the ref only; the shared values never change identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pad = useAnimatedStyle(() => {
    const height = live.value ? keyboard.height.value : fromEvents.value;
    return { paddingBottom: Math.max(0, height - below.value) };
  });

  return (
    <Animated.View ref={ref} style={[style, pad]} onLayout={measure}>
      {children}
    </Animated.View>
  );
}
