import { useShallow } from 'zustand/react/shallow';
import { useVisibleVenues } from '@/lib/use-venue-catalogue';
import { useCatalogueData, useCatalogueStatus } from '@/lib/catalogue-provider';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { routeVenueAccess } from '@/lib/route-venue-access';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Card } from '@/components/ui/card';
import { useLocalUsage } from '@/lib/local-usage';
import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Linking, View } from 'react-native';
import { Screen, ScreenScroll, EmptyState } from '@/components/screen';
import { RisingSheet, RisingSheetHeader } from '@/components/rising-sheet';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ArrowUpDown from 'lucide-react-native/icons/arrow-up-down';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import Check from 'lucide-react-native/icons/check';
import Footprints from 'lucide-react-native/icons/footprints';
import Plus from 'lucide-react-native/icons/plus';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import X from 'lucide-react-native/icons/x';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FieldStatus } from '@/components/ui/field-status';
import RouteMap from '@/components/route-map';
import { RoutePlacePicker } from '@/components/route-place-picker';
import { RoutePreferences } from '@/components/route-preferences';
import { RouteGuide } from '@/components/route-guide';
import {
  ROUTE_GUIDE_NIGHTS,
  ROUTE_GUIDE_START_LABELS,
  ROUTE_GUIDE_STARTS,
  shorterWalkKm,
  type RouteGuideKind,
  type RouteGuideStart,
  type RouteGuideStep,
} from '@/lib/route-guide';
import { VenueCard } from '@/components/venue-card';
import { RouteSummary, RouteItinerary, useRouteTotal } from '@/components/route-itinerary';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Separator } from '@/components/ui/separator';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ExpandableMap } from '@/components/expandable-map';
import { useCurrency } from '@/lib/currency-context';
import { displayPrice } from '@/lib/currency';
import RouteShareButton from '@/components/route-share-button';
import SavedRoutes from '@/components/saved-routes';
import type { SavedGroupRoute } from '@/lib/shared-protocol';
import { isRoutePlan, savedRouteInvite } from '@/lib/route-sharing';
import { GPS_ROUTE_SHARING_ERROR, hasGpsRouteEndpoint } from '@/lib/route-privacy';
import { useStore } from '@/lib/store';
import { getPosition, getPositionIfGranted } from '@/lib/location';
import { walkingRoutePosition } from '@/lib/location-accuracy';
import { mapsPlatform } from '@/lib/map-platform';
import { CITIES, cityAtPosition, cityForVenue, type CityId } from '@/lib/cities';
import {
  cityPlaces,
  cityForRoutePlace,
  MAX_ROUTE_STOPS,
  planBeerRoute,
  routeEndsAtStops,
  selectRouteEndpoint,
  walkingDirectionsUrl,
  type RoutePlace,
  type RoutePlan,
} from '@/lib/routes';
import { useCitiesRevision } from '@/lib/use-cities-revision';
import { cheapBarsNear, searchRouteSuggestions } from '@/lib/route-suggestions';
import type { Venue } from '@/lib/domain';

function positiveDecimal(value: string) {
  const trimmed = value.trim();
  return /^\d+(?:[.,]\d{1,2})?$/.test(trimmed) ? Number(trimmed.replace(',', '.')) : 0;
}
/** Rounds up to the given decimals, for limits that must still fit the value. */
function roundedUp(value: number, decimals: number) {
  const scale = 10 ** decimals;
  return String(Math.ceil(value * scale - 1e-6) / scale);
}

