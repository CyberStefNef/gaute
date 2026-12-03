import { TextClassContext } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as ToggleGroupPrimitive from '@rn-primitives/toggle-group';
import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { Platform } from 'react-native';

const toggleVariants = cva(
  cn(
    'active:bg-muted group flex flex-row items-center justify-center gap-2 rounded-md',
    Platform.select({
      web: 'hover:bg-muted hover:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive inline-flex cursor-default whitespace-nowrap outline-hidden transition-[color,box-shadow] focus-visible:ring-[3px] disabled:pointer-events-none [&_svg]:pointer-events-none',
    }),
  ),
  {
    variants: {
      variant: {
        default: 'bg-transparent',
        outline: cn(
          'border-0 bg-transparent active:bg-secondary',
          Platform.select({
            web: 'hover:bg-card hover:text-secondary-foreground dark:hover:bg-secondary',
          }),
        ),
      },
      size: {
        default: 'h-10 min-w-10 px-2.5 sm:h-9 sm:min-w-9 sm:px-2',
        sm: 'h-9 min-w-9 px-2 sm:h-8 sm:min-w-8 sm:px-1.5',
        lg: 'h-11 min-w-11 px-3 sm:h-10 sm:min-w-10 sm:px-2.5',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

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
        variant === 'outline' && 'gap-1 rounded-full bg-muted p-1',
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
                  'bg-card active:bg-card dark:bg-secondary dark:active:bg-secondary',
                  Platform.select({
                    web: 'hover:bg-card hover:text-secondary-foreground dark:hover:bg-secondary',
                  }),
                )
              : 'bg-accent active:bg-accent web:hover:bg-accent web:hover:text-accent-foreground'),
          'min-w-0 shrink-0 rounded-none shadow-none',
          isFirst && 'rounded-l-md',
          isLast && 'rounded-r-md',
          outlined && 'rounded-full border-0',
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

export { ToggleGroup, ToggleGroupItem };
