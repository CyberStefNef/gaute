// React Native Reusables dropdown-menu pattern, using the same RN Primitives as our other controls.
import * as MenuPrimitive from '@rn-primitives/dropdown-menu';
import { Fragment, type ComponentProps } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { cn } from '@/lib/utils';
import { TextClassContext } from './text';

export const DropdownMenu = MenuPrimitive.Root;
export const DropdownMenuTrigger = MenuPrimitive.Trigger;
export function DropdownMenuContent({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Content>) {
  const safe = useSafeAreaInsets();
  const Overlay = Platform.OS === 'ios' ? FullWindowOverlay : Fragment;
  return (
    <MenuPrimitive.Portal>
      <Overlay>
        <MenuPrimitive.Overlay style={StyleSheet.absoluteFill}>
          <TextClassContext.Provider value="text-foreground text-sm">
            <MenuPrimitive.Content
              role={Platform.OS === 'web' ? 'menu' : undefined}
              accessible={false}
              accessibilityViewIsModal
              insets={{ top: safe.top + 8, bottom: safe.bottom + 8, left: 8, right: 8 }}
              align="end"
              sideOffset={6}
              className={cn(
                'min-w-52 max-w-80 rounded-md border border-border bg-card p-1 shadow-lg shadow-black/10',
                className,
              )}
              {...props}
            />
          </TextClassContext.Provider>
        </MenuPrimitive.Overlay>
      </Overlay>
    </MenuPrimitive.Portal>
  );
}
export function DropdownMenuItem({
  className,
  destructive,
  ...props
}: ComponentProps<typeof MenuPrimitive.Item> & { destructive?: boolean }) {
  return (
    <TextClassContext.Provider
      value={destructive ? 'text-sm text-destructive' : 'text-sm text-foreground'}
    >
      <MenuPrimitive.Item
        role={Platform.OS === 'web' ? 'menuitem' : 'button'}
        accessible
        className={cn(
          'min-h-11 flex-row items-center gap-2 rounded-sm px-3 py-2 active:bg-accent',
          props.disabled && 'opacity-50',
          className,
        )}
        {...props}
      />
    </TextClassContext.Provider>
  );
}
export function DropdownMenuSeparator() {
  return <MenuPrimitive.Separator className="my-1 h-px bg-border" />;
}
