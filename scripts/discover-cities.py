"""Extract all food/drink venue nodes, ways and relations from city OSM PBFs.

uv run --no-project --with osmium --with shapely python scripts/discover-cities.py
Uses downloaded BBBike extracts in output/city-inventories. No prices are inferred.
"""
import datetime
import hashlib
import json
import pathlib
from collections import Counter

import osmium
from shapely.geometry import Point, shape, mapping
from shapely.ops import unary_union

ROOT = pathlib.Path(__file__).resolve().parents[1]
RAW = ROOT / 'output/city-inventories'
AMENITIES = {'bar', 'pub', 'nightclub', 'biergarten', 'restaurant', 'cafe', 'food_court'}
AT = datetime.datetime.now(datetime.timezone.utc).isoformat()


class Venues(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.rows = {}
        self.boundaries = []
        self.factory = osmium.geom.GeoJSONFactory()
        self.errors = []

    def save(self, kind, source_id, tags, latitude=None, longitude=None):
        if tags.get('amenity') not in AMENITIES:
            return
        key = f'{kind}/{source_id}'
        self.rows[key] = {'osmId': key, 'name': tags.get('name'), 'latitude': latitude,
                          'longitude': longitude, 'tags': tags,
                          'source': f'https://www.openstreetmap.org/{key}'}

    def node(self, node):
        tags = dict(node.tags)
        if tags.get('amenity') in AMENITIES:
            self.save('node', node.id, tags, node.location.lat if node.location.valid() else None,
                      node.location.lon if node.location.valid() else None)

    def way(self, way):
        tags = dict(way.tags)
        if tags.get('amenity') not in AMENITIES:
            return
        try:
            geometry = shape(json.loads(self.factory.create_linestring(way)))
            point = geometry.interpolate(.5, normalized=True)
            self.save('way', way.id, tags, point.y, point.x)
        except Exception as error:
            self.save('way', way.id, tags)
            self.errors.append({'id': f'way/{way.id}', 'error': str(error)})

    def relation(self, relation):
        self.save('relation', relation.id, dict(relation.tags))

    def area(self, area):
        tags = dict(area.tags)
        boundary = tags.get('boundary') == 'administrative' and (
            tags.get('ref:scb') == '1480' or tags.get('name') in (
                'Göteborgs kommun', 'Københavns Kommune', 'Frederiksberg Kommune'))
        if not boundary and tags.get('amenity') not in AMENITIES:
            return
        kind = 'way' if area.from_way() else 'relation'
        try:
            geometry = shape(json.loads(self.factory.create_multipolygon(area)))
            if boundary:
                self.boundaries.append({'type': 'Feature', 'geometry': mapping(geometry),
                                        'properties': {**tags, 'osmId': f'{kind}/{area.orig_id()}'}})
            else:
                point = geometry.representative_point()
                self.save(kind, area.orig_id(), tags, point.y, point.x)
        except Exception as error:
            self.errors.append({'id': f'{kind}/{area.orig_id()}', 'error': str(error)})


def official_boundary(city, fallback):
    if city == 'copenhagen':
        features = json.loads((RAW / 'copenhagen-municipality.geojson').read_text())['features']
        features = [feature for feature in features if feature['properties'].get('kommunekode') == '0101']
        features += json.loads((RAW / 'frederiksberg-municipality.geojson').read_text())['features']
        return unary_union([shape(feature['geometry']) for feature in features]), 'Official Copenhagen and Frederiksberg municipal polygons'
    municipal = RAW / 'gothenburg-municipality.geojson'
    if municipal.exists():
        features = json.loads(municipal.read_text())['features']
        return unary_union([shape(feature['geometry']) for feature in features]), 'Official Göteborg municipal polygon from Trafikverket, WGS84 (Kommunkod1480)'
    features = [feature for feature in fallback if feature['properties'].get('ref:scb') == '1480']
    if features:
        return unary_union([shape(feature['geometry']) for feature in features]), 'OSM administrative municipality relation as included in city extract'
    return None, 'No municipality polygon available; candidates retain extract scope for later boundary review'


def main():
    for city, export in [('gothenburg', 'Goeteborg'), ('copenhagen', 'Copenhagen')]:
        source = RAW / f'{export}.osm.pbf'
        handler = Venues()
        handler.apply_file(str(source), locations=True, idx='flex_mem')
        boundary, boundary_note = official_boundary(city, handler.boundaries)
        venues = []
        outside = []
        for row in handler.rows.values():
            if boundary is not None and row['latitude'] is not None and not boundary.covers(Point(row['longitude'], row['latitude'])):
                outside.append(row['osmId'])
                continue
            tags = row['tags']
            row.update({'website': tags.get('website') or tags.get('contact:website'),
                        'menuUrl': tags.get('website:menu') or tags.get('contact:menu') or tags.get('menu'),
                        'openingHours': tags.get('opening_hours'),
                        'address': ' '.join(filter(None, [tags.get('addr:street'), tags.get('addr:housenumber'), tags.get('addr:postcode'), tags.get('addr:city')])),
                        'beerEvidence': tags.get('amenity') in {'bar', 'pub', 'nightclub', 'biergarten'} or tags.get('alcohol') in {'yes', 'served', 'beer'} or bool(tags.get('brewery') or tags.get('drink:beer'))})
            venues.append(row)
        result = {'city': city, 'checkedAt': AT,
                  'source': f'https://download.bbbike.org/osm/bbbike/{export}/{export}.osm.pbf',
                  'sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
                  'license': 'ODbL; © OpenStreetMap contributors',
                  'scope': boundary_note,
                  'note': 'Every food/drink candidate is retained. OSM discovery is not price verification or proof of present operation. Restaurant/cafe records need beer evidence before being treated as beer-serving venues.',
                  'counts': dict(Counter(row['tags'].get('amenity') for row in venues)),
                  'outsideMunicipalBoundary': outside, 'geometryErrors': handler.errors,
                  'venues': sorted(venues, key=lambda row: row['osmId'])}
        (ROOT / f'data/{city}-discovery.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
        if handler.boundaries:
            (RAW / f'{city}-osm-boundaries.geojson').write_text(json.dumps({'type': 'FeatureCollection', 'features': handler.boundaries}, ensure_ascii=False))
        print(json.dumps({'city': city, 'candidates': len(venues), 'counts': result['counts'],
                          'outside': len(outside), 'websites': sum(bool(row['website']) for row in venues),
                          'hours': sum(bool(row['openingHours']) for row in venues), 'scope': boundary_note}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
