import { TextClassContext } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { cva, type VariantProps } from 'class-variance-authority';
import { Platform, Pressable } from 'react-native';
import { useState } from 'react';

const buttonVariants = cva(
  cn(
    'group shrink-0 flex-row items-center justify-center gap-2 rounded-md shadow-none',
    Platform.select({
      web: 'focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive outline-hidden transition-colors focus-visible:ring-[3px] disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0',
    }),
  ),
  {
    variants: {
      variant: {
        default: cn(
          'bg-primary active:bg-primary/90 shadow-xs shadow-black/5',
          Platform.select({ web: 'hover:bg-primary/90' }),
        ),
        destructive: cn(
          'bg-destructive active:bg-destructive/90 dark:bg-destructive/60 shadow-xs shadow-black/5',
          Platform.select({
            web: 'hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40',
          }),
        ),
        outline: cn(
          'border-border bg-background active:bg-accent dark:bg-input/30 dark:border-input dark:active:bg-input/50 border shadow-xs shadow-black/5',
          Platform.select({
            web: 'hover:bg-accent dark:hover:bg-input/50',
          }),
        ),
        secondary: cn(
          'bg-secondary active:bg-secondary/80 shadow-xs shadow-black/5',
          Platform.select({ web: 'hover:bg-secondary/80' }),
        ),
        ghost: cn(
          'active:bg-accent dark:active:bg-secondary',
          Platform.select({ web: 'hover:bg-accent dark:hover:bg-secondary' }),
        ),
        link: '',
      },
      size: {
        default: cn('min-h-12 px-4 py-3', Platform.select({ web: 'has-[>svg]:px-3' })),
        sm: cn(
          'min-h-11 gap-1.5 rounded-md px-3 py-2',
          Platform.select({ web: 'has-[>svg]:px-2.5' }),
        ),
        lg: cn('min-h-14 rounded-md px-6 py-3', Platform.select({ web: 'has-[>svg]:px-4' })),
        icon: 'h-11 w-11',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

const buttonTextVariants = cva(
  cn(
    'text-foreground shrink text-sm font-medium text-center',
    Platform.select({ web: 'pointer-events-none transition-colors' }),
  ),
  {
    variants: {
      variant: {
        default: 'text-primary-foreground',
        destructive: 'text-destructive-foreground',
        outline: cn(
          Platform.select({
            web: 'group-hover:text-accent-foreground dark:group-hover:text-foreground',
          }),
        ),
        secondary: 'text-secondary-foreground',
        ghost: '',
        link: cn(
          'text-primary',
          Platform.select({
            web: 'underline-offset-4 hover:underline group-hover:underline',
          }),
        ),
      },
      size: {
        default: '',
        sm: '',
        lg: '',
        icon: '',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

type ButtonProps = React.ComponentProps<typeof Pressable> & VariantProps<typeof buttonVariants>;

function Button({
  className,
  variant,
  size,
  onPressIn,
  onPressOut,
  role,
  accessibilityRole,
  ...props
}: ButtonProps) {
  const [pressed, setPressed] = useState(false);
  return (
    <TextClassContext.Provider
      value={cn(
        buttonTextVariants({ variant, size }),
        pressed &&
          !props.disabled &&
          (variant === 'link'
            ? 'underline'
            : variant === 'outline' || variant === 'ghost'
              ? 'text-accent-foreground dark:text-foreground'
              : ''),
      )}
    >
      <Pressable
        className={cn(props.disabled && 'opacity-50', buttonVariants({ variant, size }), className)}
        role={role ?? (accessibilityRole ? undefined : 'button')}
        accessibilityRole={accessibilityRole}
        {...props}
        aria-checked={props['aria-checked'] ?? props.accessibilityState?.checked}
        aria-selected={props['aria-selected'] ?? props.accessibilityState?.selected}
        aria-expanded={props['aria-expanded'] ?? props.accessibilityState?.expanded}
        aria-busy={props['aria-busy'] ?? props.accessibilityState?.busy}
        onPressIn={(event) => {
          setPressed(true);
          onPressIn?.(event);
        }}
        onPressOut={(event) => {
          setPressed(false);
          onPressOut?.(event);
        }}
      />
    </TextClassContext.Provider>
  );
}

export { Button, buttonTextVariants, buttonVariants };
export type { ButtonProps };
