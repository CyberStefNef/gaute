import type { ComponentProps, ReactNode } from 'react';
import { View } from 'react-native';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import { Button } from './button';
import { Text } from './text';
import { Icon } from './icon';
import { cn } from '@/lib/utils';

export function MenuList({ children, className }: { children: ReactNode; className?: string }) {
  return <View className={cn('gap-0', className)}>{children}</View>;
}
export function MenuListItem({
  title,
  description,
  icon,
  destructive,
  unread,
  divider,
  chevron = true,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children'> & {
  title: string;
  description?: string;
  icon?: ReactNode;
  destructive?: boolean;
  unread?: boolean;
  divider?: boolean;
  chevron?: boolean;
}) {
  return (
    <Button
      variant="ghost"
      {...props}
      className={cn(
        'h-auto min-h-12 justify-start gap-3 rounded-none bg-transparent px-0 py-2.5',
        divider && 'border-b border-border',
        props.className,
      )}
    >
      {icon}
      <View className="min-w-0 flex-1 gap-1">
        <Text
          className={cn(
            'text-left',
            unread ? 'font-semibold' : 'font-medium',
            destructive && 'text-destructive',
          )}
        >
          {title}
        </Text>
        {description ? (
          <Text className="text-left text-sm leading-5 text-muted-foreground">{description}</Text>
        ) : null}
      </View>
      {chevron ? <Icon as={ChevronRight} size={18} className="text-muted-foreground" /> : null}
    </Button>
  );
}
