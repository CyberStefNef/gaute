// Shared native colors match the shadcn tokens in global.css.
export const THEME = {
  light: {
    background: "#FAF8FC",
    foreground: "#2D1740",
    card: "#FFFFFF",
    cardForeground: "#2D1740",
    popover: "#FFFFFF",
    popoverForeground: "#2D1740",
    primary: "#6A0DAD",
    primaryForeground: "#FFFFFF",
    secondary: "#F1E6F7",
    secondaryForeground: "#6A0DAD",
    muted: "#F1E6F7",
    mutedForeground: "#75647D",
    accent: "#FFD700",
    accentForeground: "#6A0DAD",
    destructive: "#A34431",
    destructiveForeground: "#FFFFFF",
    border: "#E8E0ED",
    input: "#D8CCDF",
    ring: "#6A0DAD",
    radius: 12,
  },
};

export const NAV_THEME = {
  colors: {
    background: THEME.light.background,
    card: THEME.light.card,
    text: THEME.light.foreground,
    primary: THEME.light.primary,
    border: THEME.light.border,
    notification: THEME.light.destructive,
  },
};
