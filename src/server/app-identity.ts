import { getDb } from '@/db';
import { appName } from '@/lib/app-name';
import { iconLookFrom, type IconLook } from '@/lib/app-icon';

/**
 * The app's name and icon look, after the saved settings are loaded (an installer copy keeps them
 * in its database, bug #34). For pages and routes that run before anything else opened the database.
 */
export async function appIdentity(): Promise<{ name: string; look: IconLook }> {
  await getDb();
  const name = appName();
  return { name, look: iconLookFrom(process.env, name) };
}
