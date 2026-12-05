import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useLocalUsage } from '@/lib/local-usage';
import React, { useState } from 'react';
import { View } from 'react-native';
import Share2 from 'lucide-react-native/icons/share-2';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { CopyLink } from './copy-link';
import { shareLink } from '@/lib/link-actions';

export default function RouteShareButton({
  invite,
  name,
  label = 'Share route',
  disabled = false,
}: {
  invite: string;
  name: string;
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const usage = useLocalUsage();
  const [showLink, setShowLink] = useState(false),
    [error, setError] = useState('');
  async function share() {
    setError('');
    usage.record('share_started');
    try {
      if (!(await shareLink(invite, name))) {
        setShowLink(true);
        usage.record('share_fallback');
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
      setShowLink(true);
      usage.record('share_fallback');
      setError('Copy the link to share.');
    }
  }
  return (
    <View className="gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || !invite}
        accessibilityLabel={label === 'Share route' ? t(label) : t('Share ') + name}
        onPress={() => void share()}
      >
        <Share2 size={15} color={colors.foreground} />
        <Text>{t(label)}</Text>
      </Button>
      {showLink && <CopyLink key={invite} url={invite} />}
      {showLink && (
        <View className="rounded-xl bg-background p-3">
          <Text selectable className="text-xs leading-5">
            {invite}
          </Text>
        </View>
      )}
      {!!error && <Text className="text-xs text-muted-foreground">{t(error)}</Text>}
    </View>
  );
}
