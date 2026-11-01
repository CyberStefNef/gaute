import { useState, useSyncExternalStore } from 'react';
import { Card } from './ui/card';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { useLocalUsage } from '@/lib/local-usage';
import { useTranslation } from '@/lib/language';

export function LocalUsageSettings() {
  const usage = useLocalUsage();
  const state = useSyncExternalStore(usage.subscribe, usage.snapshot, usage.snapshot);
  const [showReport, setShowReport] = useState(false);
  const { t } = useTranslation();
  const disabled = !state.ready || state.busy;
  return (
    <Card className="mt-5 gap-3 p-5">
      <Text className="text-lg font-bold">{t('Device statistics')}</Text>
      <Text className="text-sm text-muted-foreground">
        {t('Usage counts stay on this device for 30 days. Select and copy the report to share it.')}
      </Text>
      {!state.enabled && (
        <Button variant="outline" disabled={disabled} onPress={() => void usage.setEnabled(true)}>
          <Text>{t('Enable device statistics')}</Text>
        </Button>
      )}
      {(state.enabled || !!state.error) && (
        <Button variant="outline" disabled={disabled} onPress={() => void usage.setEnabled(false)}>
          <Text>{t('Stop device counting')}</Text>
        </Button>
      )}
      <Button variant="outline" disabled={disabled} onPress={() => void usage.clear()}>
        <Text>{t('Delete counts & stop')}</Text>
      </Button>
      {!!state.error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(state.error)}
        </Text>
      )}
      <Button
        variant="ghost"
        disabled={!state.ready}
        accessibilityState={{ expanded: showReport }}
        onPress={() => setShowReport((value) => !value)}
      >
        <Text>{t(showReport ? 'Hide report' : 'Show report')}</Text>
      </Button>
      {showReport && (
        <Text selectable accessibilityLabel={t('Gaute device statistics')} className="text-xs">
          {usage.report()}
        </Text>
      )}
    </Card>
  );
}
