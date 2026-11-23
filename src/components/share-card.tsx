import { useRef, useState, type Ref } from 'react';
import { View, type ViewInstance } from 'react-native';
import { CARD_COLORS, CARD_SIZE, type ShareCard as Card } from '@/lib/share-card';
import { useTranslation } from '@/lib/language';
import { shareCardImage } from '@/lib/share-card-image';
import { PlanOptions } from './plan-options';
import { Button } from './ui/button';
import { Text } from './ui/text';

/**
 * The picture a person shares of their own evening or year. It uses fixed
 * brand colours so the image looks the same wherever it is posted, and ignores
 * the system text size because the image has a fixed size. The web share draws
 * the same layout on a canvas (`share-card-image.web.ts`).
 */
function ShareCardView({ card, ref }: { card: Card; ref?: Ref<ViewInstance> }) {
  const c = CARD_COLORS;
  return (
    <View
      ref={ref}
      collapsable={false}
      accessible
      accessibilityLabel={[card.heading, card.date, ...card.lines, card.toast ?? '']
        .filter(Boolean)
        .join(', ')}
      style={{ width: CARD_SIZE.width, height: CARD_SIZE.height, backgroundColor: c.background }}
      className="gap-4 rounded-2xl p-5"
    >
      <View className="flex-row items-center justify-between">
        <Text maxFontSizeMultiplier={1} style={{ color: c.accent }} className="text-lg font-bold">
          Gaute
        </Text>
        <Text
          maxFontSizeMultiplier={1}
          style={{ color: c.muted }}
          className="text-xs"
          numberOfLines={1}
        >
          {card.date}
        </Text>
      </View>
      <Text
        maxFontSizeMultiplier={1}
        style={{ color: c.foreground }}
        className="text-2xl font-bold"
        numberOfLines={2}
      >
        {card.heading}
      </Text>
      {card.record ? (
        <View
          style={{ backgroundColor: c.accent }}
          className="max-w-full self-start rounded-xl px-3 py-1"
        >
          <Text
            maxFontSizeMultiplier={1}
            style={{ color: c.accentForeground }}
            className="text-xs font-semibold"
            numberOfLines={2}
          >
            ★ {card.record}
          </Text>
        </View>
      ) : null}
      <View className="flex-1 overflow-hidden">
        {card.lines.map((name, index) => (
          <View key={index} className="flex-row gap-3">
            <View className="w-3 items-center">
              <View
                style={{ backgroundColor: c.foreground }}
                className="mt-1.5 h-3 w-3 rounded-full"
              />
              {card.connected && (index < card.lines.length - 1 || card.more) ? (
                <View style={{ backgroundColor: c.muted }} className="w-0.5 flex-1" />
              ) : null}
            </View>
            <Text
              maxFontSizeMultiplier={1}
              style={{ color: c.foreground }}
              className="min-w-0 flex-1 pb-3 text-sm font-semibold"
              numberOfLines={1}
            >
              {name}
            </Text>
          </View>
        ))}
        {card.more ? (
          <Text maxFontSizeMultiplier={1} style={{ color: c.muted }} className="pl-6 text-sm">
            +{card.more}
          </Text>
        ) : null}
      </View>
      {card.toast ? (
        <Text
          maxFontSizeMultiplier={1}
          style={{ color: c.accent }}
          className="text-lg font-bold"
          numberOfLines={2}
        >
          {card.toast}
        </Text>
      ) : null}
      <View className="flex-row gap-3">
        {card.stats.map((stat) => (
          <View key={stat.label} className="min-w-0 flex-1">
            <Text
              maxFontSizeMultiplier={1}
              style={{ color: c.foreground }}
              className="text-lg font-bold"
              numberOfLines={1}
            >
              {stat.value}
            </Text>
            <Text
              maxFontSizeMultiplier={1}
              style={{ color: c.muted }}
              className="text-xs"
              numberOfLines={1}
            >
              {stat.label}
            </Text>
          </View>
        ))}
      </View>
      <Text
        maxFontSizeMultiplier={1}
        style={{ color: c.muted }}
        className="text-xs"
        numberOfLines={1}
      >
        {card.footer}
      </Text>
    </View>
  );
}

/**
 * Shows the card scaled down when the screen is narrower than the image. Only
 * a wrapper is scaled, so the captured picture keeps its full size.
 */
function FittedShareCard({ card, ref }: { card: Card; ref?: Ref<ViewInstance> }) {
  const [available, setAvailable] = useState<number>(CARD_SIZE.width);
  const scale = Math.min(1, available / CARD_SIZE.width);
  const { width, height } = CARD_SIZE;
  return (
    <View
      className="items-center self-stretch"
      onLayout={(event) => setAvailable(event.nativeEvent.layout.width)}
    >
      <View style={{ width: width * scale, height: height * scale }}>
        <View
          style={{
            position: 'absolute',
            left: (width * scale - width) / 2,
            top: (height * scale - height) / 2,
            transform: [{ scale }],
          }}
        >
          <ShareCardView ref={ref} card={card} />
        </View>
      </View>
    </View>
  );
}

/** Previews a card in a modal and shares it as a picture through the share sheet. */
export function ShareCardPreview({
  card,
  title,
  note,
  close,
}: {
  card: Card;
  title: string;
  note: string;
  close: () => void;
}) {
  const { t } = useTranslation();
  const view = useRef<ViewInstance>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function share() {
    setBusy(true);
    setError('');
    try {
      if (!(await shareCardImage(view, card, title))) setError('This device cannot share images.');
      else close();
    } catch (value) {
      if (value instanceof Error && value.name === 'AbortError') return;
      setError('The image could not be shared.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <PlanOptions title={t('Share as image')} close={close}>
      <View className="items-center gap-3 pb-2">
        <FittedShareCard ref={view} card={card} />
        <Text className="text-xs text-muted-foreground">{note}</Text>
        <Button className="self-stretch" disabled={busy} onPress={() => void share()}>
          <Text>{t('Share image')}</Text>
        </Button>
        {error ? (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t(error)}
          </Text>
        ) : null}
      </View>
    </PlanOptions>
  );
}
