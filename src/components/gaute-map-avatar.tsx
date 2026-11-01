import { memo } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import {
  COMPANION_MODES,
  COMPANION_ATLAS_FRAME,
  COMPANION_ATLAS_FRAME_HEIGHT,
  COMPANION_ATLAS_GUTTER,
  COMPANION_ATLAS_STRIDE,
  COMPANION_ATLAS_ROW_STRIDE,
  COMPANION_SPRITE_SIZE,
  COMPANION_HEADROOM,
  COMPANION_FOOT_ANCHOR,
  COMPANION_MARKER_WIDTH,
  COMPANION_MARKER_HEIGHT,
  type CompanionFrame,
} from '@/lib/map-companion';

const atlasLayout = {
  position: 'absolute' as const,
  top: 0,
  left: 0,
  width: (COMPANION_SPRITE_SIZE / COMPANION_ATLAS_FRAME) * COMPANION_ATLAS_STRIDE * 8,
  height:
    (COMPANION_SPRITE_SIZE / COMPANION_ATLAS_FRAME) *
    COMPANION_ATLAS_ROW_STRIDE *
    COMPANION_MODES.length,
};
type SpriteClock = Readonly<Pick<SharedValue<number>, 'value'>>;
function atlasTransform(frame: number, row: number) {
  'worklet';
  return [
    {
      translateX:
        -((frame * COMPANION_ATLAS_STRIDE + COMPANION_ATLAS_GUTTER) * COMPANION_SPRITE_SIZE) /
        COMPANION_ATLAS_FRAME,
    },
    {
      translateY:
        -((row * COMPANION_ATLAS_ROW_STRIDE + COMPANION_ATLAS_GUTTER) * COMPANION_SPRITE_SIZE) /
        COMPANION_ATLAS_FRAME,
    },
  ];
}

/** Only the atlas transform changes on UI. The image request and React tree stay fixed. */
function AnimatedAtlas({
  frame,
  row,
  onLoad,
}: {
  frame: SpriteClock;
  row: number;
  onLoad?: () => void;
}) {
  const style = useAnimatedStyle(() => ({ transform: atlasTransform(frame.value, row) }));
  return (
    <Animated.Image
      source={require('../../assets/gaute/map-sprites.png')}
      accessible={false}
      fadeDuration={0}
      onLoad={onLoad}
      resizeMode="stretch"
      style={[atlasLayout, style]}
    />
  );
}

export const GauteSprite = memo(function GauteSprite({
  mode,
  frame,
  facing,
  spriteSize: size,
  onLoad,
}: Pick<CompanionFrame, 'mode' | 'facing' | 'spriteSize'> & {
  frame: number | SpriteClock;
  onLoad?: () => void;
}) {
  return (
    <View
      pointerEvents="none"
      style={{
        width: size,
        height: (size / COMPANION_ATLAS_FRAME) * COMPANION_ATLAS_FRAME_HEIGHT,
        flexShrink: 0,
        overflow: 'hidden',
        transform: [{ scaleX: facing }],
      }}
    >
      {/* Keep the native atlas request size stable: iOS resizes the entire image
          when its layout changes. Zoom the clipped frame with a transform. */}
      <View
        style={{
          width: COMPANION_SPRITE_SIZE,
          height: (COMPANION_SPRITE_SIZE / COMPANION_ATLAS_FRAME) * COMPANION_ATLAS_FRAME_HEIGHT,
          overflow: 'hidden',
          transformOrigin: [0, 0, 0],
          transform: [{ scale: size / COMPANION_SPRITE_SIZE }],
        }}
      >
        {typeof frame === 'number' ? (
          <Image
            source={require('../../assets/gaute/map-sprites.png')}
            accessible={false}
            fadeDuration={0}
            onLoad={onLoad}
            resizeMode="stretch"
            style={{
              ...atlasLayout,
              transform: atlasTransform(frame, COMPANION_MODES.indexOf(mode)),
            }}
          />
        ) : (
          <AnimatedAtlas frame={frame} row={COMPANION_MODES.indexOf(mode)} onLoad={onLoad} />
        )}
      </View>
    </View>
  );
});

export function GauteMapAvatar({
  frame,
  onPress,
  onPause,
  externalLift = false,
}: {
  frame: CompanionFrame;
  onPress: () => void;
  onPause?: () => void;
  externalLift?: boolean;
}) {
  const { colors } = useAppTheme();
  const { t } = useTranslation();
  const venue = frame.mode === 'inspect' || frame.mode === 'boat-inspect' ? frame.venue : undefined;
  const caption = frame.paused
    ? t('Resume exploring')
    : frame.spriteSize >= 38
      ? venue && t('How about %{bar}?', { bar: venue.name })
      : undefined;
  const label = frame.paused
    ? t('Gaute is resting. Resume exploring.')
    : venue
      ? t('Gaute is looking at %{bar}. Show this bar.', { bar: venue.name })
      : t('Gaute, your map companion');
  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      style={{ width: COMPANION_MARKER_WIDTH, height: COMPANION_MARKER_HEIGHT }}
    >
      {frame.mode === 'jump' && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: COMPANION_FOOT_ANCHOR - 3,
            left: (COMPANION_MARKER_WIDTH - frame.spriteSize * 0.45) / 2,
            width: frame.spriteSize * 0.45,
            height: 3,
            borderRadius: 99,
            backgroundColor: colors.primary,
            opacity: 0.18,
          }}
        />
      )}
      <Pressable
        testID="gaute-map-companion"
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={t(
          'Tap to greet or inspect a bar. Tap again for a glass trick. Hold to pause or resume.',
        )}
        onPress={(event) => {
          event.stopPropagation();
          onPress();
        }}
        onLongPress={
          onPause
            ? (event) => {
                event.stopPropagation();
                onPause();
              }
            : undefined
        }
        style={{
          position: 'absolute',
          top: COMPANION_HEADROOM,
          left: (COMPANION_MARKER_WIDTH - COMPANION_SPRITE_SIZE) / 2,
          width: COMPANION_SPRITE_SIZE,
          height: COMPANION_SPRITE_SIZE,
          alignItems: 'center',
          justifyContent: 'flex-end',
          transform: externalLift ? undefined : [{ translateY: -frame.lift }],
        }}
      >
        <GauteSprite
          mode={frame.mode}
          frame={frame.frame}
          facing={frame.facing}
          spriteSize={frame.spriteSize}
        />
      </Pressable>
      {!!caption && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={(event) => {
            event.stopPropagation();
            onPress();
          }}
          style={{
            position: 'absolute',
            bottom: COMPANION_MARKER_HEIGHT - COMPANION_FOOT_ANCHOR + frame.spriteSize + 8,
            width: COMPANION_MARKER_WIDTH,
            minHeight: 24,
            borderRadius: 13,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
            paddingHorizontal: 9,
            paddingVertical: 5,
          }}
        >
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              bottom: -5,
              left: COMPANION_MARKER_WIDTH / 2 + frame.facing * 9 - 4,
              width: 9,
              height: 9,
              borderBottomWidth: 1,
              borderRightWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.card,
              transform: [{ rotate: '45deg' }],
            }}
          />
          <Text
            numberOfLines={2}
            style={{ fontSize: 11, lineHeight: 14, fontWeight: '600', color: colors.foreground }}
          >
            {caption}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
