"""Discover independent Oslo bar candidates from the Geofabrik OSM extract.
Run: uv run --no-project --with osmium python scripts/discover-osm.py INPUT.pbf
"""
import osmium,json,sys,pathlib
class Bars(osmium.SimpleHandler):
 def __init__(self):super().__init__();self.rows=[]
 def node(self,n):
  t=dict(n.tags)
  if t.get('amenity') not in ('bar','pub','nightclub') or not t.get('name'):return
  if not(59.80<n.location.lat<60.04 and 10.58<n.location.lon<10.98):return
  self.rows.append({'osmId':'node/'+str(n.id),'name':t['name'],'latitude':n.location.lat,'longitude':n.location.lon,'address':' '.join(filter(None,[t.get('addr:street'),t.get('addr:housenumber'),t.get('addr:postcode'),'Oslo'])),'website':t.get('website') or t.get('contact:website'),'menuUrl':t.get('website:menu') or t.get('contact:menu'),'openingHours':t.get('opening_hours'),'source':'https://www.openstreetmap.org/node/'+str(n.id)})
h=Bars()
for n in osmium.FileProcessor(sys.argv[1],osmium.osm.NODE).with_filter(osmium.filter.TagFilter(('amenity','bar'),('amenity','pub'),('amenity','nightclub'))): h.node(n)
pathlib.Path('data').mkdir(exist_ok=True);pathlib.Path('data/osm-candidates.json').write_text(json.dumps({'source':'https://download.geofabrik.de/europe/norway/ostlandet.html','license':'ODbL, © OpenStreetMap contributors','note':'Discovery candidates, not price evidence. Nodes only; bounded Oslo urban area.','venues':h.rows},ensure_ascii=False,indent=2));print('Independent OSM candidates:',len(h.rows),'with websites:',sum(bool(x['website']) for x in h.rows))