export default function RoutePlannerScreen() {
  return (
    <RisingSheet layer="route">
      <RoutePlannerContent />
    </RisingSheet>
  );
}
function RoutePlannerContent() {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { saved, kind } = useLocalSearchParams<{ saved?: string; kind?: string }>(),
    store = useStore(
      useShallow((state) => ({
        city: state.city,
        ready: state.ready,
        sharedRoutes: state.sharedRoutes,
        sharedStatus: state.sharedStatus,
        syncShared: state.syncShared,
      })),
    );
  const savedId = Array.isArray(saved) ? saved[0] : saved;
  const route = savedId ? store.sharedRoutes.find((r) => r.id === savedId) : undefined;
  if (
    savedId &&
    (!route ||
      !isRoutePlan(route.plan, { requireCoverage: false }) ||
      hasGpsRouteEndpoint(route.plan))
  )
    return (
      <Screen>
        <RisingSheetHeader
          contentContainerStyle={{ maxWidth: 760 }}
          title={t('Saved route')}
          closeLabel={t('Close')}
          onClose={() => appNavigation.back()}
        />
        <ScreenScroll>
          <EmptyState
            title={t('Route unavailable')}
            description={
              !store.ready || store.sharedStatus === 'syncing'
                ? t('Loading your stops…')
                : t('This route is not available among the current stops.')
            }
          />
          <Button variant="outline" onPress={() => void store.syncShared()}>
            <Text>{t('Refresh stops')}</Text>
          </Button>
          <Button variant="ghost" onPress={() => appNavigation.open('/route', 'replace')}>
            <Text>{t('New route')}</Text>
          </Button>
        </ScreenScroll>
      </Screen>
    );
  if (route && !isRoutePlan(route.plan)) return <SavedRouteSnapshot route={route} />;
  const city = route ? cityForRoutePlace(route.plan.start)?.id || store.city : store.city;
  // Tonight's question arrives already answered.
  const answer = Array.isArray(kind) ? kind[0] : kind;
  return (
    <RoutePlanner
      key={route?.id || 'new'}
      initialSaved={route}
      initialKind={
        !route && (answer === 'one' || answer === 'few' || answer === 'big') ? answer : undefined
      }
      city={city}
    />
  );
}
function SavedRouteSnapshot({ route }: { route: SavedGroupRoute }) {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { showRestrictedVenues } = useStore(
    useShallow((state) => ({
      showRestrictedVenues: state.showRestrictedVenues,
    })),
  );
  const catalogue = useCatalogueData();
  const { refresh, refreshing } = useCatalogueStatus();
  const { plan } = routeVenueAccess(route.plan, catalogue.venues, showRestrictedVenues);
  return (
    <Screen>
      <RisingSheetHeader
        contentContainerStyle={{ maxWidth: 760 }}
        title={route.name}
        closeLabel={t('Close')}
        onClose={() => appNavigation.back()}
      />
      <ScreenScroll>
        <Text className="mb-4 text-sm text-muted-foreground">
          {t('This saved route is outside current city coverage. You can still view its stops.')}
        </Text>
        <Button variant="outline" disabled={refreshing} onPress={() => void refresh()}>
          <Text>{t('Refresh prices')}</Text>
        </Button>
        <View className="my-4">
          <RouteSummary plan={plan} />
        </View>
        <RouteItinerary
          plan={plan}
          onStop={(id, offer) =>
            appNavigation.open({
              pathname: '/venue/[id]',
              params: { id, offer },
            })
          }
        />
      </ScreenScroll>
    </Screen>
  );
}
function RoutePlanner({
  initialSaved,
  initialKind,
  city: initialCity,
}: {
  initialSaved?: SavedGroupRoute;
  /** The kind of night already chosen on Tonight. */
  initialKind?: RouteGuideKind;
  city: CityId;
}) {
  const citiesRevision = useCitiesRevision();
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const usage = useLocalUsage();
  const {
    showRestrictedVenues,
    tonight,
    setCity,
    add,
    shared,
    shareUrl,
    saveRoute,
    readonly,
    ready,
    remainingSlots,
    sharedError,
  } = useStore(
    useShallow((state) => ({
      showRestrictedVenues: state.showRestrictedVenues,
      tonight: state.plan,
      setCity: state.setCity,
      add: state.add,
      shared: state.shared,
      shareUrl: state.shareUrl,
      saveRoute: state.saveRoute,
      readonly: state.readonly,
      ready: state.ready,
      remainingSlots: state.remainingSlots,
      sharedError: state.sharedError,
    })),
  );
  const insets = useSafeAreaInsets();
  const catalogue = useCatalogueData();
  const visibleVenues = useVisibleVenues();
  const { refreshing, cataloguePaused } = useCatalogueStatus();
  const initialPlan = initialSaved?.plan;
  // A new route starts with Gaute's question; a saved one opens in the full planner.
  const [guided, setGuided] = useState(!initialSaved);
  const [guideStep, setGuideStep] = useState<RouteGuideStep>(initialKind ? 'done' : 'kind');
  const [kind, setKind] = useState(initialKind);
  // An answer from Tonight is searched for as soon as the start is known.
  const [starting, setStarting] = useState(!!initialKind);
  const [bars, setBars] = useState<ReturnType<typeof cheapBarsNear>>();
  const [anchor, setAnchor] = useState<{ latitude: number; longitude: number; city: CityId }>();
  // A night that already has stops continues from the last one.
  const lastStop = useMemo(() => {
    const byId = new Map(visibleVenues.map((venue) => [venue.id, venue]));
    return tonight
      .map((item) => byId.get(item.venueId))
      .findLast((venue) => venue && venue.latitude !== null && venue.longitude !== null);
  }, [tonight, visibleVenues]);
  // Until someone picks a start, the night begins where they most likely are.
  const [chosenStart, setChosenStart] = useState<RouteGuideStart | undefined>(
    initialSaved ? 'any' : undefined,
  );
  const likelyStart =
    chosenStart ?? (lastStop ? 'last' : anchor?.city === initialCity ? 'me' : 'centre');
  const near: RouteGuideStart = likelyStart === 'last' && !lastStop ? 'centre' : likelyStart;
  const [suggest, setSuggest] = useState(() =>
    initialPlan ? routeEndsAtStops(initialPlan) : true,
  );
  const { price: displayedPrice, rates } = useCurrency();
  // A saved suggestion opens with limits it fits, so another route can be suggested at once.
  const [budget, setBudget] = useState(() =>
    suggest && initialPlan
      ? roundedUp(
          initialPlan.stops.reduce(
            (total, { offer }) =>
              total +
              displayedPrice(offer.price, offer.currency || CITIES[initialCity].currency).amount,
            0,
          ),
          2,
        )
      : '',
  );
  const [maxWalk, setMaxWalk] = useState(() =>
    suggest && initialPlan ? roundedUp(initialPlan.walk.distance / 1000, 1) : '2',
  );
  const [suggestionMessage, setSuggestionMessage] = useState('');
  // A search is reusable only for the venues, budget and dismissals it was built from.
  const suggestionSearch = useRef<
    | {
        venues: Venue[];
        budget: number;
        exclusions: string[];
        next: Awaited<ReturnType<typeof searchRouteSuggestions>>;
      }
    | undefined
  >(undefined);
  const budgetAmount = positiveDecimal(budget);
  const walkingMeters = positiveDecimal(maxWalk) * 1000;
  // No budget means no limit: suggestions come cheapest first either way.
  const noBudget = !budget.trim();
  const validBudget =
    noBudget || (budgetAmount > 0 && Number.isSafeInteger(Math.round(budgetAmount * 100)));
  const validWalk = walkingMeters > 0 && Number.isFinite(walkingMeters);
  const validLimits = validBudget && validWalk;
  const [start, setStart] = useState<RoutePlace>(
      () => initialPlan?.start || cityPlaces(initialCity)[0],
    ),
    [end, setEnd] = useState<RoutePlace>(() => initialPlan?.end || cityPlaces(initialCity)[1]);
  /** The city and point a suggested night starts near. The point never joins the route. */
  const startFor = (from: RouteGuideStart, located = anchor) => {
    if (from === 'last' && lastStop)
      return {
        city: cityForVenue(lastStop).id,
        point: { latitude: lastStop.latitude!, longitude: lastStop.longitude! },
      };
    if (from === 'me' && located) return { city: located.city, point: located };
    return { city: initialCity, point: from === 'any' ? undefined : CITIES[initialCity].center };
  };
  const city = suggest ? startFor(near).city : cityForRoutePlace(start)?.id || initialCity;
  const cityConfig = CITIES[city];
  // The budget is entered in the currency prices are shown in, then compared in the city's.
  const budgetCurrency = displayedPrice(0, cityConfig.currency).currency;
  const cityBudget = noBudget
    ? Infinity
    : displayPrice(budgetAmount, budgetCurrency, cityConfig.currency, rates).amount;
  const venues = useMemo(() => {
    void citiesRevision;
    return visibleVenues.filter((venue) => cityForVenue(venue).id === city);
  }, [visibleVenues, city, citiesRevision]);
  const loadingSuggestionVenues = suggest && !venues.length && refreshing && !cataloguePaused;
  const [stops, setStops] = useState(Math.min(MAX_ROUTE_STOPS, initialPlan?.requestedStops || 3)),
    [extra, setExtra] = useState(initialPlan ? initialPlan.maxExtraSeconds / 60 : 10),
    [exact, setExact] = useState(initialPlan?.exactHalf ?? false),
    [plan, setPlan] = useState<RoutePlan | undefined>(initialPlan),
    [busy, setBusy] = useState(false),
    [gpsBusy, setGpsBusy] = useState(false),
    [error, setError] = useState(''),
    [added, setAdded] = useState(false),
    [startValid, setStartValid] = useState(true),
    [endValid, setEndValid] = useState(true);
  const [routeName, setRouteName] = useState(initialSaved?.name || ''),
    [saving, setSaving] = useState(false),
    [saveError, setSaveError] = useState(''),
    [savedId, setSavedId] = useState(initialSaved?.id || ''),
    [savedInvite, setSavedInvite] = useState('');
  const [excludedVenueIds, setExcludedVenueIds] = useState<string[]>(
    initialPlan?.excludedVenueIds || [],
  );
  const excludedVenueIdsRef = useRef(excludedVenueIds);
  const accessReview = useMemo(
    () => plan && routeVenueAccess(plan, catalogue.venues, showRestrictedVenues),
    [plan, catalogue.venues, showRestrictedVenues],
  );
  const visiblePlan = useMemo(
    () =>
      accessReview && {
        ...accessReview.plan,
        stops: accessReview.plan.stops.filter((stop) => !excludedVenueIds.includes(stop.venue.id)),
      },
    [accessReview, excludedVenueIds],
  );
  const planIsCurrent =
    !!plan &&
    !accessReview?.restrictedStops &&
    !accessReview?.unavailableStops &&
    (plan.excludedVenueIds || []).length === excludedVenueIds.length &&
    excludedVenueIds.every((id) => plan.excludedVenueIds?.includes(id));
  const [activeField, setActiveField] = useState<'start' | 'end'>();
  const [mapExpanded, setMapExpanded] = useState(false);
  const [saveOpen, setSaveOpen] = useState(!!initialSaved);
  const [picking, setPicking] = useState<'start' | 'end'>();
  const version = useRef(0);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  const invalidate = useCallback(() => {
    version.current++;
    request.current?.abort();
    setBusy(false);
    setPlan(undefined);
    setAdded(false);
    setError('');
    setSavedId('');
    setSavedInvite('');
    setRouteName('');
    suggestionSearch.current = undefined;
    setSuggestionMessage('');
  }, []);
  const canPlan =
    !busy &&
    !gpsBusy &&
    (suggest ? validLimits && !loadingSuggestionVenues : startValid && endValid);
  function chooseEndpoint(endpoint: 'start' | 'end', place: RoutePlace) {
    const next = selectRouteEndpoint(start, end, endpoint, place);
    invalidate();
    setStart(next.start);
    setEnd(next.end);
    setStartValid(true);
    setEndValid(true);
    setCity(cityForRoutePlace(place)!.id);
    setPicking(undefined);
    setMapExpanded(false);
    setActiveField(undefined);
  }
  function pickOnMap(endpoint: 'start' | 'end') {
    setError('');
    setStartValid(true);
    setEndValid(true);
    setActiveField(undefined);
    setPicking(endpoint);
    setMapExpanded(true);
  }
  function activateField(endpoint: 'start' | 'end') {
    setStartValid(true);
    setEndValid(true);
    setActiveField(endpoint);
  }
  async function locate() {
    Keyboard.dismiss();
    setActiveField(undefined);
    setStartValid(true);
    setEndValid(true);
    const locatingVersion = version.current;
    setGpsBusy(true);
    setError('');
    try {
      const p = walkingRoutePosition(await getPosition());
      if (locatingVersion !== version.current) return;
      if (!cityAtPosition(p))
        throw new Error('Your position is outside the supported cities. Choose a place to start.');
      chooseEndpoint('start', {
        id: 'gps',
        name: 'My position',
        detail: 'Current GPS location',
        ...p,
      });
    } catch (e) {
      if (locatingVersion === version.current)
        setError(e instanceof Error ? e.message : 'Could not find your location.');
    } finally {
      setGpsBusy(false);
    }
  }
  /** Asks where the person is, for a night that starts near them. */
  async function locateAnchor() {
    Keyboard.dismiss();
    setGpsBusy(true);
    setError('');
    try {
      const position = await getPosition();
      const found = cityAtPosition(position);
      if (!found) throw new Error('Gaute does not cover where you are yet. Choose another start.');
      const located = {
        latitude: position.latitude,
        longitude: position.longitude,
        city: found.id,
      };
      setAnchor(located);
      if (found.id !== initialCity) setCity(found.id);
      return located;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not find your location.');
    } finally {
      setGpsBusy(false);
    }
  }
  /**
   * Plans from the form, or from answers this render has not seen yet. A search
   * that `replaces` a walking limit keeps the route on screen if nothing shorter fits.
   */
  async function findRoute(
    exclusions = excludedVenueIdsRef.current,
    answers?: {
      start: RouteGuideStart;
      stops: number;
      km: number;
      located?: typeof anchor;
      replaces?: string;
      widened?: boolean;
    },
  ) {
    if (suggest && !answers && !validLimits) return;
    const startNear = answers?.start ?? near;
    let located = answers?.located ?? anchor;
    if (suggest && startNear === 'me' && !located) {
      located = await locateAnchor();
      if (!located) {
        if (guided) setGuideStep('start');
        return;
      }
    }
    // Bars and prices follow the city the night starts in.
    const origin = startFor(startNear, located);
    const searchCity = suggest ? origin.city : city;
    const searchVenues =
      searchCity === city
        ? venues
        : visibleVenues.filter((venue) => cityForVenue(venue).id === searchCity);
    if (suggest && !searchVenues.length && refreshing && !cataloguePaused) return;
    const stopCount = answers?.stops ?? stops;
    const shown = answers && answers.replaces === undefined ? undefined : plan;
    const previousSearch = suggestionSearch.current;
    // A dismissal is a user decision, independent of whether routing succeeds.
    // The ref also retains every dismissal across taps before React rerenders.
    excludedVenueIdsRef.current = exclusions;
    setExcludedVenueIds(exclusions);
    if (
      exclusions.length !== (plan?.excludedVenueIds || []).length ||
      exclusions.some((id) => !plan?.excludedVenueIds?.includes(id))
    ) {
      setAdded(false);
      setSavedId('');
      setSavedInvite('');
    }
    Keyboard.dismiss();
    setActiveField(undefined);
    usage.record('route_started');
    version.current++;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setSuggestionMessage('');
    try {
      let result: RoutePlan | undefined;
      if (suggest) {
        // Answers bring their own limits, so an earlier search cannot continue.
        const cached = answers ? undefined : suggestionSearch.current;
        // A refreshed catalogue or new dismissal starts a fresh search on this tap;
        // the route already on screen stays until a new one is found.
        const search =
          cached &&
          cached.venues === searchVenues &&
          cached.budget === cityBudget &&
          cached.exclusions === exclusions
            ? cached
            : {
                venues: searchVenues,
                budget: cityBudget,
                exclusions,
                next: await searchRouteSuggestions(
                  {
                    city: searchCity,
                    venues: searchVenues,
                    budget: cityBudget,
                    meters: answers ? answers.km * 1000 : walkingMeters,
                    stopCount: Math.max(2, stopCount),
                    exactHalf: exact,
                    // Bars already on Tonight are not where the night goes next.
                    excludedVenueIds:
                      startNear === 'last'
                        ? [...exclusions, ...tonight.map((item) => item.venueId)]
                        : exclusions,
                    near: origin.point,
                  },
                  controller.signal,
                ),
              };
        controller.signal.throwIfAborted();
        suggestionSearch.current = search;
        result = await search.next(controller.signal);
        const shownIds = shown?.stops
          .map((stop) => stop.venue.id)
          .sort()
          .join(',');
        if (
          search !== cached &&
          result &&
          result.stops
            .map((stop) => stop.venue.id)
            .sort()
            .join(',') === shownIds
        )
          result = await search.next(controller.signal);
      } else
        result = await planBeerRoute({
          start,
          end,
          venues,
          excludedVenueIds: exclusions,
          stopCount,
          maxExtraMinutes: extra,
          exactHalf: exact,
          signal: controller.signal,
        });
      if (!controller.signal.aborted) {
        // The route records the person's dismissals, not the Tonight stops it also avoided.
        if (result) result = { ...result, excludedVenueIds: exclusions };
        if (!result && answers?.replaces !== undefined) {
          setMaxWalk(answers.replaces);
          suggestionSearch.current = previousSearch;
          setSuggestionMessage('This is the shortest walk I found.');
          return;
        }
        if (!result && answers && !answers.widened) {
          // A kind of night is a guess at the walk; look twice as far before giving up.
          setMaxWalk(String(answers.km * 2));
          return await findRoute(exclusions, { ...answers, km: answers.km * 2, widened: true });
        }
        if (!result) {
          setSuggestionMessage(
            shown
              ? 'No more route ideas found.'
              : guided
                ? 'I found no route here. Try another start.'
                : noBudget
                  ? 'No route found. Try a longer walk.'
                  : 'No route found. Try a higher budget or a longer walk.',
          );
          return;
        }
        setPlan(result);
        setAdded(false);
        setSavedId('');
        setSavedInvite('');
        usage.record('route_completed');
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e instanceof Error ? e.message : 'Could not plan that walk. Try again.');
        usage.record('route_failed');
      }
    } finally {
      if (request.current === controller) setBusy(false);
    }
  }
  /** Suggests for a kind of night from a start, both possibly newer than this render. */
  function suggestNight(night: RouteGuideKind, from: RouteGuideStart, located = anchor) {
    invalidate();
    setKind(night);
    setChosenStart(from);
    setGuideStep('done');
    if (night === 'one') {
      const origin = startFor(from, located);
      const list = cheapBarsNear({
        city: origin.city,
        venues: visibleVenues,
        near: origin.point,
        excludedVenueIds: tonight.map((item) => item.venueId),
      });
      // A handful to compare; the cheapest is first.
      setBars(list.slice(0, 5));
      if (!list.length) setSuggestionMessage('I found no bar here. Try another start.');
      return;
    }
    setBars(undefined);
    const limits = ROUTE_GUIDE_NIGHTS[night];
    setStops(limits.stops);
    setMaxWalk(String(limits.km));
    void findRoute(excludedVenueIdsRef.current, { start: from, located, ...limits });
  }
  /** Asks for location at the answer that needs it, so a refusal can pick another start. */
  async function startAnswer(from: RouteGuideStart) {
    if (from !== 'me') return { located: anchor };
    const located = await locateAnchor();
    return located && { located };
  }
  function shorterWalk() {
    if (!plan) return;
    const km = shorterWalkKm(plan.walk.distance);
    setMaxWalk(String(km));
    void findRoute(excludedVenueIdsRef.current, { start: near, stops, km, replaces: maxWalk });
  }
  function addSuggestion() {
    if (!plan) return;
    if (plan.stops.length > remainingSlots) {
      setError(
        t('This group has room for %{v0} more beers. Start a new group to add this route.', {
          v0: remainingSlots,
        }),
      );
      return;
    }
    setAdded(plan.stops.every((s) => add(s.venue, s.offer)));
  }
  async function save() {
    if (!plan || !planIsCurrent || readonly || busy) return;
    if (hasGpsRouteEndpoint(plan)) {
      setSaveError(t(GPS_ROUTE_SHARING_ERROR));
      return;
    }
    const savingVersion = version.current;
    setSaving(true);
    setSaveError('');
    try {
      const result = await saveRoute(
        routeName.trim() || plan.start.name + ' → ' + plan.end.name,
        plan,
      );
      if (savingVersion === version.current) {
        setSavedId(result.route.id);
        setSavedInvite(savedRouteInvite(result.invite, result.route.id));
      }
    } catch (e) {
      if (savingVersion === version.current)
        setSaveError(e instanceof Error ? e.message : 'Could not save the route.');
    } finally {
      setSaving(false);
    }
  }
  const startNight = useEffectEvent((located: typeof anchor) => {
    setStarting(false);
    if (initialKind)
      suggestNight(initialKind, lastStop ? 'last' : located ? 'me' : 'centre', located);
  });
  useEffect(() => {
    if (initialSaved) return;
    let alive = true;
    // Never asks: without permission already given, the night starts at the centre.
    void getPositionIfGranted()
      .catch(() => null)
      .then((position) => {
        if (!alive) return;
        const found = position && cityAtPosition(position);
        // Someone browsing another city starts at its centre, not where they stand.
        const located =
          position && found?.id === initialCity
            ? { latitude: position.latitude, longitude: position.longitude, city: found.id }
            : undefined;
        if (located) setAnchor((current) => current ?? located);
        startNight(located);
      });
    return () => {
      alive = false;
    };
  }, [initialSaved, initialCity]);
  // A question takes the whole page; the suggestion returns with the answers.
  const asking = guided && guideStep !== 'done';
  const nearby = guided && kind === 'one' ? bars : undefined;
  const route = guided && kind !== 'one' && planIsCurrent ? plan : undefined;
  const total = useRouteTotal(plan, cityConfig.currency);
  // Tonight has the suggestion; the page is finished.
  const done = nearby
    ? nearby.some((bar) => tonight.some((item) => item.venueId === bar.venue.id))
    : !!route && added;
  const answered = guided && !asking && (busy || !!route || done);
  let invite = savedInvite;
  try {
    if (!invite && savedId && shareUrl) invite = savedRouteInvite(shareUrl, savedId);
  } catch {}
  return (
    <Screen>
      <RisingSheetHeader
        contentContainerStyle={{ maxWidth: 760, paddingHorizontal: 16 }}
        title={t('Route planner')}
        closeLabel={t('Close')}
        onClose={() => appNavigation.back()}
      />
      <ScreenScroll
        contentContainerStyle={
          asking
            ? { flexGrow: 1, justifyContent: 'center' }
            : answered
              ? { paddingTop: 12, paddingBottom: 24 }
              : { paddingTop: 12 }
        }
      >
        {guided ? (
          <RouteGuide
            step={guideStep}
            kind={kind}
            start={near}
            lastStop={lastStop?.name}
            status={
              gpsBusy
                ? 'locating'
                : busy
                  ? 'searching'
                  : starting
                    ? 'searching'
                    : nearby?.length || route
                      ? 'found'
                      : 'ready'
            }
            title={
              done
                ? t('Added to Tonight')
                : nearby
                  ? near === 'any'
                    ? t('Cheapest beer in %{city}', { city: cityConfig.localName })
                    : t(near === 'centre' ? 'Cheapest beer in the centre' : 'Cheapest beer nearby')
                  : plan &&
                    t('barCount', { count: plan.stops.length }) +
                      ', ' +
                      Math.ceil(plan.walk.duration / 60) +
                      ' ' +
                      t('min walk')
            }
            detail={nearby ? undefined : t('%{total} for one beer at each', { total: total.label })}
            message={error ? t(error) : suggestionMessage ? t(suggestionMessage) : undefined}
            onKind={(night) => suggestNight(night, near)}
            onStart={(from) =>
              void startAnswer(from).then((answer) => {
                if (!answer) return;
                if (kind) return suggestNight(kind, from, answer.located);
                invalidate();
                setChosenStart(from);
                setGuideStep('kind');
              })
            }
            onStep={(step) => {
              setError('');
              // Once the suggestion is on Tonight, the night goes on from its last stop.
              if (done) setChosenStart(undefined);
              setGuideStep(step);
            }}
            onAllOptions={() => {
              setError('');
              setGuided(false);
            }}
          />
        ) : (
          <>
            {!initialSaved && (
              <Button
                variant="ghost"
                size="sm"
                className="mb-2 min-h-11 self-start"
                onPress={() => {
                  Keyboard.dismiss();
                  setActiveField(undefined);
                  setPicking(undefined);
                  setMapExpanded(false);
                  // Gaute plans with his own defaults; anything else set here starts over.
                  if (!suggest || !noBudget || exact || !validWalk || stops < 2) {
                    invalidate();
                    setSuggest(true);
                    setBudget('');
                    setExact(false);
                    setStops((current) => Math.max(2, current));
                    if (!validWalk) setMaxWalk('2');
                  }
                  setError('');
                  setGuideStep('kind');
                  setGuided(true);
                }}
              >
                <ChevronLeft size={16} color={colors.mutedForeground} />
                <Text>{t('Ask Gaute')}</Text>
              </Button>
            )}
            {!initialSaved && (
              <ToggleGroup
                type="single"
                variant="outline"
                value={suggest ? 'suggest' : 'endpoints'}
                accessibilityLabel={t('Route type')}
                className="mb-3 w-full"
                onValueChange={(value) => {
                  if (!value || (value === 'suggest') === suggest) return;
                  Keyboard.dismiss();
                  setActiveField(undefined);
                  setPicking(undefined);
                  setMapExpanded(false);
                  invalidate();
                  setSuggest(value === 'suggest');
                }}
              >
                {(['endpoints', 'suggest'] as const).map((mode, i) => (
                  <ToggleGroupItem
                    key={mode}
                    value={mode}
                    isFirst={i === 0}
                    isLast={i === 1}
                    className="min-h-11 flex-1 px-1"
                  >
                    <Text>
                      {t(mode === 'suggest' ? 'Suggest a route' : 'Start and destination')}
                    </Text>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
            {suggest ? (
              <Card className="gap-2 p-3">
                <Text className="text-sm font-medium">{cityConfig.name}</Text>
                <View
                  accessibilityRole="radiogroup"
                  accessibilityLabel={t('Start')}
                  className="flex-row flex-wrap gap-2"
                >
                  {ROUTE_GUIDE_STARTS.filter((value) => value !== 'last' || lastStop).map(
                    (value) => (
                      <Button
                        key={value}
                        variant={value === near ? 'default' : 'outline'}
                        size="sm"
                        className="min-h-11 max-w-full"
                        accessibilityRole="radio"
                        accessibilityState={{ checked: value === near }}
                        disabled={gpsBusy || busy}
                        onPress={() => {
                          if (value !== near)
                            void startAnswer(value).then((answer) => {
                              if (!answer) return;
                              invalidate();
                              setChosenStart(value);
                            });
                        }}
                      >
                        <Text numberOfLines={1}>
                          {value === 'last'
                            ? t('From %{bar}', { bar: lastStop?.name ?? '' })
                            : t(ROUTE_GUIDE_START_LABELS[value])}
                        </Text>
                      </Button>
                    ),
                  )}
                </View>
                <Text className="text-sm">
                  {t('Night budget')} ({budgetCurrency})
                </Text>
                <Input
                  accessibilityLabel={t('Night budget') + ' ' + budgetCurrency}
                  keyboardType="decimal-pad"
                  placeholder={t('No limit')}
                  value={budget}
                  onChangeText={(value) => {
                    invalidate();
                    setBudget(value);
                  }}
                />
                {!!budget.trim() && !validBudget && (
                  <FieldStatus
                    error
                    description={t('Enter a positive budget with up to two decimal places.')}
                  />
                )}
                <Text className="text-sm">{t('Maximum walk')} (km)</Text>
                <Input
                  accessibilityLabel={t('Maximum walk') + ' km'}
                  keyboardType="decimal-pad"
                  value={maxWalk}
                  onChangeText={(value) => {
                    invalidate();
                    setMaxWalk(value);
                  }}
                />
                {!!maxWalk.trim() && !validWalk && (
                  <FieldStatus
                    error
                    description={t(
                      'Enter a positive walking distance with up to two decimal places.',
                    )}
                  />
                )}
              </Card>
            ) : (
              <Card className="gap-0 px-3 py-2">
                <View className="flex-row items-center gap-2">
                  <View className="min-w-0 flex-1">
                    <RoutePlacePicker
                      marker="A"
                      label={t('Start')}
                      value={start}
                      key={'start-' + start.id + start.latitude + start.longitude}
                      active={activeField === 'start'}
                      onActivate={() => activateField('start')}
                      onDeactivate={() => setActiveField(undefined)}
                      venues={visibleVenues}
                      city={city}
                      onValidityChange={setStartValid}
                      onEdit={invalidate}
                      onChange={(place) => chooseEndpoint('start', place)}
                      onPickMap={() => pickOnMap('start')}
                      onLocate={() => void locate()}
                      locating={gpsBusy}
                      locationDisabled={busy}
                    />
                    <Separator />
                    <RoutePlacePicker
                      marker="B"
                      label={t('Destination')}
                      value={end}
                      key={'end-' + end.id + end.latitude + end.longitude}
                      active={activeField === 'end'}
                      onActivate={() => activateField('end')}
                      onDeactivate={() => setActiveField(undefined)}
                      venues={visibleVenues}
                      city={city}
                      onValidityChange={setEndValid}
                      onEdit={invalidate}
                      onChange={(place) => chooseEndpoint('end', place)}
                      onPickMap={() => pickOnMap('end')}
                    />
                  </View>
                  {!activeField && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-10 w-10"
                      accessibilityLabel={t('Swap start and finish')}
                      onPress={() => {
                        Keyboard.dismiss();
                        invalidate();
                        setStartValid(true);
                        setEndValid(true);
                        setStart(end);
                        setEnd(start);
                      }}
                    >
                      <ArrowUpDown size={18} color={colors.mutedForeground} />
                    </Button>
                  )}
                </View>
              </Card>
            )}
            <View className="mt-3">
              <RoutePreferences
                stops={suggest ? Math.max(2, stops) : stops}
                suggestion={suggest}
                extra={extra}
                exact={exact}
                onStopsChange={(value) => {
                  invalidate();
                  setStops((current) =>
                    typeof value === 'function' ? value(Math.max(suggest ? 2 : 1, current)) : value,
                  );
                }}
                onExtraChange={(value) => {
                  invalidate();
                  setExtra(value);
                }}
                onExactChange={(value) => {
                  invalidate();
                  setExact(value);
                }}
              />
            </View>
          </>
        )}
        {!asking && !!nearby?.length && (
          <View className="mt-4 gap-2">
            {nearby.map((bar) => (
              <VenueCard
                key={bar.venue.id}
                venue={bar.venue}
                offer={bar.offer}
                distance={
                  bar.meters === undefined || near === 'centre' || near === 'any'
                    ? undefined
                    : bar.meters / 1000
                }
              />
            ))}
          </View>
        )}
        {!asking && !(guided && kind === 'one') && (
          <>
            {!!sharedError && (
              <Text accessibilityRole="alert" className="mt-2 text-sm text-destructive">
                {t(sharedError)}
              </Text>
            )}
            {error && !guided ? (
              <Text
                accessibilityRole="alert"
                className="mt-2 rounded-md bg-card p-3 text-sm text-destructive"
              >
                {t(error)}
              </Text>
            ) : null}
            {!guided && (
              <Button
                className="mt-3 min-h-11 py-2"
                disabled={!canPlan}
                onPress={() => void findRoute()}
              >
                {busy ? (
                  <ActivityIndicator color={colors.primaryForeground} />
                ) : (
                  <Footprints size={19} color={colors.primaryForeground} />
                )}
                <Text numberOfLines={1}>
                  {busy
                    ? t('Finding your walking route…')
                    : t(
                        plan
                          ? suggest
                            ? 'Suggest another route'
                            : 'Replan route'
                          : 'Plan a route',
                      )}
                </Text>
              </Button>
            )}
            {busy && !guided && (
              <Button
                variant="outline"
                className="mt-3 min-h-11 py-2"
                onPress={() => {
                  request.current?.abort();
                  setBusy(false);
                }}
              >
                <X size={15} color={colors.mutedForeground} />
                <Text>{t('Cancel')}</Text>
              </Button>
            )}
            {loadingSuggestionVenues && <FieldStatus description={t('Loading prices…')} />}
            {!!suggestionMessage && !guided && (
              <Text accessibilityLiveRegion="polite" className="mt-2 text-sm">
                {t(suggestionMessage)}
              </Text>
            )}
            {planIsCurrent && plan && !guided && (
              <View className="mt-4">
                <RouteSummary plan={plan} currency={cityConfig.currency} />
              </View>
            )}
            {plan && !planIsCurrent && (
              <Text accessibilityLiveRegion="polite" className="mt-3 text-sm text-muted-foreground">
                {t(
                  accessReview?.restrictedStops
                    ? 'Venue access has changed. Replan to update this route.'
                    : accessReview?.unavailableStops
                      ? 'A stop has closed. Replan to update this route.'
                      : 'Pub removed. Replan to update the walking route.',
                )}
              </Text>
            )}
            {(!suggest || planIsCurrent) && (
              <View className="mt-3">
                <ExpandableMap
                  title={t('Walking route map')}
                  expanded={mapExpanded}
                  onExpandedChange={(expanded) => {
                    setMapExpanded(expanded);
                    if (!expanded) setPicking(undefined);
                  }}
                  description={
                    picking
                      ? error
                        ? t(error)
                        : t('Tap the map to set your %{v0}.', {
                            v0: picking === 'start' ? t('start') : t('destination'),
                          })
                      : undefined
                  }
                >
                  {({ expanded, close }) => (
                    <RouteMap
                      start={suggest && plan ? plan.start : start}
                      end={suggest && plan ? plan.end : end}
                      plan={planIsCurrent ? visiblePlan : undefined}
                      showEndpoints={!(planIsCurrent && plan && routeEndsAtStops(plan))}
                      expanded={expanded}
                      onPick={
                        picking
                          ? (position) => {
                              const pickedCity = cityAtPosition(position);
                              if (!pickedCity) {
                                setError('Choose a point in a supported city.');
                                return;
                              }
                              chooseEndpoint(picking, {
                                id: `pin-${position.latitude}-${position.longitude}`,
                                name: picking === 'start' ? 'Start pin' : 'Destination pin',
                                detail: `${pickedCity.name} · ${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}`,
                                ...position,
                              });
                            }
                          : undefined
                      }
                      onStop={(id) => {
                        close();
                        const stop = plan?.stops.find((s) => s.venue.id === id);
                        appNavigation.open({
                          pathname: '/venue/[id]',
                          params: { id, ...(stop ? { offer: stop.offer.id } : {}) },
                        });
                      }}
                    />
                  )}
                </ExpandableMap>
              </View>
            )}
            {plan && (
              <>
                <View className="mt-3">
                  <RouteItinerary
                    plan={visiblePlan!}
                    barToBar={routeEndsAtStops(plan)}
                    currency={cityConfig.currency}
                    dismissDisabled={gpsBusy || saving || (suggest && !validLimits)}
                    onDismiss={(id) =>
                      void findRoute([...new Set([...excludedVenueIdsRef.current, id])])
                    }
                    onStop={(id, offer) =>
                      appNavigation.open({
                        pathname: '/venue/[id]',
                        params: { id, offer },
                      })
                    }
                  />
                </View>
                <View className="mt-3 flex-row flex-wrap gap-2">
                  <Button
                    variant="outline"
                    className="min-h-11 min-w-0 flex-1 py-2"
                    disabled={busy || !planIsCurrent}
                    onPress={() =>
                      void Linking.openURL(
                        walkingDirectionsUrl(plan, mapsPlatform() === 'apple' ? 'apple' : 'google'),
                      )
                    }
                  >
                    <Footprints size={17} color={colors.foreground} />
                    <Text numberOfLines={1}>{t('Open walking directions')}</Text>
                  </Button>
                  {/* Nobody knows a distance up front, but anyone can tell a route is too far. */}
                  {guided && planIsCurrent && plan.walk.distance > 400 && (
                    <Button
                      variant="outline"
                      className="min-h-11 py-2"
                      disabled={!canPlan}
                      onPress={shorterWalk}
                    >
                      <Text>{t('Shorter walk')}</Text>
                    </Button>
                  )}
                  {excludedVenueIds.length > 0 && (
                    <Button
                      variant="outline"
                      className="min-h-11 py-2"
                      disabled={!canPlan}
                      onPress={() => void findRoute([])}
                    >
                      <RotateCcw size={15} color={colors.foreground} />
                      <Text>{t('Include dismissed pubs')}</Text>
                    </Button>
                  )}
                </View>
                {!guided && !readonly && plan.stops.length > 0 && (
                  <Button
                    className="mt-3"
                    disabled={added || busy || !planIsCurrent}
                    onPress={addSuggestion}
                  >
                    {added ? (
                      <Check size={17} color={colors.primaryForeground} />
                    ) : (
                      <Plus size={17} color={colors.primaryForeground} />
                    )}
                    <Text>{added ? t('Added to Tonight') : t('Add to Tonight')}</Text>
                  </Button>
                )}
                {!readonly && (
                  <Accordion
                    type="single"
                    collapsible
                    value={saveOpen ? 'save' : ''}
                    onValueChange={(value) => setSaveOpen(value === 'save')}
                    className="mt-3 rounded-xl border border-border bg-card px-3"
                  >
                    <AccordionItem value="save" className="border-0">
                      <AccordionTrigger
                        className="min-h-11 items-center py-2"
                        accessibilityLabel={t('Save & share')}
                      >
                        <Text>{t('Save & share')}</Text>
                      </AccordionTrigger>
                      <AccordionContent className="pb-3">
                        <View className="gap-2">
                          {hasGpsRouteEndpoint(plan) && (
                            <Text className="text-sm text-muted-foreground">
                              {t('Routes using your GPS position are personal only.')}{' '}
                              {t(GPS_ROUTE_SHARING_ERROR)}
                            </Text>
                          )}
                          <Input
                            accessibilityLabel={t('Saved route name')}
                            maxLength={100}
                            editable={!savedId && !saving}
                            value={routeName}
                            onChangeText={setRouteName}
                            placeholder={plan.start.name + ' → ' + plan.end.name}
                          />
                          <Button
                            disabled={
                              busy ||
                              !planIsCurrent ||
                              saving ||
                              !!savedId ||
                              hasGpsRouteEndpoint(plan)
                            }
                            onPress={() => void save()}
                          >
                            {saving ? (
                              <ActivityIndicator color={colors.primaryForeground} />
                            ) : savedId ? (
                              <Check size={16} color={colors.primaryForeground} />
                            ) : (
                              <Plus size={16} color={colors.primaryForeground} />
                            )}
                            <Text>
                              {saving
                                ? t('Saving…')
                                : savedId
                                  ? t('Saved')
                                  : shared
                                    ? t('Save route')
                                    : t('Save with friends')}
                            </Text>
                          </Button>
                          {/* Beside the button: the page's own error line is far above. */}
                          {!!saveError && (
                            <Text accessibilityRole="alert" className="text-sm text-destructive">
                              {t(saveError)}
                            </Text>
                          )}
                          {!busy && planIsCurrent && !!savedId && (
                            <RouteShareButton
                              invite={invite}
                              name={routeName || plan.start.name + ' → ' + plan.end.name}
                            />
                          )}
                        </View>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                )}
                {readonly && !busy && planIsCurrent && !!savedId && (
                  <View className="mt-5">
                    <RouteShareButton
                      invite={invite}
                      name={routeName || plan.start.name + ' → ' + plan.end.name}
                    />
                  </View>
                )}
              </>
            )}
          </>
        )}
        {!guided && !initialSaved && <SavedRoutes />}
      </ScreenScroll>
      {answered && (
        <View className="border-t border-border bg-card" style={{ paddingBottom: insets.bottom }}>
          <View className="w-full max-w-[760px] flex-row gap-3 self-center px-4 py-3">
            {busy ? (
              <Button
                variant="outline"
                className="flex-1"
                onPress={() => {
                  request.current?.abort();
                  setBusy(false);
                }}
              >
                <Text>{t('Cancel')}</Text>
              </Button>
            ) : (
              <>
                {!nearby && (
                  <Button
                    variant="outline"
                    className="flex-1"
                    disabled={!canPlan}
                    onPress={() => void findRoute()}
                  >
                    <Text numberOfLines={1}>{t('Another route')}</Text>
                  </Button>
                )}
                {done ? (
                  <Button className="flex-1" onPress={() => appNavigation.back()}>
                    <Check size={17} color={colors.primaryForeground} />
                    <Text numberOfLines={1}>{t('Done')}</Text>
                  </Button>
                ) : (
                  !readonly && (
                    <Button className="flex-1" disabled={!ready} onPress={addSuggestion}>
                      <Plus size={17} color={colors.primaryForeground} />
                      <Text numberOfLines={1}>{t('Add to Tonight')}</Text>
                    </Button>
                  )
                )}
              </>
            )}
          </View>
        </View>
      )}
    </Screen>
  );
}
