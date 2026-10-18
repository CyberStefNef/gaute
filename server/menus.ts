import { registerBeer } from './beer-types';
import { db } from './db';
type Check = {
  match: string;
  url: string;
  parse?: (text: string) => { beer: string; price: number; ml: number }[];
};
export const menuChecks: Check[] = [
  {
    match: 'Kulturhuset',
    url: 'https://www.kulturhusetioslo.no/kulturhuset-meny',
    parse: (t) => {
      const m = t.match(/Hansa\s*0,25\s*\/\s*0,5L:\s*\d+,?-?\s*\/\s*(\d+)/i);
      return m ? [{ beer: 'Hansa (draught)', price: +m[1], ml: 500 }] : [];
    },
  },
  {
    match: 'Underbar',
    url: 'https://www.underbar.no/l-og-cider',
    parse: (t) => {
      const m = t.match(/FATØL\s*0,5L\s*\/\s*0,25L[\s\S]*?RINGNES\s*[-–]\s*(\d+)/i);
      return m ? [{ beer: 'Ringnes (draught)', price: +m[1], ml: 500 }] : [];
    },
  },
  { match: 'Postkontoret', url: 'https://www.pktoyen.no/drikkemeny' },
  { match: 'Phuket', url: 'https://thaisushiexpress.no/' },
  { match: 'SIP Oslo', url: 'https://www.sipbar.no/' },
  { match: "Doug's Hamburgers Aker", url: 'https://www.dougshamburgers.com/menu' },
  { match: 'Los Tacos Torggata', url: 'https://www.lostacos.no/meny' },
  { match: 'Beer Palace', url: 'https://www.beerpalace.no/tap-menu' },
  { match: 'Den Gamle Major', url: 'https://gamlemajor.no/drikke/' },
];
export function readable(html: string) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}
export async function syncMenus(fetchPage: (url: string) => Promise<string>) {
  for (const check of menuChecks) {
    const venues = db
      .prepare('SELECT id FROM venues WHERE name LIKE ?')
      .all('%' + check.match + '%') as { id: string }[];
    if (!venues.length) continue;
    try {
      const text = readable(await fetchPage(check.url));
      const items = check.parse?.(text) || [];
      if (items.some((x) => x.price < 20 || x.price > 400 || x.ml < 200 || x.ml > 1000))
        throw new Error('Menu value out of range');
      const now = new Date().toISOString();
      for (const venue of venues) {
        const visualReview = db
          .prepare(
            'SELECT status FROM menu_reviews WHERE venue_id=? ORDER BY observed_at DESC LIMIT 1',
          )
          .get(venue.id) as { status: string } | undefined;
        // A text scraper cannot supersede a visually checked menu, including image-only prices.
        // Keep its source, check date and trusted offers until another visual review replaces it.
        if (visualReview?.status === 'menu-price-verified') continue;
        // Only replace after a successful parse. Never invent prices from a menu that lacks them.
        if (items.length) {
          db.exec('BEGIN IMMEDIATE');
          try {
            db.prepare("DELETE FROM offers WHERE venue_id=? AND source_kind='menu'").run(venue.id);
            for (const [i, o] of items.entries())
              db.prepare(
                'INSERT OR REPLACE INTO offers(id,venue_id,beer,price,ml,checked_at,condition,source,source_kind,beer_type_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
              ).run(
                'menu-' + venue.id + '-' + i,
                venue.id,
                o.beer,
                o.price,
                o.ml,
                now,
                'Regular menu price',
                check.url,
                'menu',
                registerBeer(db, o.beer),
              );
            db.exec('COMMIT');
          } catch (e) {
            db.exec('ROLLBACK');
            throw e;
          }
        }
        if (items.length || !visualReview)
          db.prepare('UPDATE venues SET menu_url=?,menu_status=?,menu_checked_at=? WHERE id=?').run(
            check.url,
            items.length
              ? 'Price and beer checked on published menu'
              : 'Menu/site checked; cheapest beer price not published in readable text',
            now,
            venue.id,
          );
      }
    } catch (e) {
      console.error('Menu check:', check.url, String(e));
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}
