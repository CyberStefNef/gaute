import type { Venue } from './domain';
import { matchesSearch, searchText, venueSearchText } from './venue-search';
import { visibleVenue } from './venue-access';

export function meetingPlaceMatches(venues: Venue[], query: string, showRestricted = false) {
  if (searchText(query).length < 2) return [];
  return venues
    .filter(
      (venue) =>
        visibleVenue(venue, showRestricted) && matchesSearch(venueSearchText(venue), query),
    )
    .sort(
      (a, b) =>
        Number(searchText(b.name).startsWith(searchText(query))) -
          Number(searchText(a.name).startsWith(searchText(query))) || a.name.localeCompare(b.name),
    )
    .slice(0, 5);
}
