import { NextResponse } from "next/server"
import { getMobileAppLinks } from "@/lib/mobileAppDownloads"
import { PUBLISHED_ANDROID_PLAY_RELEASE } from "@/lib/androidPlayRelease"

/**
 * Keep the legacy website APK signal for already-installed APK clients.
 * New Android clients read only androidPlay, which advances independently
 * after a release is actually available in Google Play production.
 */
export const dynamic = "force-dynamic"

export function GET() {
  const apk = getMobileAppLinks().androidApk
  const match = apk.href?.match(/-(\d+\.\d+\.\d+)-v(\d+)\.apk$/i)
  const android = apk.href && match
    ? { versionName: match[1], versionCode: Number(match[2]), url: apk.href, sha256: apk.sha256 }
    : null
  return NextResponse.json(
    { android, androidPlay: PUBLISHED_ANDROID_PLAY_RELEASE },
    { headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } },
  )
}
