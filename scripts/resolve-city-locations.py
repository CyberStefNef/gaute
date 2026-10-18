"""Find unresolved venue locations in downloaded OSM data; writes review candidates.

uv run --no-project --with osmium --with shapely python scripts/resolve-city-locations.py
No external geocoder is called and no candidate is automatically published.
"""
import json
import pathlib
import re
import unicodedata
from collections import defaultdict

import osmium
from shapely.geometry import shape

ROOT = pathlib.Path(__file__).resolve().parents[1]


def normalized(value):
    value = value.lower().replace('ø', 'o').replace('æ', 'ae')
    return re.sub(r'[^a-z0-9]', '', unicodedata.normalize('NFD', value).encode('ascii', 'ignore').decode())


class Locations(osmium.SimpleHandler):
    def __init__(self, venues):
        super().__init__()
        self.venues = venues
        self.names = defaultdict(list)
        self.addresses = defaultdict(list)
        self.matches = []
        self.factory = osmium.geom.GeoJSONFactory()
        for venue in venues:
            self.names[normalized(venue['name'])].append(venue)
            address = venue['address'].split(',')[0]
            if re.search(r'\d', address):
                self.addresses[normalized(address)].append(venue)

    def candidates(self, tags):
        address = normalized(tags.get('addr:street', '') + tags.get('addr:housenumber', ''))
        rows = [(venue, 'exact-street-and-house-number') for venue in self.addresses.get(address, [])]
        rows += [(venue, 'exact-venue-name') for venue in self.names.get(normalized(tags.get('name', '')), [])]
        return rows

    def save(self, tags, matches, kind, identifier, lat, lon):
        for venue, method in matches:
            self.matches.append({'venueId': venue['id'], 'name': venue['name'], 'address': venue['address'],
                                 'matchType': method, 'latitude': lat, 'longitude': lon,
                                 'source': f'https://www.openstreetmap.org/{kind}/{identifier}',
                                 'mappedName': tags.get('name'), 'mappedAddress': ' '.join(filter(None, [tags.get('addr:street'), tags.get('addr:housenumber'), tags.get('addr:city')])),
                                 'website': tags.get('website') or tags.get('contact:website'),
                                 'note': 'Review candidate only. An address/building map point does not establish a surveyed entrance, current operation or the live position of a ship.'})

    def node(self, node):
        tags = dict(node.tags)
        matches = self.candidates(tags)
        if matches and node.location.valid():
            self.save(tags, matches, 'node', node.id, node.location.lat, node.location.lon)

    def way(self, way):
        tags = dict(way.tags)
        matches = self.candidates(tags)
        if not matches:
            return
        try:
            geometry = shape(json.loads(self.factory.create_linestring(way)))
            point = geometry.interpolate(.5, normalized=True)
            self.save(tags, matches, 'way', way.id, point.y, point.x)
        except Exception:
            pass


for city, source in [('gothenburg', 'Goeteborg'), ('copenhagen', 'Copenhagen')]:
    venues = json.loads((ROOT / f'src/data/{city}.json').read_text())
    missing = [venue for venue in venues if venue.get('latitude') is None or venue.get('longitude') is None]
    # Unlocated Frederiksberg licence rows are deliberately held outside the
    # app catalogue. Include them in location review rather than missing them.
    if city == 'copenhagen':
        candidates = ROOT / 'output/city-inventories/frederiksberg-licence-candidates.json'
        if candidates.exists():
            for row in json.loads(candidates.read_text()):
                if row.get('name') and row.get('address') and (row.get('latitude') is None or row.get('longitude') is None):
                    identifier = 'copenhagen-frederiksberg-' + row['sourceId']
                    if not any(venue['id'] == identifier for venue in missing):
                        missing.append({'id': identifier, 'name': row['name'], 'address': row['address']})
    handler = Locations(missing)
    if missing:
        handler.apply_file(str(ROOT / f'output/city-inventories/{source}.osm.pbf'), locations=True,
                           filters=[osmium.filter.KeyFilter('name', 'addr:street')])
    destination = ROOT / f'output/city-inventories/{city}-location-candidates.json'
    destination.write_text(json.dumps({'city': city, 'missing': len(missing), 'matches': handler.matches}, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'city': city, 'missing': len(missing), 'matchedVenues': len({row['venueId'] for row in handler.matches}), 'candidates': len(handler.matches)}), flush=True)
