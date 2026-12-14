/**
 * Latest Android release independently verified as available in Google Play
 * production. Verified on 14 December 2026: build 145 (1.0.2), full rollout.
 *
 * Advance this record only after the next production release is published and
 * available to customers. A build, upload, review submission, testing release,
 * partial rollout or website APK publication must not advance this signal.
 *
 * Keep it separate from the website APK settings: migrated Android clients use
 * this record to decide whether Google Play has an update they can install.
 */
export type PublishedAndroidPlayRelease = {
  readonly versionName: string
  readonly versionCode: number
  readonly url: string
}

export const PUBLISHED_ANDROID_PLAY_RELEASE: PublishedAndroidPlayRelease = Object.freeze({
  versionName: "1.0.2",
  versionCode: 145,
  url: "https://play.google.com/store/apps/details?id=uk.carmazium.app",
})
