import { useId, useMemo, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Repeat from 'lucide-react-native/icons/repeat';
import Smartphone from 'lucide-react-native/icons/smartphone';
import UserRound from 'lucide-react-native/icons/user-round';
import Users from 'lucide-react-native/icons/users';
import { Badge } from './ui/badge';
import { Icon } from './ui/icon';
import { Text } from './ui/text';
import { EmptyState } from './screen';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { MODE_LABELS, type CatalogueGame } from '@/lib/games';
import { useGameText } from '@/lib/use-game-text';

export const MODE_ICONS = { phones: Users, pass: Repeat, shared: Smartphone } as const;

/**
 * How many can play and how: one badge for the player range, one per mode.
 * `compact` shows the modes as icons only, for cards.
 */
export function GameBadges({ game, compact }: { game: CatalogueGame; compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <View className="flex-row flex-wrap items-center gap-1.5">
      <Badge variant="secondary" accessibilityLabel={t('%{min}–%{max} players', game.players)}>
        <Icon as={UserRound} size={12} className="text-secondary-foreground" />
        <Text>
          {game.players.min}–{game.players.max}
        </Text>
      </Badge>
      {game.modes.map((mode) =>
        compact ? (
          <Badge key={mode} variant="outline" accessibilityLabel={t(MODE_LABELS[mode])}>
            <Icon as={MODE_ICONS[mode]} size={12} />
          </Badge>
        ) : (
          <Badge key={mode} variant="outline">
            <Icon as={MODE_ICONS[mode]} size={12} />
            <Text>{t(MODE_LABELS[mode])}</Text>
          </Badge>
        ),
      )}
    </View>
  );
}

/**
 * A game's icon (checked by @gaute/games-sdk/icon when published). On the web
 * every icon is inline SVG in one document, and screens below the current one
 * stay mounted, so each instance gets its own ids or its gradients would point
 * at another, hidden copy.
 */
export function GameIcon({ game, size }: { game: CatalogueGame; size: number }) {
  const scope = 'icon' + useId().replace(/[^A-Za-z0-9]/g, '');
  const xml = useMemo(
    () =>
      game.icon
        .replace(/\bid="([^"]+)"/g, `id="${scope}-$1"`)
        .replace(/url\(#([^)]+)\)/g, `url(#${scope}-$1)`),
    [game.icon, scope],
  );
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      <SvgXml xml={xml} width={size} height={size} />
    </View>
  );
}

/** One game in the catalogue; tapping it opens the game's page. */
export function GameCard({ game, onOpen }: { game: CatalogueGame; onOpen: () => void }) {
  const text = useGameText()(game);
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={text.name}
      className="flex-row items-center gap-4 rounded-2xl border border-border bg-card p-4 active:opacity-70"
    >
      <GameIcon game={game} size={64} />
      <View className="min-w-0 flex-1 gap-1.5">
        <Text className="text-lg leading-tight font-semibold">{text.name}</Text>
        <Text className="text-sm text-muted-foreground" numberOfLines={2}>
          {text.description}
        </Text>
        <GameBadges game={game} compact />
      </View>
      <Icon as={ChevronRight} size={20} className="text-muted-foreground" />
    </Pressable>
  );
}

/** A placeholder card while the catalogue loads. */
export function GameCardPlaceholder() {
  return (
    <View
      className="flex-row items-center gap-4 rounded-2xl border border-border bg-card p-4"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View className="size-16 rounded-2xl bg-muted" />
      <View className="flex-1 gap-2">
        <View className="h-5 w-28 rounded-md bg-muted" />
        <View className="h-4 w-44 rounded-md bg-muted" />
        <View className="flex-row gap-1.5">
          <View className="h-5 w-12 rounded-full bg-muted" />
          <View className="h-5 w-8 rounded-full bg-muted" />
        </View>
      </View>
    </View>
  );
}

/** Centred progress for the game area while something loads. */
export function GameLoading({ label }: { label: string }) {
  const { colors } = useAppTheme();
  return (
    <View className="flex-1 items-center justify-center gap-3 px-6" accessibilityLabel={label}>
      <ActivityIndicator color={colors.primary} />
      <Text className="text-sm text-muted-foreground">{label}</Text>
    </View>
  );
}

/** Centred message for the game area: unavailable, offline or failed. */
export function GameNotice({
  icon,
  title,
  description,
  children,
}: {
  icon: typeof Users;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <View className="flex-1 justify-center px-4 py-8">
      <EmptyState
        icon={<Icon as={icon} size={24} className="text-secondary-foreground" />}
        title={title}
        description={description}
      >
        {children}
      </EmptyState>
    </View>
  );
}
