/** OS locale/region, independent of the app's translation preference. No location permission. */
export function regionalLocale(
  languageTag: string | undefined,
  region: string | null | undefined,
  fallback = 'en-GB',
) {
  if (!languageTag) return fallback;
  let candidate = languageTag;
  if (region && /^(?:[a-z]{2}|\d{3})$/i.test(region)) {
    const parts = languageTag.split('-');
    let prefix = parts.shift()!;
    if (/^[a-z]{4}$/i.test(parts[0] ?? '')) prefix += '-' + parts.shift();
    if (/^(?:[a-z]{2}|\d{3})$/i.test(parts[0] ?? '')) parts.shift();
    candidate = `${prefix}-${region.toUpperCase()}${parts.length ? '-' + parts.join('-') : ''}`;
  }
  try {
    new Intl.DateTimeFormat(candidate).format();
    return candidate;
  } catch {
    return fallback;
  }
}
