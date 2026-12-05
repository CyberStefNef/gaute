// Untried bars are small, muted and unlabelled on both the native and web maps.
import type { SocialMapPoint } from '@/lib/social-map-data';

export type SocialMapProps = {
  points: SocialMapPoint[];
  onSelect: (venueId: string) => void;
  expanded?: boolean;
  heatmap?: boolean;
  /** Group nearby points; off when the map also shows every untried bar. */
  cluster?: boolean;
};
