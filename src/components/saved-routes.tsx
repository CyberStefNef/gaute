import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Card } from '@/components/ui/card';
import React, { useState } from 'react';
import { View } from 'react-native';
import Footprints from 'lucide-react-native/icons/footprints';
import Trash2 from 'lucide-react-native/icons/trash';
import { useStore } from '@/lib/store';
import { isRoutePlan, savedRouteInvite } from '@/lib/route-sharing';
import { hasGpsRouteEndpoint } from '@/lib/route-privacy';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';
import RouteShareButton from './route-share-button';

export default function SavedRoutes() {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { sharedRoutes, shareUrl, removeRoute, readonly } = useStore(
    useShallow((state) => ({
      sharedRoutes: state.sharedRoutes,
      shareUrl: state.shareUrl,
      removeRoute: state.removeRoute,
      readonly: state.readonly,
    })),
  );
  const [expanded, setExpanded] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState('');
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  if (!sharedRoutes.length) return null;
  async function remove(id: string) {
    if (readonly) return;
    setBusy(id);
    setError('');
    try {
      await removeRoute(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete the route.');
    } finally {
      setBusy('');
    }
  }
  return (
    <Accordion
      type="single"
      collapsible
      value={expanded ? 'routes' : ''}
      onValueChange={(value) => setExpanded(value === 'routes')}
      className="mt-3"
    >
      <AccordionItem value="routes" className="border-0">
        <AccordionTrigger
          className="min-h-11 items-center gap-2 py-2"
          accessibilityLabel={t('Saved routes')}
        >
          <Footprints size={16} color={colors.primary} />
          <Text className="flex-1 text-left">{t('Saved routes')}</Text>
        </AccordionTrigger>
        <AccordionContent className="pb-0">
          <View className="gap-2">
            <Button
              variant="outline"
              size="sm"
              onPress={() => {
                appNavigation.open('/route');
              }}
            >
              <Text>{t('New route')}</Text>
            </Button>
            {sharedRoutes.map((route) => {
              const valid =
                isRoutePlan(route.plan, { requireCoverage: false }) &&
                !hasGpsRouteEndpoint(route.plan);
              let invite = '';
              try {
                if (shareUrl) invite = savedRouteInvite(shareUrl, route.id);
              } catch {}
              return (
                <Card key={route.id} className="gap-0 rounded-2xl border border-border bg-card p-4">
                  <Text className="font-bold">{route.name}</Text>
                  {valid ? (
                    <Text className="mt-1 text-xs text-muted-foreground">
                      {route.plan.start.name} → {route.plan.end.name} · {route.plan.stops.length}{' '}
                      {t('stops ·')} {Math.ceil(route.plan.walk.duration / 60)} {t('min walk')}
                    </Text>
                  ) : (
                    <Text className="mt-1 text-xs text-muted-foreground">
                      {t('This saved route cannot be opened.')}
                    </Text>
                  )}
                  <View className="mt-3 flex-row flex-wrap items-start gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      accessibilityLabel={t('Open saved route ') + route.name}
                      disabled={!valid}
                      onPress={() => {
                        appNavigation.open({
                          pathname: '/route',
                          params: { saved: route.id },
                        });
                      }}
                    >
                      <Text>{t('Open')}</Text>
                    </Button>
                    <RouteShareButton
                      invite={invite}
                      name={route.name}
                      label={t('Share')}
                      disabled={!valid}
                    />
                    {!readonly && (
                      <Button
                        variant="ghost"
                        size="sm"
                        accessibilityLabel={t('Delete saved route ') + route.name}
                        disabled={busy === route.id}
                        onPress={() => setConfirmDelete(route.id)}
                      >
                        <Trash2 size={14} color={colors.destructive} />
                        <Text>{busy === route.id ? t('Deleting…') : t('Delete')}</Text>
                      </Button>
                    )}
                  </View>
                  {confirmDelete === route.id && (
                    <View className="mt-3 gap-2">
                      <Text className="text-sm">
                        {t('Delete this route for everyone in the group?')}
                      </Text>
                      <View className="flex-row gap-2">
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={!!busy}
                          onPress={() => void remove(route.id)}
                        >
                          <Text>{t('Delete')}</Text>
                        </Button>
                        <Button size="sm" variant="outline" onPress={() => setConfirmDelete('')}>
                          <Text>{t('Cancel')}</Text>
                        </Button>
                      </View>
                    </View>
                  )}
                </Card>
              );
            })}
            {!!error && (
              <Text accessibilityRole="alert" className="text-sm text-destructive">
                {t(error)}
              </Text>
            )}
          </View>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
