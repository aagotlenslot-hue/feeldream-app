package com.feeldream.feeldream_app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.io.FileOutputStream

class MainActivity : FlutterActivity() {
    companion object {
        private const val CHANNEL = "com.feeldream.feeldream_app/native"
        private const val REQUEST_PICK_HTML = 9101
    }

    private var nativeChannel: MethodChannel? = null
    private var pendingHtmlResult: MethodChannel.Result? = null
    private var initialDeepLink: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        extractDeepLink(intent)?.let { initialDeepLink = it }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractDeepLink(intent)?.let { link ->
            nativeChannel?.invokeMethod("onDeepLink", link)
        }
    }

    private fun extractDeepLink(intent: Intent?): String? {
        if (intent?.action != Intent.ACTION_VIEW) return null
        val uri = intent.data ?: return null
        return if (uri.scheme.equals("html", ignoreCase = true)) uri.toString() else null
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        nativeChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).apply {
            setMethodCallHandler { call, result ->
                when (call.method) {
                    "pickHtmlDocument" -> openHtmlDocumentPicker(result)
                    "getInitialLink" -> {
                        val link = initialDeepLink
                        initialDeepLink = null
                        result.success(link)
                    }
                    "getSavedServerUrl" -> {
                        val prefs = getSharedPreferences("feeldream_prefs", MODE_PRIVATE)
                        result.success(prefs.getString("server_url", null))
                    }
                    "setSavedServerUrl" -> {
                        val url = call.argument<String>("url")?.trim().orEmpty()
                        val prefs = getSharedPreferences("feeldream_prefs", MODE_PRIVATE).edit()
                        if (url.isEmpty()) {
                            prefs.remove("server_url")
                        } else {
                            prefs.putString("server_url", url)
                        }
                        prefs.apply()
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }
        }
    }

    private fun openHtmlDocumentPicker(result: MethodChannel.Result) {
        pendingHtmlResult?.success(null)
        pendingHtmlResult = result

        val docIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(
                Intent.EXTRA_MIME_TYPES,
                arrayOf(
                    "text/html",
                    "application/xhtml+xml",
                    "text/plain",
                    "application/octet-stream"
                )
            )
        }

        try {
            startActivityForResult(docIntent, REQUEST_PICK_HTML)
        } catch (e: Exception) {
            try {
                val fallback = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "text/*"
                }
                startActivityForResult(fallback, REQUEST_PICK_HTML)
            } catch (err: Exception) {
                pendingHtmlResult = null
                result.error("PICKER_ERROR", err.message, null)
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQUEST_PICK_HTML) {
            super.onActivityResult(requestCode, resultCode, data)
            return
        }

        val result = pendingHtmlResult
        pendingHtmlResult = null
        if (result == null) return

        if (resultCode != Activity.RESULT_OK || data?.data == null) {
            result.success(null)
            return
        }

        val uri = data.data!!
        try {
            val fileUri = copyUriToCache(uri)
            result.success(fileUri)
        } catch (e: Exception) {
            result.error("READ_ERROR", e.message, null)
        }
    }

    private fun copyUriToCache(uri: Uri): String {
        val rawName = queryDisplayName(uri) ?: "template.html"
        val cleanName = rawName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val finalName = if (cleanName.endsWith(".html", true) || cleanName.endsWith(".htm", true)) {
            cleanName
        } else {
            "$cleanName.html"
        }

        val dir = File(cacheDir, "html_uploads")
        if (!dir.exists()) dir.mkdirs()
        val target = File(dir, finalName)

        contentResolver.openInputStream(uri)?.use { input ->
            FileOutputStream(target).use { output ->
                input.copyTo(output)
            }
        } ?: throw IllegalStateException("Gagal membaca file dari penyimpanan.")

        return Uri.fromFile(target).toString()
    }

    private fun queryDisplayName(uri: Uri): String? {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) return cursor.getString(idx)
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/')
    }
}
