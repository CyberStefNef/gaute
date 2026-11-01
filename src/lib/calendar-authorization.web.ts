export function calendarReturnTarget(): 'web' {
  return 'web';
}
export async function openCalendarAuthorization(url: string) {
  window.location.assign(url);
  return true;
}
