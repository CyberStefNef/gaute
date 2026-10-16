import React, { useState } from 'react';
import { Platform, View } from 'react-native';
import { Check, Copy } from 'lucide-react-native';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  if (Platform.OS !== 'web') return null;
  return <View className="gap-2">
    <Button variant="outline" onPress={() => {
      setError('');
      void (async () => {
        try {
          await navigator.clipboard.writeText(url);
          setCopied(url);
        } catch {
          setError('Copy is unavailable in this browser. Select and copy the link below.');
        }
      })();
    }}>
      {copied === url ? <Check size={18} color="#6A0DAD" /> : <Copy size={18} color="#6A0DAD" />}
      <Text>{copied === url ? 'Copied link' : 'Copy link'}</Text>
    </Button>
    {!!copied && <Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">Link copied. Paste it into a message to your friends.</Text>}
    {!!error && <><Text accessibilityRole="alert" className="text-xs text-muted-foreground">{error}</Text><Text selectable className="text-xs leading-5">{url}</Text></>}
  </View>;
}
