import { useShallow } from 'zustand/react/shallow';
import { useCurrency } from '@/lib/currency-context';
import { useStore } from '@/lib/store';
import { MapFilters } from '@/components/map-filters';
import { useBrowse } from '@/lib/browse-context';
import { CITIES } from '@/lib/cities';
import { useAppNavigation } from '@/lib/use-app-navigation';

export default function FiltersScreen() {
  const { filters, setFilters, beers, setFocus, setOverview, dismissSelection } = useBrowse(
    useShallow((state) => ({
      filters: state.filters,
      setFilters: state.setFilters,
      beers: state.beers,
      setFocus: state.setFocus,
      setOverview: state.setOverview,
      dismissSelection: state.dismissSelection,
    })),
  );
  const { preference: currencyPreference, currency } = useCurrency();
  const city = useStore((state) => state.city);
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
