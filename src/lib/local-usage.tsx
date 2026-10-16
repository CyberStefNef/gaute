import React, {createContext, useContext, useEffect, useState, useSyncExternalStore} from 'react';
import {usePathname} from 'expo-router';
import {Platform, Share, View} from 'react-native';
import {Text} from '@/components/ui/text';
import {Button} from '@/components/ui/button';
import {readState, writeState} from './storage';
import {LocalUsage, LOCAL_USAGE_KEY, usageLabels, usageSummary, type UsageMetric} from './local-usage-policy';

const Context = createContext<LocalUsage | null>(null);
export function useLocalUsage() {
  const usage = useContext(Context);
  if (!usage) throw new Error('LocalUsageProvider is required');
  return usage;
}
export function LocalUsageProvider({children}: {children: React.ReactNode}) {
  const [usage] = useState(() => new LocalUsage({read: () => readState(LOCAL_USAGE_KEY), write: data => writeState(LOCAL_USAGE_KEY, data)}));
  const {enabled, ready} = useSyncExternalStore(usage.subscribe, usage.snapshot, usage.snapshot);
  const pathname = usePathname();
  useEffect(() => {void usage.load();}, [usage]);
  useEffect(() => {if (ready && enabled) usage.screen(pathname);}, [usage, pathname, enabled, ready]);
  return <Context.Provider value={usage}>{children}</Context.Provider>;
}

export function LocalUsageSettings() {
  const usage = useLocalUsage();
  const state = useSyncExternalStore(usage.subscribe, usage.snapshot, usage.snapshot);
  const [showReport, setShowReport] = useState(false);
  const [exportError, setExportError] = useState('');
  const totals = usageSummary(state);
  const screens = Object.entries(totals).filter(([key]) => key.startsWith('screen.')).reduce((sum, [,count]) => sum + count, 0);
  async function exportReport() {
    setExportError('');
    const report = usage.report();
    try {
      if (Platform.OS === 'web') {
        const url = URL.createObjectURL(new Blob([report], {type: 'application/json'}));
        const link = document.createElement('a');
        link.href = url; link.download = 'gaute-device-usage.json'; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else await Share.share({title: 'Gaute device statistics', message: report});
    } catch {setExportError('Export unavailable. Use Show report to select and copy the counts.');}
  }
  return <View className="mt-4 rounded-2xl border border-border bg-white p-5">
    <Text className="text-lg font-bold">Statistics on this device</Text>
    <Text className="mt-3 text-sm leading-6">Optional daily screen and feature counts stay on this device. No names, identifiers, locations, links, notes or ratings are recorded. This setting sends nothing to Gaute or PostHog. Cloud analytics has its own separate consent choice.</Text>
    <Text className="mt-3 text-sm leading-6">{state.enabled ? 'Device counting is on.' : 'Device counting is off.'} Counts cover the last 30 UTC calendar days; older days are removed when statistics next loads or records an event. Export sends a report only when you choose to share it.</Text>
    <View className="mt-4 gap-3">
      <Button variant="outline" disabled={!state.ready || state.busy} onPress={() => void usage.setEnabled(!state.enabled)}><Text>{state.enabled ? 'Stop device counting' : 'Enable device statistics'}</Text></Button>
      <Button variant="outline" disabled={!state.ready || state.busy || (!state.days.length && !state.error)} onPress={() => {setShowReport(false); void usage.clear();}}><Text>Delete counts & stop</Text></Button>
    </View>
    <Text className="mt-4 text-sm font-semibold">{screens} screen views · {state.days.length} active days on this device</Text>
    {(Object.keys(totals) as UsageMetric[]).map(metric => <View key={metric} className="mt-2 flex-row justify-between gap-3"><Text className="flex-1 text-sm">{usageLabels[metric]}</Text><Text className="text-sm font-semibold">{totals[metric]}</Text></View>)}
    {!!state.days.length && <><Text className="mt-4 text-sm font-semibold">Recent days (UTC)</Text>{state.days.slice(-7).reverse().map(row => <View key={row.day} className="mt-2 flex-row justify-between gap-3"><Text className="text-sm">{row.day}</Text><Text className="text-sm">{Object.values(row.counts).reduce((sum, count) => sum + count, 0)} counted actions</Text></View>)}</>}
    {!!state.days.length && <><View className="mt-4 gap-2">
      <Button variant="outline" onPress={() => void exportReport()}><Text>{Platform.OS === 'web' ? 'Download report' : 'Share report'}</Text></Button>
      <Button variant="link" accessibilityState={{expanded: showReport}} onPress={() => setShowReport(!showReport)}><Text>{showReport ? 'Hide report' : 'Show report'}</Text></Button>
    </View>{showReport && <Text selectable className="mt-3 text-xs leading-5">{usage.report()}</Text>}</>}
    {!!state.error && <Text accessibilityRole="alert" className="mt-3 text-sm">{state.error}</Text>}
    {!!exportError && <Text accessibilityRole="alert" className="mt-3 text-sm">{exportError}</Text>}
  </View>;
}
