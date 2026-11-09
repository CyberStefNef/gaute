import MoreHorizontal from 'lucide-react-native/icons/ellipsis';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { useTranslation } from '@/lib/language';

/** In-game actions in the header, so the game itself can use the whole screen. */
export function GameMenu({
  items,
}: {
  items: { label: string; onPress: () => void; disabled?: boolean }[];
}) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" accessibilityLabel={t('Game options')}>
          <Icon as={MoreHorizontal} size={22} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {items.map((item) => (
          <DropdownMenuItem key={item.label} disabled={item.disabled} onPress={item.onPress}>
            <Text>{item.label}</Text>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
