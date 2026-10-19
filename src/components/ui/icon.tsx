import { TextClassContext } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import type { LucideIcon, LucideProps } from 'lucide-react-native';
import { useResolveClassNames } from 'uniwind';
import { useContext } from 'react';

type IconProps = LucideProps & { as: LucideIcon; className?: string };

export function Icon({ as: Component, className, size = 14, color, style, ...props }: IconProps) {
  const textClass = useContext(TextClassContext);
  const resolved = useResolveClassNames(cn('text-foreground', textClass, className));
  const dimension = resolved.width ?? resolved.height;
  return (
    <Component
      {...props}
      size={typeof dimension === 'number' ? dimension : size}
      color={color ?? resolved.color}
      style={[resolved, style]}
    />
  );
}
