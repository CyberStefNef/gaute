import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Toaster as NativeToaster } from 'sonner-native';
import { useAppTheme } from '@/lib/appearance';
export { toast } from 'sonner-native';

const ToastVisibility = createContext<(change: number) => void>(() => {});
function VisibleToast({ children }: { children: ReactNode }) {
  const change = useContext(ToastVisibility);
  useEffect(() => {
    change(1);
    return () => change(-1);
  }, [change]);
  return <>{children}</>;
}

export function Toaster() {
  const { isDark, colors } = useAppTheme();
  const [visible, setVisible] = useState(0);
  const changeVisibility = useCallback((change: number) => {
    setVisible((count) => Math.max(0, count + change));
  }, []);
  return (
    <ToastVisibility.Provider value={changeVisibility}>
      <NativeToaster
        theme={isDark ? 'dark' : 'light'}
        position="bottom-center"
        // Clear the tab bar (84) and Gaute standing on it (48), who is drawn above toasts.
        offset={136}
        // A nonzero overlay area keeps Android accessibility from clipping the
        // absolutely positioned toast and its retry action. Leave it collapsed
        // when empty so an invisible overlay cannot cover the page's targets.
        positionerStyle={visible ? { top: 0 } : undefined}
        ToastWrapper={VisibleToast}
        autoWiggleOnUpdate="never"
        toastOptions={{
          style: {
            backgroundColor: colors.popover,
            borderColor: colors.border,
            borderWidth: 1,
            padding: 8,
            minHeight: 60,
          },
          toastContentStyle: { gap: 10 },
          textContainerStyle: { flexDirection: 'row', alignItems: 'center', gap: 12 },
          titleStyle: { color: colors.foreground, flex: 1 },
          buttonsStyle: { marginTop: 0 },
          actionButtonStyle: {
            backgroundColor: colors.primary,
            borderRadius: 8,
            minHeight: 44,
            justifyContent: 'center',
          },
          actionButtonTextStyle: { color: colors.primaryForeground },
        }}
      />
    </ToastVisibility.Provider>
  );
}
