import { Toaster as WebToaster } from 'sonner';
import { useAppTheme } from '@/lib/appearance';
export { toast } from 'sonner';

export function Toaster() {
  const { isDark, colors } = useAppTheme();
  return (
    <WebToaster
      theme={isDark ? 'dark' : 'light'}
      position="bottom-center"
      offset={84}
      toastOptions={{
        style: { background: colors.popover, color: colors.foreground, borderColor: colors.border },
        actionButtonStyle: { background: colors.primary, color: colors.primaryForeground },
      }}
    />
  );
}
