import { View } from 'react-native';
import Info from 'lucide-react-native/icons/info';
import { Icon } from './icon';
import { Text } from './text';

export function FieldStatus({
  title,
  description,
  error = false,
}: {
  title?: string;
  description: string;
  error?: boolean;
}) {
  return (
    <View className="gap-1 py-2" accessibilityRole={error ? 'alert' : undefined}>
      {title ? <Text className="font-medium">{title}</Text> : null}
      <View className="flex-row items-start gap-2">
        <Icon
          as={Info}
          size={16}
          className={error ? 'mt-0.5 text-destructive' : 'mt-0.5 text-muted-foreground'}
        />
        <Text
          className={
            error
              ? 'min-w-0 flex-1 text-sm text-destructive'
              : 'min-w-0 flex-1 text-sm text-muted-foreground'
          }
        >
          {description}
        </Text>
      </View>
    </View>
  );
}
