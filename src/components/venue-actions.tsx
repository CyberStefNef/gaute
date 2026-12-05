import Ellipsis from 'lucide-react-native/icons/ellipsis';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { Button } from './ui/button';
import { Text } from './ui/text';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from './ui/dropdown-menu';

export function VenueActions({ venueId }: { venueId: string }) {
  const navigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" accessibilityLabel={t('More venue actions')}>
          <Ellipsis size={22} color={colors.foreground} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          onPress={() => navigation.open({ pathname: '/ask-friends', params: { venueId } })}
        >
          <Text>{t('Invite friends here')}</Text>
        </DropdownMenuItem>
        <DropdownMenuItem onPress={() => navigation.open('/social-history')}>
          <Text>{t('Visit history')}</Text>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
