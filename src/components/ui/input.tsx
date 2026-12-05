import { useAppTheme } from '@/lib/appearance';
import { cn } from '@/lib/utils';
import { Platform, TextInput } from 'react-native';

function Input({
  className,
  ...props
}: React.ComponentProps<typeof TextInput> & React.RefAttributes<TextInput>) {
  const { isDark, colors } = useAppTheme();
  return (
    <TextInput
      keyboardAppearance={isDark ? 'dark' : 'light'}
      // The placeholder: class has no effect on native, which then falls back to a dark grey.
      placeholderTextColor={Platform.OS === 'web' ? undefined : colors.mutedForeground}
      className={cn(
        'dark:bg-input/30 border-input bg-background text-foreground flex h-12 w-full min-w-0 flex-row items-center rounded-md border px-3 py-3 text-base leading-5 shadow-xs shadow-black/5',
        props.editable === false &&
          cn(
            'opacity-50',
            Platform.select({
              web: 'disabled:pointer-events-none disabled:cursor-not-allowed',
            }),
          ),
        Platform.select({
          web: cn(
            'placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground outline-hidden transition-[color,box-shadow]',
            'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]',
            'aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive',
          ),
        }),
        className,
      )}
      {...props}
    />
  );
}

export { Input };
