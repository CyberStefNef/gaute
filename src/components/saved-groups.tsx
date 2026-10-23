import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState } from 'react';
import { View } from 'react-native';
import Users from 'lucide-react-native/icons/users';
import { useStore } from '@/lib/store';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { Card } from './ui/card';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';

export default function SavedGroups() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { savedGroups, shared, pendingChanges, joinShared } = useStore(
    useShallow((state) => ({
      savedGroups: state.savedGroups,
      shared: state.shared,
      pendingChanges: state.pendingChanges,
      joinShared: state.joinShared,
    })),
  );
  const [expanded, setExpanded] = useState(false),
    [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  const otherGroups = savedGroups.filter((group) => !shared || !group.current);
  if (!otherGroups.length) return null;
  async function open(invite: string) {
    setBusy(invite);
    setError('');
    try {
      await joinShared(invite);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this group.');
    } finally {
      setBusy('');
    }
  }
  return (
    <Card className="mb-3 gap-0 p-3">
      <Accordion
        type="single"
        collapsible
        value={expanded ? 'groups' : ''}
        onValueChange={(value) => setExpanded(value === 'groups')}
      >
        <AccordionItem value="groups" className="border-0">
          <AccordionTrigger
            className="min-h-11 items-center gap-2 py-2"
            accessibilityLabel={t('Your groups')}
          >
            <Users size={17} color={colors.primary} />
            <Text className="flex-1 text-left">{t('Your groups')}</Text>
          </AccordionTrigger>
          <AccordionContent className="pb-0">
            <View className="mt-2 gap-2">
              {otherGroups.map((group) => (
                <Button
                  key={group.invite}
                  variant="outline"
                  className="h-auto min-h-12 items-start justify-start py-3"
                  accessibilityLabel={t('Open saved group ') + group.label}
                  disabled={group.current || !!busy || !!pendingChanges}
                  onPress={() => void open(group.invite)}
                >
                  <View className="flex-1 gap-1">
                    <Text className="text-left font-semibold">{group.label}</Text>
                    <Text className="text-left text-xs text-muted-foreground">
                      {group.current
                        ? t('Current group')
                        : busy === group.invite
                          ? t('Opening…')
                          : group.memberName}
                    </Text>
                  </View>
                </Button>
              ))}
              {!!pendingChanges && (
                <Text className="text-xs text-muted-foreground">
                  {t('Sync pending edits before switching groups.')}
                </Text>
              )}
            </View>
          </AccordionContent>
          {!!error && (
            <Text accessibilityRole="alert" className="mt-2 text-sm text-destructive">
              {t(error)}
            </Text>
          )}
        </AccordionItem>
      </Accordion>
    </Card>
  );
}
