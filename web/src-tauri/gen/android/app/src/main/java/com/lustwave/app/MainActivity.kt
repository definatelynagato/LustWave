package com.lustwave.app

import android.content.ContentValues
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.provider.MediaStore
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebStorage
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File

class MainActivity : TauriActivity() {
  private var customView: View? = null
  private var customViewCallback: WebChromeClient.CustomViewCallback? = null
  private var fullscreenContainer: FrameLayout? = null

  private inner class JsOrientationBridge {
    @JavascriptInterface
    fun setLandscape(landscape: Boolean) {
      runOnUiThread {
        requestedOrientation = if (landscape) {
          ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        } else {
          ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
        applyImmersiveBars(landscape)
      }
    }

    @JavascriptInterface
    fun saveToDownloads(tempPath: String, fileName: String, mimeType: String): String {
      val src = File(tempPath)
      if (!src.exists()) {
        return "ERROR:Temp file missing"
      }
      return try {
        val safeName = fileName.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "LustWave_Video.mp4" }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, safeName)
            put(MediaStore.Downloads.MIME_TYPE, mimeType.ifBlank { "video/mp4" })
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.Downloads.IS_PENDING, 1)
          }
          val resolver = applicationContext.contentResolver
          val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("MediaStore insert failed")
          resolver.openOutputStream(uri)?.use { out ->
            src.inputStream().use { inp -> inp.copyTo(out) }
          } ?: throw IllegalStateException("Unable to open Downloads output stream")
          values.clear()
          values.put(MediaStore.Downloads.IS_PENDING, 0)
          resolver.update(uri, values, null, null)
          src.delete()
          "Downloads/$safeName"
        } else {
          @Suppress("DEPRECATION")
          val dlDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
          dlDir.mkdirs()
          var dest = File(dlDir, safeName)
          var n = 1
          val dot = safeName.lastIndexOf('.')
          val stem = if (dot > 0) safeName.substring(0, dot) else safeName
          val ext = if (dot > 0) safeName.substring(dot) else ""
          while (dest.exists()) {
            dest = File(dlDir, "$stem ($n)$ext")
            n++
          }
          src.inputStream().use { inp -> dest.outputStream().use { out -> inp.copyTo(out) } }
          src.delete()
          MediaScannerConnection.scanFile(applicationContext, arrayOf(dest.absolutePath), arrayOf(mimeType), null)
          "Downloads/${dest.name}"
        }
      } catch (e: Throwable) {
        "ERROR:${e.message ?: e.toString()}"
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (customView != null) {
          exitCustomFullscreen()
        } else {
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
          isEnabled = true
        }
      }
    })
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(JsOrientationBridge(), "LustWaveNative")
    webView.setDownloadListener { _, _, _, _, _ ->
      // Handled inside LustWave's Download button & Rust downloader so WebView never navigates to a blank page
    }
    webView.post {
      val inner = if (WebViewFeature.isFeatureSupported(WebViewFeature.GET_WEB_CHROME_CLIENT)) {
        try {
          WebViewCompat.getWebChromeClient(webView)
        } catch (_: Throwable) {
          null
        }
      } else {
        null
      }
      if (inner !is FullscreenChromeClient) {
        webView.webChromeClient = FullscreenChromeClient(inner)
      }
    }
  }

  private fun applyImmersiveBars(enabled: Boolean) {
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    if (enabled) {
      controller.systemBarsBehavior =
        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      controller.hide(WindowInsetsCompat.Type.systemBars())
    } else {
      controller.show(WindowInsetsCompat.Type.systemBars())
    }
  }

  private fun enterCustomFullscreen(view: View, callback: WebChromeClient.CustomViewCallback) {
    if (customView != null) {
      callback.onCustomViewHidden()
      return
    }
    val decor = window.decorView as? ViewGroup ?: run {
      callback.onCustomViewHidden()
      return
    }
    val container = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
      addView(
        view,
        FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT
        )
      )
    }
    decor.addView(
      container,
      ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
    )
    fullscreenContainer = container
    customView = view
    customViewCallback = callback
    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    applyImmersiveBars(true)
  }

  private fun exitCustomFullscreen() {
    val container = fullscreenContainer ?: return
    fullscreenContainer = null
    customView = null
    val cb = customViewCallback
    customViewCallback = null
    (window.decorView as? ViewGroup)?.removeView(container)
    cb?.onCustomViewHidden()
    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    applyImmersiveBars(false)
  }

  private inner class FullscreenChromeClient(
    private val delegate: WebChromeClient?
  ) : WebChromeClient() {
    override fun onShowCustomView(view: View, callback: CustomViewCallback) {
      enterCustomFullscreen(view, callback)
    }

    override fun onHideCustomView() {
      exitCustomFullscreen()
    }

    override fun onPermissionRequest(request: PermissionRequest) {
      if (delegate != null) delegate.onPermissionRequest(request) else super.onPermissionRequest(request)
    }

    override fun onShowFileChooser(
      webView: WebView,
      filePathCallback: ValueCallback<Array<Uri>>,
      fileChooserParams: FileChooserParams
    ): Boolean {
      return delegate?.onShowFileChooser(webView, filePathCallback, fileChooserParams)
        ?: super.onShowFileChooser(webView, filePathCallback, fileChooserParams)
    }

    override fun onJsAlert(view: WebView, url: String, message: String, result: JsResult): Boolean {
      return delegate?.onJsAlert(view, url, message, result) ?: super.onJsAlert(view, url, message, result)
    }

    override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult): Boolean {
      return delegate?.onJsConfirm(view, url, message, result) ?: super.onJsConfirm(view, url, message, result)
    }

    override fun onJsPrompt(
      view: WebView,
      url: String,
      message: String,
      defaultValue: String,
      result: JsPromptResult
    ): Boolean {
      return delegate?.onJsPrompt(view, url, message, defaultValue, result)
        ?: super.onJsPrompt(view, url, message, defaultValue, result)
    }

    override fun onGeolocationPermissionsShowPrompt(
      origin: String,
      callback: GeolocationPermissions.Callback
    ) {
      if (delegate != null) delegate.onGeolocationPermissionsShowPrompt(origin, callback)
      else super.onGeolocationPermissionsShowPrompt(origin, callback)
    }

    override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
      return delegate?.onConsoleMessage(consoleMessage) ?: super.onConsoleMessage(consoleMessage)
    }

    override fun onProgressChanged(view: WebView?, newProgress: Int) {
      delegate?.onProgressChanged(view, newProgress) ?: super.onProgressChanged(view, newProgress)
    }

    override fun onReceivedTitle(view: WebView?, title: String?) {
      delegate?.onReceivedTitle(view, title) ?: super.onReceivedTitle(view, title)
    }

    override fun onReceivedIcon(view: WebView?, icon: Bitmap?) {
      delegate?.onReceivedIcon(view, icon) ?: super.onReceivedIcon(view, icon)
    }

    override fun onCreateWindow(
      view: WebView?,
      isDialog: Boolean,
      isUserGesture: Boolean,
      resultMsg: Message?
    ): Boolean {
      return delegate?.onCreateWindow(view, isDialog, isUserGesture, resultMsg)
        ?: super.onCreateWindow(view, isDialog, isUserGesture, resultMsg)
    }

    override fun onExceededDatabaseQuota(
      url: String?,
      databaseIdentifier: String?,
      quota: Long,
      estimatedDatabaseSize: Long,
      totalQuota: Long,
      quotaUpdater: WebStorage.QuotaUpdater?
    ) {
      delegate?.onExceededDatabaseQuota(
        url,
        databaseIdentifier,
        quota,
        estimatedDatabaseSize,
        totalQuota,
        quotaUpdater
      )
    }
  }
}
