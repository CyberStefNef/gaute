import { Directory } from 'expo-file-system';

/** Write directly into a user-selected directory; no backup/import or identity credentials. */
export async function saveDataExport(text: string, filename: string) {
  const directory = await Directory.pickDirectoryAsync();
  const file = directory.createFile(filename, 'application/json');
  try {
    await file.write(text);
    if ((await file.text()) !== text) throw Error('Export verification failed.');
  } catch (error) {
    try {
      file.delete();
    } catch {
      /* A failed partial export is never announced as saved. */
    }
    throw error;
  }
}
