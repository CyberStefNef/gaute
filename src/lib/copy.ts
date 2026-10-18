// Hide known audit boilerplate without changing offer eligibility or stored evidence.
const routineConditions = new Set([
  'Prisen er alltid gyldig',
  'Gyldig når ingen annen pris gjelder',
  'Regular menu price',
  'Regular menu price · No special restriction published on the bar menu',
  'Regular menu price · Regular published on-premises price; no time restriction displayed.',
  'Regular menu price · Regular menu price; no special time restriction displayed.',
  'Regular menu price · No special time or purchase condition displayed; available at observation.',
  'Regular menu price · No special time restriction stated on public menu. Alcoholic drinks excluded from discounts.',
  'Regular menu price · Regular on-premises menu price; no time or purchase condition displayed.',
  'Regular menu price · Regular published on-premises price; explicit 0.5 litre alternative on same visually checked menu.',
  'Regular menu price · Regular menu price; explicitly published1.5L serving. Large serving, not an actual half-litre.',
  'Regular menu price · Dine in selected. No special time/purchase condition in product card or detail; ordering page observed at current time.',
]);
export function conditionLabel(condition: string) {
  if (routineConditions.has(condition.trim())) return '';
  if (
    condition ===
    'Regular menu price · Published bar price example:0.5L124kr. No special day or time restriction displayed.'
  )
    return 'Example price';
  return condition
    .replace(/^Regular menu price · /, '')
    .replace(/^Gyldig /, '')
    .replace(/Published menu served\s*/i, 'Served ')
    .replace(/\s*\((?:dates|dates\/identity|no dates)[^)]*published\)/gi, '')
    .split(/;| · /)
    .map((part) => part.trim())
    .filter(
      (part) =>
        part &&
        !/^(?:Regular menu(?: price)?|Ordinær menypris|ingen tidsavgrenset rabatt oppgitt\.?|Dispensing format unconfirmed|published on-premises glass price|published winter menu.*|menu valid from.*|exact service hours not published.*|eligibility details not published|availability (?:must be confirmed|unconfirmed)|confirm current availability)$/i.test(
          part,
        ),
    )
    .join('; ');
}
export const PRICE_REFRESH_FAILED = 'Price refresh failed';
// Price loading and retry belong to the empty state or the refresh menu. Keep
// the header available for notices that affect saving personal data.
export const needsSyncNotice = (message: string) =>
  !['', 'Saved prices', 'Prices synced', 'Loading prices…', PRICE_REFRESH_FAILED].includes(message);
