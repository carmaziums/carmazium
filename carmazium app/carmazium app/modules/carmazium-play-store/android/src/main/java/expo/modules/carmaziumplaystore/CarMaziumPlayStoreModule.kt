package expo.modules.carmaziumplaystore

import android.content.Intent
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Opens only CarMazium's official Google Play listing; never an APK installer. */
class CarMaziumPlayStoreModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CarMaziumPlayStore")

    // Read the installed binary, not a potentially stale Expo manifest.
    Constants {
      val context = appContext.reactContext ?: return@Constants emptyMap<String, Any?>()
      @Suppress("DEPRECATION")
      val info = context.packageManager.getPackageInfo(context.packageName, 0)
      @Suppress("DEPRECATION")
      val version = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()
      mapOf("packageName" to context.packageName, "versionCode" to version)
    }

    AsyncFunction("openCarMaziumPage") {
      val intent = Intent(
        Intent.ACTION_VIEW,
        Uri.parse("https://play.google.com/store/apps/details?id=uk.carmazium.app")
      ).setPackage("com.android.vending")
      // No caller-supplied URI or package, private activity name, or install permission.
      // ActivityNotFoundException rejects to JS, which can open the same official web page.
      appContext.throwingActivity.startActivity(intent)
    }.runOnQueue(Queues.MAIN)
  }
}
