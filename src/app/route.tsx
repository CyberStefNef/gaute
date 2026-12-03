import { useShallow } from 'zustand/react/shallow';
import { useVisibleVenues } from '@/lib/use-venue-catalogue';
import { useCatalogueData, useCatalogueStatus } from '@/lib/catalogue-provider';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { routeVenueAccess } from '@/lib/route-venue-access';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Card } from '@/components/ui/card';
import { useLocalUsage } from '@/lib/local-usage';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Linking, View } from 'react-native';
import { Screen, ScreenScroll, EmptyState } from '@/components/screen';
import { RisingSheet, RisingSheetHeader } from '@/components/rising-sheet';
import { useLocalSearchParams } from 'expo-router';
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
  ROUTE_GUIDE_DONE,
  ROUTE_GUIDE_KEY,
  ROUTE_GUIDE_START_LABELS,
  ROUTE_GUIDE_STARTS,
  routeGuideAnswers,
  type RouteGuideAnswers,
  type RouteGuideStart,
} from '@/lib/route-guide';
import { readState, writeState } from '@/lib/storage';
import { RouteSummary, RouteItinerary } from '@/components/route-itinerary';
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
import type { SavedGroupRoute } from '@/lib/shared-protocol';
import { isRoutePlan, savedRouteInvite } from '@/lib/route-sharing';
import { GPS_ROUTE_SHARING_ERROR, hasGpsRouteEndpoint } from '@/lib/route-privacy';
import { useStore } from '@/lib/store';
import { getPosition } from '@/lib/location';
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
import { searchRouteSuggestions } from '@/lib/route-suggestions';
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
  const { saved } = useLocalSearchParams<{ saved?: string }>(),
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
  return <RoutePlanner key={route?.id || 'new'} initialSaved={route} city={city} />;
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
          dismissDisabled
          onDismiss={() => {}}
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
  city: initialCity,
}: {
  initialSaved?: SavedGroupRoute;
  city: CityId;
}) {
  const citiesRevision = useCitiesRevision();
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const usage = useLocalUsage();
  const {
    showRestrictedVenues,
    setCity,
    add,
    shared,
    shareUrl,
    saveRoute,
    readonly,
    remainingSlots,
    sharedError,
  } = useStore(
    useShallow((state) => ({
      showRestrictedVenues: state.showRestrictedVenues,
      setCity: state.setCity,
      add: state.add,
      shared: state.shared,
      shareUrl: state.shareUrl,
      saveRoute: state.saveRoute,
      readonly: state.readonly,
      remainingSlots: state.remainingSlots,
      sharedError: state.sharedError,
    })),
  );
  const catalogue = useCatalogueData();
  const visibleVenues = useVisibleVenues();
  const { refreshing, cataloguePaused } = useCatalogueStatus();
  const initialPlan = initialSaved?.plan;
  // A new route starts with Gaute's questions; a saved one opens in the full planner.
  const [guided, setGuided] = useState(!initialSaved);
  const [guideStep, setGuideStep] = useState<number>();
  const [guideAnswered, setGuideAnswered] = useState(false);
  const [guidePlanned, setGuidePlanned] = useState(false);
  const [near, setNear] = useState<RouteGuideStart>('any');
  const anchor = useRef<{ latitude: number; longitude: number; city: CityId }>(undefined);
  const [suggestCity, setSuggestCity] = useState(initialCity);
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
  const city = suggest ? suggestCity : cityForRoutePlace(start)?.id || initialCity;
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
  /** Finds the city and point a suggested night starts near. The point never joins the route. */
  async function locateAnchor() {
    Keyboard.dismiss();
    setGpsBusy(true);
    setError('');
    try {
      const position = await getPosition();
      const found = cityAtPosition(position);
      if (!found) throw new Error('Gaute does not cover where you are yet. Choose another start.');
      anchor.current = {
        latitude: position.latitude,
        longitude: position.longitude,
        city: found.id,
      };
      if (found.id !== suggestCity) {
        setSuggestCity(found.id);
        setCity(found.id);
      }
      return anchor.current;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not find your location.');
    } finally {
      setGpsBusy(false);
    }
  }
  async function answerGuide(answer: Partial<RouteGuideAnswers>) {
    // Ask for location at the question that needs it, so a refusal can pick another start.
    if (answer.start === 'me' && !(await locateAnchor())) return;
    invalidate();
    if (answer.start) setNear(answer.start);
    if (answer.stops) setStops(answer.stops);
    if (answer.km) setMaxWalk(String(answer.km));
    const step =
      guideAnswered || guideStep === ROUTE_GUIDE_DONE - 1 ? ROUTE_GUIDE_DONE : (guideStep ?? 0) + 1;
    setGuideStep(step);
    if (step !== ROUTE_GUIDE_DONE) return;
    setGuideAnswered(true);
    const answers = { start: near, stops, km: positiveDecimal(maxWalk), ...answer };
    void writeState(ROUTE_GUIDE_KEY, answers).catch(() => {});
    void findRoute(excludedVenueIdsRef.current, answers);
  }
  /** Plans from the form, or from answers Gaute just received and this render has not seen. */
  async function findRoute(exclusions = excludedVenueIdsRef.current, answers?: RouteGuideAnswers) {
    if (suggest && !answers && !validLimits) return;
    const startNear = answers?.start ?? near;
    if (suggest && startNear === 'me' && !anchor.current && !(await locateAnchor())) {
      if (guided) setGuideStep(0);
      return;
    }
    // Bars and prices follow the city the night starts in.
    const searchCity = suggest && startNear === 'me' ? anchor.current!.city : city;
    const searchVenues =
      searchCity === city
        ? venues
        : visibleVenues.filter((venue) => cityForVenue(venue).id === searchCity);
    if (suggest && !searchVenues.length && refreshing && !cataloguePaused) return;
    const stopCount = answers?.stops ?? stops;
    const shown = answers ? undefined : plan;
    setGuidePlanned(true);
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
        const cached = suggestionSearch.current;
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
                    excludedVenueIds: exclusions,
                    near:
                      startNear === 'me'
                        ? anchor.current
                        : startNear === 'centre'
                          ? CITIES[searchCity].center
                          : undefined,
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
        if (!result) {
          setSuggestionMessage(
            shown
              ? 'No more route ideas found.'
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
  async function save() {
    if (!plan || !planIsCurrent || readonly || busy) return;
    if (hasGpsRouteEndpoint(plan)) {
      setError(t(GPS_ROUTE_SHARING_ERROR));
      return;
    }
    const savingVersion = version.current;
    setSaving(true);
    setError('');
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
        setError(e instanceof Error ? e.message : 'Could not save the route.');
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    if (initialSaved) return;
    let alive = true;
    void readState<unknown>(ROUTE_GUIDE_KEY)
      .catch(() => null)
      .then((saved) => {
        if (!alive) return;
        const answers = routeGuideAnswers(saved);
        if (answers) {
          setNear(answers.start);
          setStops(answers.stops);
          setMaxWalk(String(answers.km));
          setGuideAnswered(true);
        }
        setGuideStep(answers ? ROUTE_GUIDE_DONE : 0);
      });
    return () => {
      alive = false;
    };
  }, [initialSaved]);
  // A question takes the whole page; the route returns with the answers.
  const asking = guided && guideStep !== ROUTE_GUIDE_DONE;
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
      <ScreenScroll contentContainerStyle={{ paddingTop: 12 }}>
        {guided ? (
          guideStep !== undefined && (
            <RouteGuide
              answers={{ start: near, stops: Math.max(2, stops), km: positiveDecimal(maxWalk) }}
              step={guideStep}
              answered={guideAnswered}
              status={
                gpsBusy
                  ? 'locating'
                  : busy
                    ? 'searching'
                    : plan && planIsCurrent
                      ? 'found'
                      : guideAnswered && !guidePlanned
                        ? 'returning'
                        : 'ready'
              }
              message={error ? t(error) : suggestionMessage ? t(suggestionMessage) : undefined}
              onAnswer={(answer) => void answerGuide(answer)}
              onStep={(step) => {
                setError('');
                setGuideStep(step);
              }}
              onAllOptions={() => {
                setError('');
                setGuided(false);
              }}
            />
          )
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
                  setGuideStep(guideAnswered ? ROUTE_GUIDE_DONE : 0);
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
                <ToggleGroup
                  type="single"
                  variant="outline"
                  value={near}
                  accessibilityLabel={t('Start')}
                  className="w-full"
                  onValueChange={(value) => {
                    if (!value || value === near) return;
                    invalidate();
                    setNear(value as RouteGuideStart);
                  }}
                >
                  {ROUTE_GUIDE_STARTS.map((value, i) => (
                    <ToggleGroupItem
                      key={value}
                      value={value}
                      isFirst={i === 0}
                      isLast={i === ROUTE_GUIDE_STARTS.length - 1}
                      className="min-h-11 flex-1 px-1"
                    >
                      <Text>{t(ROUTE_GUIDE_START_LABELS[value])}</Text>
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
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
                <Text className="text-sm text-muted-foreground">
                  {t('One beer per bar, per person')}
                </Text>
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
        {!asking && (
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
              <Text>
                {busy
                  ? t('Finding your walking route…')
                  : t(plan ? (suggest ? 'Suggest another route' : 'Replan route') : 'Plan a route')}
              </Text>
            </Button>
            {busy && (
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
            {excludedVenueIds.length > 0 && (
              <View className="mt-3 flex-row flex-wrap items-center gap-x-3 gap-y-2">
                <Text
                  accessibilityLiveRegion="polite"
                  className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground"
                >
                  {t('Dismissed pubs are excluded from this route.')}
                </Text>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!canPlan}
                  onPress={() => void findRoute([])}
                >
                  <RotateCcw size={15} color={colors.secondaryForeground} />
                  <Text>{t('Include dismissed pubs')}</Text>
                </Button>
              </View>
            )}
            {planIsCurrent && plan && (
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
                <Button
                  variant="outline"
                  className="mt-3 min-h-11 py-2"
                  disabled={busy || !planIsCurrent}
                  onPress={() =>
                    void Linking.openURL(
                      walkingDirectionsUrl(plan, mapsPlatform() === 'apple' ? 'apple' : 'google'),
                    )
                  }
                >
                  <Footprints size={17} color={colors.primary} />
                  <Text>{t('Open walking directions')}</Text>
                </Button>
                {!readonly && plan.stops.length > 0 && (
                  <Button
                    className="mt-3"
                    disabled={added || busy || !planIsCurrent}
                    onPress={() => {
                      if (plan.stops.length > remainingSlots) {
                        setError(
                          t(
                            'This group has room for %{v0} more beers. Start a new group to add this route.',
                            { v0: remainingSlots },
                          ),
                        );
                        return;
                      }
                      setAdded(plan.stops.every((s) => add(s.venue, s.offer)));
                    }}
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
                                  ? t('Added to Tonight')
                                  : shared
                                    ? t('Add to Tonight')
                                    : t('Save with friends')}
                            </Text>
                          </Button>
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
      </ScreenScroll>
    </Screen>
  );
}
