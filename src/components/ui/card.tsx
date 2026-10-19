import type { ViewInstance } from 'react-native';
import { TextClassContext } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { View } from 'react-native';
import { webAttributes } from '@/lib/web-attributes';
import {
  useCompanionSurface,
  useCompanionWorldInvalidation,
} from '@gaute/companion-engine/react-native';

function Card({
  className,
  ref,
  onLayout,
  ...props
}: React.ComponentProps<typeof View> & React.RefAttributes<ViewInstance>) {
  const surface = useCompanionSurface({ forwardedRef: ref });
  const invalidate = useCompanionWorldInvalidation();
  return (
    <TextClassContext.Provider value="text-card-foreground">
      <View
        ref={surface}
        onLayout={(event) => {
          onLayout?.(event);
          invalidate?.();
        }}
        collapsable={false}
        {...webAttributes({ companionPlatform: 'card' })}
        className={cn(
          'bg-card border-border flex flex-col gap-6 rounded-xl border py-6 shadow-xs shadow-black/5',
          className,
        )}
        {...props}
      />
    </TextClassContext.Provider>
  );
}

function CardContent({
  className,
  ...props
}: React.ComponentProps<typeof View> & React.RefAttributes<ViewInstance>) {
  return <View className={cn('px-6', className)} {...props} />;
}

export { Card, CardContent };
