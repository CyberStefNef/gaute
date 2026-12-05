import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, View } from 'react-native';
import MapPin from 'lucide-react-native/icons/map-pin';
import LocateFixed from 'lucide-react-native/icons/locate-fixed';
import X from 'lucide-react-native/icons/x';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { localPlaces, searchPlaces, type RoutePlace } from '@/lib/routes';
import type { CityId } from '@/lib/cities';
import type { Venue } from '@/lib/domain';
import { useCitiesRevision } from '@/lib/use-cities-revision';

export function RoutePlacePicker({
  label,
  marker,
  active,
  onActivate,
  onDeactivate,
  onPickMap,
  onLocate,
  locating = false,
  locationDisabled = false,
  value,
  onChange,
  venues,
  city,
  onValidityChange,
  onEdit,
}: {
  label: string;
  marker: 'A' | 'B';
  active: boolean;
  onActivate: () => void;
  onDeactivate: () => void;
  onPickMap: () => void;
  onLocate?: () => void;
  locating?: boolean;
  locationDisabled?: boolean;
  value: RoutePlace;
  onChange: (p: RoutePlace) => void;
  venues: Venue[];
  city: CityId;
  onValidityChange: (valid: boolean) => void;
  onEdit: () => void;
}) {
  const citiesRevision = useCitiesRevision();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const valueName =
    ['gps', 'my-position'].includes(value.id) || value.id.startsWith('pin-')
      ? t(value.name)
      : value.name;
  const [text, setText] = useState(valueName),
    [editing, setEditing] = useState(false),
    [remote, setRemote] = useState<RoutePlace[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const choices = useMemo(() => {
    void citiesRevision;
    const all = [...localPlaces(text, venues, city), ...remote],
      seen = new Set<string>();
    return all
      .filter((p) => {
        const key = p.name + '|' + p.latitude.toFixed(4) + '|' + p.longitude.toFixed(4);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 4);
  }, [remote, text, venues, city, citiesRevision]);
  const search = useCallback(async () => {
    void citiesRevision;
    if (text.trim().length < 2) return;
    pending.current?.abort();
    const c = new AbortController();
    pending.current = c;
    setBusy(true);
    setError('');
    setEditing(true);
    try {
      const places = await searchPlaces(text, city, c.signal);
      if (!c.signal.aborted) {
        setRemote(places);
        if (!places.length && !localPlaces(text, venues, city).length)
          setError(
            'No places found in the supported cities. Add the city name or try a street, station or bar.',
          );
      }
    } catch (e) {
      if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'Place search unavailable.');
    } finally {
      if (pending.current === c) setBusy(false);
    }
  }, [text, city, venues, citiesRevision]);
  useEffect(() => {
    if (!active || !editing || text === valueName || text.trim().length < 2) return;
    const timer = setTimeout(() => void search(), 350);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
    };
  }, [active, editing, text, valueName, search]);
  useEffect(() => {
    if (!active) pending.current?.abort();
  }, [active]);

  function select(p: RoutePlace) {
    Keyboard.dismiss();
    onDeactivate();
    onValidityChange(true);
    pending.current?.abort();
    setBusy(false);
    onChange(p);
    setText(p.name);
    setEditing(false);
    setRemote([]);
    setError('');
  }
  function cancel() {
    pending.current?.abort();
    Keyboard.dismiss();
    onDeactivate();
    onValidityChange(true);
    setBusy(false);
    setText(valueName);
    setEditing(false);
    setRemote([]);
    setError('');
  }
  return (
    <View>
      <View className="min-h-11 flex-row items-center gap-2">
        <View className="h-5 w-5 items-center justify-center rounded-full bg-secondary">
          <Text className="text-xs font-semibold text-secondary-foreground">{marker}</Text>
        </View>
        <View className="min-w-0 flex-1">
          <Input
            className="h-10 border-0 bg-transparent px-0 py-1 text-base shadow-none dark:bg-transparent"
            accessibilityLabel={t('%{endpoint} place', { endpoint: label.toLowerCase() })}
            placeholder={label}
            selectTextOnFocus
            autoCorrect={false}
            autoCapitalize="none"
            value={active ? text : valueName}
            onFocus={() => {
              onActivate();
              setText(valueName);
              setRemote([]);
              setError('');
              setBusy(false);
              setEditing(true);
            }}
            onChangeText={(v) => {
              onEdit();
              onValidityChange(v === valueName);
              pending.current?.abort();
              setBusy(false);
              setText(v);
              setRemote([]);
              setError('');
              setEditing(true);
            }}
            returnKeyType="search"
            onSubmitEditing={() => void search()}
          />
        </View>
        {(locating || (active && busy)) && (
          <ActivityIndicator
            size="small"
            color={colors.primary}
            accessibilityLabel={t(locating ? 'Locating…' : 'Searching places…')}
          />
        )}
        {active && (
          <Button
            variant="ghost"
            size="icon"
            className="h-10 w-10"
            accessibilityLabel={t('Cancel place search')}
            onPress={cancel}
          >
            <X size={16} color={colors.mutedForeground} />
          </Button>
        )}
      </View>
      {active && editing && (
        <View className="mb-2 overflow-hidden rounded-md border border-border">
          {onLocate && (
            <Button
              variant="ghost"
              className="min-h-11 justify-start rounded-none border-b border-border px-3 py-2"
              disabled={locationDisabled || locating}
              accessibilityLabel={t('Use my position as route start')}
              onPress={onLocate}
            >
              <LocateFixed size={16} color={colors.foreground} />
              <Text>{t('My location')}</Text>
            </Button>
          )}
          <Button
            variant="ghost"
            className="min-h-11 justify-start rounded-none border-b border-border px-3 py-2"
            accessibilityLabel={t(marker === 'A' ? 'Set start on map' : 'Set destination on map')}
            onPress={() => {
              Keyboard.dismiss();
              onPickMap();
            }}
          >
            <MapPin size={16} color={colors.mutedForeground} />
            <Text>{t('Choose on map')}</Text>
          </Button>
          {(text !== valueName ? choices : []).map((p) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Choose %{place} as %{endpoint}', {
                place: p.name,
                endpoint: label.toLowerCase(),
              })}
              key={p.id}
              className="min-h-11 flex-row items-center gap-2 border-b border-border bg-background px-3 py-2"
              onPress={() => select(p)}
            >
              <MapPin size={14} color={colors.mutedForeground} />
              <View className="flex-1">
                <Text numberOfLines={1} className="text-sm font-medium">
                  {p.name}
                </Text>
                {!!p.detail && (
                  <Text numberOfLines={1} className="text-xs text-muted-foreground">
                    {p.detail
                      .split(' · ')
                      .map((part) => t(part))
                      .join(' · ')}
                  </Text>
                )}
              </View>
            </Pressable>
          ))}
        </View>
      )}
      {active && error ? <Text className="mt-2 text-xs text-destructive">{t(error)}</Text> : null}
    </View>
  );
}
