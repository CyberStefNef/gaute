import { MapFilters } from '@/components/map-filters';
import { useBrowse } from '@/lib/browse-context';
import { CITIES } from '@/lib/cities';
import { useAppNavigation } from '@/lib/use-app-navigation';

export default function FiltersScreen() {
  const {
    filters,
    setFilters,
    beers,
    currencyPreference,
    currency,
    city,
    setFocus,
    setOverview,
    dismissSelection,
  } = useBrowse();
  const { back } = useAppNavigation();
  return (
    <MapFilters
      value={filters}
      beers={beers}
      currency={currencyPreference.mode === 'personal' ? currency : CITIES[city].currency}
      timeZone={CITIES[city].timeZone}
      onClose={() => back()}
      onApply={(next) => {
        if (next.beerId && next.beerId !== filters.beerId) {
          setFocus(undefined);
          setOverview((value) => value + 1);
        }
        setFilters(next);
        dismissSelection();
        back();
      }}
    />
  );
}
