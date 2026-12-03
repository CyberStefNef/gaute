import type { ComponentProps } from 'react';
import * as SwitchPrimitive from '@rn-primitives/switch';
import { cn } from '@/lib/utils';

export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      {...props}
      hitSlop={8}
      className={cn(
        'h-7 w-12 flex-row items-center rounded-full border border-transparent px-1',
        props.checked ? 'bg-primary' : 'bg-input',
        props.disabled && 'opacity-50',
        className,
      )}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          'h-5 w-5 rounded-full',
          props.checked ? 'bg-primary-foreground' : 'bg-card dark:bg-muted-foreground',
        )}
        style={{ transform: [{ translateX: props.checked ? 20 : 0 }] }}
      />
    </SwitchPrimitive.Root>
  );
}
