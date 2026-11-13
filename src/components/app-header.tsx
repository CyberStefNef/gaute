import { useRef, type ReactNode, type Ref } from 'react';
import { Image, View, type ViewInstance } from 'react-native';
import CircleUserRound from 'lucide-react-native/icons/circle-user-round';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useGaute } from '@/lib/gaute-context';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function AppHeader({
  title,
  children,
  leading,
  action,
  ref,
}: {
  title?: string;
  children?: ReactNode;
  leading?: ReactNode;
  action?: ReactNode;
  ref?: Ref<ViewInstance>;
}) {
  const navigation = useAppNavigation();
  const { t } = useTranslation();
  return (
    <View className="shrink-0 border-b border-border bg-card">
      <View
        ref={ref}
        collapsable={false}
        className="w-full max-w-[760px] flex-row items-center gap-1 self-center px-3 py-2"
      >
        {leading ?? (
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel={t('Explore')}
            onPress={() => navigation.open('/explore', 'navigate')}
          >
            <Image
              source={require('../../assets/icon.png')}
              accessibilityLabel="Gaute"
              style={{ width: 32, height: 32, borderRadius: 9 }}
            />
          </Button>
        )}
        {children ?? (
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            className="min-w-0 flex-1 px-1 text-xl font-semibold"
          >
            {title}
          </Text>
        )}
        {action && <View className="flex-row items-center">{action}</View>}
      </View>
    </View>
  );
}

export function AccountButton() {
  const navigation = useAppNavigation(),
    gaute = useGaute();
  const { t } = useTranslation(),
    { colors } = useAppTheme();
  const button = useRef<ViewInstance>(null);
  return (
    <Button
      ref={button}
      variant="ghost"
      size="icon"
      accessibilityLabel={t('Account')}
      onLayout={() =>
        button.current?.measureInWindow((x, y, width, height) => {
          gaute.accountIcon = { x: x + width / 2, y: y + height / 2 };
        })
      }
      onPressIn={() => navigation.prepare()}
      onPress={() => navigation.open('/account')}
    >
      <CircleUserRound size={22} color={colors.mutedForeground} />
    </Button>
  );
}
