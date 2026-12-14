import { Linking, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

const VERSION_URL = 'https://www.carmazium.com/api/app-version';
const PRODUCTION_PACKAGE = 'uk.carmazium.app';
export const GOOGLE_PLAY_URL = 'https://play.google.com/store/apps/details?id=uk.carmazium.app';

export interface AvailableUpdate {
  versionName: string;
  versionCode: number;
  url: string;
}

type NativePlayStore = {
  readonly packageName: string;
  readonly versionCode: number;
  openCarMaziumPage(): Promise<void>;
};

function nativePlayStore(): NativePlayStore | null {
  if (Platform.OS !== 'android') return null;
  try { return requireOptionalNativeModule<NativePlayStore>('CarMaziumPlayStore'); }
  catch { return null; } // Expo Go and other runtimes without this Android module.
}

export function currentVersionCode(): number {
  // PackageManager describes the installed binary; Expo metadata may be stale.
  const installed = Number(nativePlayStore()?.versionCode);
  return Number.isSafeInteger(installed) && installed > 0 && installed <= 2147483647 ? installed : 0;
}

/** All customer Android builds use Google Play, including website installations. */
export function canCheckForUpdates(): boolean {
  return nativePlayStore()?.packageName === PRODUCTION_PACKAGE;
}

export function isTrustedAndroidPlayRelease(value: unknown): value is AvailableUpdate {
  if (!value || typeof value !== 'object') return false;
  const release = value as Partial<AvailableUpdate>;
  return Number.isSafeInteger(release.versionCode) && !!release.versionCode &&
    release.versionCode > 0 && release.versionCode <= 2147483647 &&
    typeof release.versionName === 'string' && /^\d+\.\d+\.\d+$/.test(release.versionName) &&
    release.url === GOOGLE_PLAY_URL;
}

export type UpdateCheckStatus =
  | { status: 'available'; update: AvailableUpdate }
  | { status: 'up-to-date'; versionCode: number }
  | { status: 'unsupported' }
  | { status: 'error'; message: string };

/** Never infer Google Play availability from a website APK or a candidate build. */
export async function checkForUpdateStatus(): Promise<UpdateCheckStatus> {
  if (!canCheckForUpdates()) return { status: 'unsupported' };
  const installed = currentVersionCode();
  if (!installed) return { status: 'error', message: 'The installed version could not be read. Open Google Play to check for updates.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(VERSION_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return { status: 'error', message: 'Could not contact CarMazium updates. Please try again or open Google Play.' };
    const body = (await res.json()) as { androidPlay?: unknown } | null;
    if (!isTrustedAndroidPlayRelease(body?.androidPlay)) {
      return { status: 'error', message: 'Google Play release details could not be verified. Try again or open Google Play.' };
    }
    return body.androidPlay.versionCode > installed
      ? { status: 'available', update: body.androidPlay }
      : { status: 'up-to-date', versionCode: installed };
  } catch {
    return { status: 'error', message: 'Could not check for updates. Check your connection or open Google Play.' };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  const result = await checkForUpdateStatus();
  return result.status === 'available' ? result.update : null;
}

/** Fixed Google Play destination; this function never downloads or installs an APK. */
export async function openGooglePlay(): Promise<void> {
  if (!canCheckForUpdates()) throw new Error('Google Play updates are available in the customer Android app.');
  try {
    const playStore = nativePlayStore();
    if (playStore) {
      // The Android module pins the intent to com.android.vending. A generic
      // market:// link could be handled by a different store application.
      await playStore.openCarMaziumPage();
      return;
    }
  } catch { /* Google Play may be missing or disabled; keep the official web fallback. */ }
  try {
    await Linking.openURL(GOOGLE_PLAY_URL);
  } catch {
    throw new Error('Could not open Google Play. Open the Play Store and search for CarMazium.');
  }
}
