import { useRef, useState, type ReactNode, type Ref } from 'react';
import { PixelRatio, View, type TextStyle, type ViewInstance } from 'react-native';
import { CARD_COLORS, CARD_LAYOUT as L, CARD_SIZE, type ShareCard as Card } from '@/lib/share-card';
import { useTranslation } from '@/lib/language';
import { shareCardImage } from '@/lib/share-card-image';
import { PlanOptions } from './plan-options';
import { Button } from './ui/button';
import { Text } from './ui/text';

/**
 * Points per card unit. The card is laid out at its real size, 1080 × 1920
 * physical pixels, so the capture is never stretched and stays sharp.
 */
function cardUnit() {
  return CARD_SIZE.scale / PixelRatio.get();
}

/** Text at a fixed size, so the system text size cannot change the image. */
function CardText({
  size,
  line,
  weight = '400',
  color,
  lines = 1,
  style,
  children,
}: {
  size: number;
  line: number;
  weight?: TextStyle['fontWeight'];
  color: string;
  lines?: number;
  style?: TextStyle;
  children: ReactNode;
}) {
  const u = cardUnit();
  return (
    <Text
      allowFontScaling={false}
      numberOfLines={lines}
      style={[
        {
          fontSize: size * u,
          lineHeight: line * u,
          fontWeight: weight,
          color,
          margin: 0,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/**
 * The picture a person shares of their own finished evening or their year. It
 * uses fixed brand colours and fixed measurements (`CARD_LAYOUT`) so the image
 * looks the same wherever it is posted. The web share draws the same layout on
 * a canvas (`share-card-image.web.ts`).
 */
function ShareCardView({ card, ref }: { card: Card; ref?: Ref<ViewInstance> }) {
  const c = CARD_COLORS;
  const u = cardUnit();
  const { stop } = L;
  return (
    <View
      ref={ref}
      collapsable={false}
      accessible
      accessibilityLabel={[card.heading, card.date, ...card.lines, card.toast ?? '']
        .filter(Boolean)
        .join(', ')}
      style={{
        width: CARD_SIZE.width * u,
        height: CARD_SIZE.height * u,
        padding: L.pad * u,
        backgroundColor: c.background,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          height: (L.heading.top - L.pad) * u,
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: L.pad * u,
        }}
      >
        <CardText {...L.brand} weight="700" color={c.accent}>
          Gaute
        </CardText>
        <CardText
          {...L.date}
          color={c.muted}
          style={{
            marginTop: L.date.top * u,
            flexShrink: 1,
            textAlign: 'right',
          }}
        >
          {card.date}
        </CardText>
      </View>
      <CardText
        {...L.heading}
        weight="700"
        color={c.foreground}
        style={{ marginBottom: L.heading.after * u }}
      >
        {card.heading}
      </CardText>
      {card.record ? (
        <View
          style={{
            alignSelf: 'flex-start',
            maxWidth: '100%',
            backgroundColor: c.accent,
            borderRadius: L.record.radius * u,
            paddingHorizontal: L.record.padX * u,
            paddingVertical: L.record.padY * u,
            marginBottom: L.record.after * u,
          }}
        >
          <CardText {...L.record} weight="600" color={c.accentForeground}>
            ★ {card.record}
          </CardText>
        </View>
      ) : null}
      {card.lines.map((name, index) => (
        <View key={index} style={{ height: stop.row * u, flexDirection: 'row' }}>
          <View style={{ width: stop.text * u }}>
            {card.connected && (index < card.lines.length - 1 || card.more) ? (
              <View
                style={{
                  position: 'absolute',
                  left: ((stop.dot - stop.rail) / 2) * u,
                  top: stop.dot * u,
                  width: stop.rail * u,
                  height: stop.row * u,
                  backgroundColor: c.muted,
                }}
              />
            ) : null}
            <View
              style={{
                marginTop: ((stop.line - stop.dot) / 2) * u,
                width: stop.dot * u,
                height: stop.dot * u,
                borderRadius: (stop.dot / 2) * u,
                backgroundColor: c.foreground,
              }}
            />
          </View>
          <CardText
            size={stop.size}
            line={stop.line}
            weight="600"
            color={c.foreground}
            style={{ flex: 1, minWidth: 0 }}
          >
            {name}
          </CardText>
        </View>
      ))}
      {card.more ? (
        <CardText
          size={stop.size}
          line={stop.line}
          color={c.muted}
          style={{ paddingLeft: stop.text * u }}
        >
          +{card.more}
        </CardText>
      ) : null}
      {card.toast ? (
        // Like the record chip, a long toast wraps onto a second line. It ends
        // just above the stats.
        <View
          style={{
            position: 'absolute',
            bottom: (CARD_SIZE.height - L.stats.top + L.toast.after) * u,
            left: L.pad * u,
            right: L.pad * u,
          }}
        >
          <CardText {...L.toast} weight="700" color={c.accent}>
            {card.toast}
          </CardText>
        </View>
      ) : null}
      <View
        style={{
          position: 'absolute',
          top: L.stats.top * u,
          left: L.pad * u,
          right: L.pad * u,
          flexDirection: 'row',
          gap: L.stats.gap * u,
        }}
      >
        {card.stats.map((stat) => (
          <View key={stat.label} style={{ flex: 1, minWidth: 0 }}>
            <CardText {...L.stats.value} weight="700" color={c.foreground}>
              {stat.value}
            </CardText>
            <CardText {...L.stats.label} color={c.muted}>
              {stat.label}
            </CardText>
          </View>
        ))}
      </View>
      <CardText
        {...L.footer}
        color={c.muted}
        style={{
          position: 'absolute',
          top: L.footer.top * u,
          left: L.pad * u,
          right: L.pad * u,
        }}
      >
        {card.footer}
      </CardText>
    </View>
  );
}

/**
 * Shows the card at most 270 points wide, smaller on a narrower screen. Only a
 * wrapper is scaled and rounded, so the captured picture keeps its full size
 * and square corners, like the web image.
 */
function FittedShareCard({ card, ref }: { card: Card; ref?: Ref<ViewInstance> }) {
  const u = cardUnit();
  const width = CARD_SIZE.width * u;
  const height = CARD_SIZE.height * u;
  // The preview only ever shrinks. Otherwise a scrollbar that appears for the
  // taller card narrows it, the card gets shorter, the scrollbar goes, and the
  // layout flips between the two sizes on every frame.
  const [shown, setShown] = useState<number>(CARD_SIZE.width);
  const scale = shown / width;
  return (
    <View
      className="items-center self-stretch"
      onLayout={(event) => {
        const available = event.nativeEvent.layout.width;
        if (available > 0) setShown((current) => Math.min(current, available));
      }}
    >
      <View
        style={{ width: width * scale, height: height * scale }}
        className="overflow-hidden rounded-2xl"
      >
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
      // Closing the share sheet is not an error.
      if ((value as { name?: unknown } | null)?.name === 'AbortError') return;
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
