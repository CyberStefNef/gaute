import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import * as CheckboxPrimitive from "@rn-primitives/checkbox";
import { Check } from "lucide-react-native";
import { Platform, View } from "react-native";

const DEFAULT_HIT_SLOP = 0;

function Checkbox({
  className,
  checkedClassName,
  indicatorClassName,
  iconClassName,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root> & {
  checkedClassName?: string;
  indicatorClassName?: string;
  iconClassName?: string;
}) {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        "size-11 shrink-0 items-center justify-center rounded-md",
        Platform.select({
          web: "focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive peer cursor-default outline-none transition-shadow focus-visible:ring-[3px] disabled:cursor-not-allowed",
          native: "overflow-hidden",
        }),
        props.disabled && "opacity-50",
        className,
      )}
      hitSlop={DEFAULT_HIT_SLOP}
      {...props}
    >
      <View
        pointerEvents="none"
        className={cn(
          "size-6 overflow-hidden rounded-md border border-input bg-card shadow-sm shadow-black/5",
          props.checked && cn("border-primary", checkedClassName),
        )}
      >
        <CheckboxPrimitive.Indicator
          className={cn(
            "bg-primary h-full w-full items-center justify-center",
            indicatorClassName,
          )}
        >
          <Icon
            as={Check}
            size={16}
            strokeWidth={Platform.OS === "web" ? 2.5 : 3.5}
            className={cn("text-primary-foreground", iconClassName)}
          />
        </CheckboxPrimitive.Indicator>
      </View>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
