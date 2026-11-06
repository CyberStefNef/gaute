import { View } from 'react-native';
import { Text } from './ui/text';

export function personInitials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = [words[0], words.length > 1 ? words[words.length - 1] : undefined];
  return letters
    .map((word) => (word ? Array.from(word)[0] : ''))
    .join('')
    .toLocaleUpperCase();
}

export function PersonAvatar({ name }: { name: string }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary"
    >
      <Text className="text-sm font-semibold text-primary">{personInitials(name)}</Text>
    </View>
  );
}
