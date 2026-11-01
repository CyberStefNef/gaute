import * as Clipboard from 'expo-clipboard';

/** The web module resolves false instead of rejecting when a browser denies the write. */
export async function copyText(text: string) {
  if (!(await Clipboard.setStringAsync(text))) throw new Error('Copy failed');
}
