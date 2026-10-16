import { cn } from "@/lib/utils";
import * as LabelPrimitive from "@rn-primitives/label";
import { Platform } from "react-native";

function Label({
  className,
  onPress,
  onLongPress,
  onPressIn,
  onPressOut,
  disabled,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Text>) {
  return (
    <LabelPrimitive.Root
      className={cn(
        "min-w-0 shrink flex select-none flex-row items-center gap-2",
        Platform.select({
          web: "cursor-default leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-50 group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50",
        }),
        disabled && "opacity-50",
      )}
      onPress={Platform.OS === "web" && props.htmlFor ? undefined : onPress}
      onLongPress={onLongPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      disabled={disabled}
    >
      <LabelPrimitive.Text
        className={cn(
          "text-foreground shrink text-sm font-medium leading-5",
          Platform.select({ web: "leading-5" }),
          className,
        )}
        {...props}
      />
    </LabelPrimitive.Root>
  );
}

export { Label };
