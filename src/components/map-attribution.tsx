import { Linking, Text } from 'react-native';
import { useAppTheme } from '@/lib/appearance';

export function MapAttribution() {
  const { colors } = useAppTheme();
  return (
    <Text
      accessibilityRole="link"
      onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}
      style={{
        position: 'absolute',
        bottom: 5,
        left: 5,
        fontSize: 9,
        color: colors.primary,
        backgroundColor: colors.card,
        padding: 2,
      }}
    >
      © OpenStreetMap contributors · Protomaps
    </Text>
  );
}
