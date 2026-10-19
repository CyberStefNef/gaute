import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Separator } from '@/components/ui/separator';
import { useTranslation } from '@/lib/language';
import Minus from 'lucide-react-native/icons/minus';
import Plus from 'lucide-react-native/icons/plus';
import { View } from 'react-native';

export function MapZoomControls({
  onZoomIn,
  onZoomOut,
  canZoomIn = true,
  canZoomOut = true,
  bottomInset = 24,
}: {
  onZoomIn: () => void;
  onZoomOut: () => void;
  canZoomIn?: boolean;
  canZoomOut?: boolean;
  bottomInset?: number;
}) {
  const { t } = useTranslation();

  return (
    <View
      className="absolute right-2 rounded-md border border-border bg-card shadow-xs shadow-black/10"
      style={{ bottom: bottomInset }}
    >
      <Button
        variant="ghost"
        size="icon"
        className="h-10 w-10 rounded-b-none"
        accessibilityLabel={t('Zoom in')}
        disabled={!canZoomIn}
        onPress={onZoomIn}
      >
        <Icon as={Plus} size={18} className="text-foreground" />
      </Button>
      <Separator />
      <Button
        variant="ghost"
        size="icon"
        className="h-10 w-10 rounded-t-none"
        accessibilityLabel={t('Zoom out')}
        disabled={!canZoomOut}
        onPress={onZoomOut}
      >
        <Icon as={Minus} size={18} className="text-foreground" />
      </Button>
    </View>
  );
}
