import { Icon } from '@/components/ui/icon';
import { TextClassContext } from '@/components/ui/text';
import { toggleVariants } from '@/components/ui/toggle';
import { cn } from '@/lib/utils';
import * as ToggleGroupPrimitive from '@rn-primitives/toggle-group';
import type { VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { Platform } from 'react-native';

const ToggleGroupContext = React.createContext<VariantProps<typeof toggleVariants> | null>(null);

function ToggleGroup({
  className,
  variant,
  size,
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> & VariantProps<typeof toggleVariants>) {
  return (
    <ToggleGroupPrimitive.Root
      className={cn(
        'flex flex-row items-center rounded-md shadow-none',
        Platform.select({ web: 'w-fit' }),
        variant === 'outline' && 'shadow-sm shadow-black/5',
        className,
      )}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  );
}

function useToggleGroupContext() {
  const context = React.useContext(ToggleGroupContext);
  if (context === null) {
    throw new Error(
      'ToggleGroup compound components cannot be rendered outside the ToggleGroup component',
    );
  }
  return context;
}

function ToggleGroupItem({
  className,
  children,
  variant,
  size,
  isFirst,
  isLast,
  disabled: itemDisabled,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> &
  VariantProps<typeof toggleVariants> & {
    isFirst?: boolean;
    isLast?: boolean;
  }) {
  const context = useToggleGroupContext();
  const { value, type, disabled: groupDisabled } = ToggleGroupPrimitive.useRootContext();
  const disabled = itemDisabled || groupDisabled;
  const resolvedVariant = context.variant ?? variant;
  const selected = ToggleGroupPrimitive.utils.getIsSelected(value, props.value);
  const outlined = resolvedVariant === 'outline';

  return (
    <TextClassContext.Provider
      value={cn(
        'text-sm text-foreground font-medium',
        selected
          ? outlined
            ? 'text-secondary-foreground'
            : 'text-accent-foreground'
          : Platform.select({ web: 'group-hover:text-muted-foreground' }),
      )}
    >
      <ToggleGroupPrimitive.Item
        className={cn(
          toggleVariants({
            variant: resolvedVariant,
            size: context.size || size,
          }),
          disabled && 'opacity-50',
          outlined && 'active:bg-muted',
          outlined && Platform.select({ web: 'hover:bg-muted hover:text-foreground' }),
          selected &&
            (outlined
              ? cn(
                  'bg-secondary active:bg-secondary',
                  Platform.select({
                    web: 'hover:bg-secondary hover:text-secondary-foreground',
                  }),
                )
              : 'bg-accent active:bg-accent web:hover:bg-accent web:hover:text-accent-foreground'),
          'min-w-0 shrink-0 rounded-none shadow-none',
          isFirst && 'rounded-l-md',
          isLast && 'rounded-r-md',
          outlined && 'border-l-0',
          outlined && isFirst && 'border-l',
          Platform.select({
            web: 'flex-1 focus:z-10 focus-visible:z-10',
          }),
          className,
        )}
        disabled={disabled}
        role={type === 'single' ? 'radio' : 'button'}
        {...props}
      >
        {children}
      </ToggleGroupPrimitive.Item>
    </TextClassContext.Provider>
  );
}

function ToggleGroupIcon({ className, ...props }: React.ComponentProps<typeof Icon>) {
  const textClass = React.useContext(TextClassContext);
  return <Icon className={cn('size-4 shrink-0', textClass, className)} {...props} />;
}

export { ToggleGroup, ToggleGroupIcon, ToggleGroupItem };
