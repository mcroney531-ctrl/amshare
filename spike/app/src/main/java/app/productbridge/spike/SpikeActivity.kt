package app.productbridge.spike

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Phase 0 feasibility spike. One screen, deliberately disposable:
 * receive an Amazon link -> load it in a visible WebView -> run extractor.js -> copy/share.
 *
 * No JavaScript bridge is exposed to the page: scripts are run with evaluateJavascript,
 * which only hands a JSON value back to this activity.
 */
class SpikeActivity : Activity() {

    private lateinit var web: WebView
    private lateinit var urlField: EditText
    private lateinit var status: TextView
    private lateinit var output: TextView
    private lateinit var outputScroll: ScrollView
    private lateinit var modeButton: Button
    private lateinit var viewButton: Button

    private val handler = Handler(Looper.getMainLooper())
    private val logLines = mutableListOf<String>()
    private var t0 = SystemClock.elapsedRealtime()

    private var sharedUrl: String? = null
    private var desktopMode = false
    private var defaultUa = ""
    private var viewState = 0 // 0 = split, 1 = page only, 2 = result only
    private var lastData: JSONObject? = null
    private var lastDiagnostics: JSONObject? = null
    private var lastMarkdown: String? = null
    private var extractionSeq = 0

    private val autoExtract = Runnable { extract(auto = true) }
    private val loadWatchdog = Runnable {
        setStatus("Still loading after 25 s. You can tap Extract at any time, or Reset and retry.")
        log("load watchdog: page not finished after 25 s")
    }

    // ---------------------------------------------------------------- lifecycle

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        buildUi()
        configureWebView()
        exportDir().deleteRecursively()
        setStatus("Product Bridge spike ${BuildConfig.VERSION_NAME} (${BuildConfig.GIT_SHA}). Share an Amazon listing to this app, or paste a link.")
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Simple back handling is enough for the spike")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    private fun handleIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND) return
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)
        val url = Urls.findAmazonUrl(text)
        resetLog()
        log("share received: ${text?.length ?: 0} chars, from ${referrer?.host ?: "unknown app"}")
        if (url == null) {
            setStatus("No supported Amazon link found in the shared text.")
            log("no supported Amazon URL in shared text")
            return
        }
        start(url)
    }

    // ---------------------------------------------------------------- loading

    private fun start(url: String) {
        sharedUrl = url
        lastData = null; lastDiagnostics = null; lastMarkdown = null
        urlField.setText(url)
        log("shared URL: ${Urls.forLog(url)}")
        log("mode: ${modeName()}")
        load(url)
    }

    private fun load(url: String) {
        handler.removeCallbacks(autoExtract)
        handler.removeCallbacks(loadWatchdog)
        handler.postDelayed(loadWatchdog, 25_000)
        setStatus("Loading…")
        web.loadUrl(url)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG) // chrome://inspect from a PC
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            mediaPlaybackRequiresUserGesture = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportMultipleWindows(false)
        }
        defaultUa = web.settings.userAgentString
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)

        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                if (newProgress < 100) setStatus("Loading… $newProgress%")
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                val scheme = uri.scheme?.lowercase()
                if (scheme != "https" && scheme != "http") {
                    log("BLOCKED non-web navigation (${scheme}:) — page tried to open another app" +
                        if (request.isForMainFrame) "" else " [subframe]")
                    return true
                }
                if (!request.isForMainFrame) return false
                val target = uri.toString()
                if (!Urls.isAllowedUrl(target)) {
                    log("BLOCKED navigation to ${Urls.forLog(target)}")
                    setStatus("Blocked navigation outside Amazon: ${uri.host}")
                    return true
                }
                log("${if (request.isRedirect) "redirect" else "navigate"} → ${Urls.forLog(target)}")
                return false
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                handler.removeCallbacks(autoExtract)
                if (!Urls.isAllowedUrl(url)) {
                    view.stopLoading()
                    log("BLOCKED page start at ${Urls.forLog(url)}")
                    setStatus("Blocked: this page is not on amazon.com.")
                    return
                }
                log("page started ${Urls.forLog(url)}")
            }

            override fun onPageFinished(view: WebView, url: String) {
                handler.removeCallbacks(loadWatchdog)
                log("page finished ${Urls.forLog(url)}")
                if (Urls.isAllowedUrl(url)) {
                    setStatus("Page loaded; extracting in 1.5 s… (scroll or pick a variant, then tap Extract to re-run)")
                    handler.removeCallbacks(autoExtract)
                    handler.postDelayed(autoExtract, 1_500)
                }
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                log("load error ${error.errorCode}: ${error.description}")
                setStatus("Load error: ${error.description}")
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (request.isForMainFrame) log("HTTP ${response.statusCode} for ${Urls.forLog(request.url.toString())}")
            }
        }
        applyMode()
    }

    private fun applyMode() {
        if (desktopMode) {
            val chrome = Regex("""Chrome/[\d.]+""").find(defaultUa)?.value ?: "Chrome/130.0.0.0"
            web.settings.userAgentString =
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) $chrome Safari/537.36"
            web.settings.loadWithOverviewMode = true
        } else {
            web.settings.userAgentString = null // WebView default (mobile)
            web.settings.loadWithOverviewMode = false
        }
        modeButton.text = "Site: ${modeName()}"
    }

    private fun modeName() = if (desktopMode) "desktop" else "mobile"

    // ---------------------------------------------------------------- page scripts

    private fun asset(name: String) = assets.open(name).bufferedReader().use { it.readText() }

    private fun ctxJson(): String = JSONObject()
        .put("sharedUrl", sharedUrl ?: web.url)
        .put("mode", modeName())
        .put("capturedAt", SimpleDateFormat("yyyy-MM-dd HH:mm z", Locale.US).format(Date()))
        .toString()

    /** Runs a "(function(ctx){...})" asset and returns its result as a JSONObject (or an {error}). */
    private fun runScript(name: String, timeoutMs: Long, onResult: (JSONObject) -> Unit) {
        val seq = ++extractionSeq
        val started = SystemClock.elapsedRealtime()
        val js = "(function(){try{return (" + asset(name) + ")(" + ctxJson() +
            ");}catch(e){return {error:String((e&&e.stack)||e)};}})()"
        val timeout = Runnable {
            if (seq == extractionSeq) {
                log("$name: no result after ${timeoutMs / 1000} s")
                setStatus("$name did not return within ${timeoutMs / 1000} s. Tap Extract to retry.")
            }
        }
        handler.postDelayed(timeout, timeoutMs)
        web.evaluateJavascript(js) { raw ->
            handler.removeCallbacks(timeout)
            val ms = SystemClock.elapsedRealtime() - started
            val obj = try {
                if (raw == null || raw == "null") JSONObject().put("error", "script returned null")
                else JSONObject(raw)
            } catch (e: Exception) {
                JSONObject().put("error", "unparseable result: ${e.message}")
            }
            log("$name finished in $ms ms (${raw?.length ?: 0} chars)")
            onResult(obj)
        }
    }

    private fun extract(auto: Boolean) {
        handler.removeCallbacks(autoExtract)
        if (!Urls.isAllowedUrl(web.url)) {
            setStatus("Nothing to extract yet: no Amazon page is loaded.")
            return
        }
        setStatus(if (auto) "Extracting…" else "Re-extracting…")
        runScript("extractor.js", 8_000) { res ->
            if (res.has("error")) {
                log("extractor error: ${res.optString("error").take(500)}")
                setStatus("Extraction failed: ${res.optString("error").lineSequence().first()}")
                render()
                return@runScript
            }
            lastData = res.optJSONObject("data")
            lastDiagnostics = res.optJSONObject("diagnostics")
            lastMarkdown = res.optString("markdown")
            summarise()
            render()
        }
    }

    private fun summarise() {
        val d = lastData ?: return
        val captcha = lastDiagnostics?.optJSONObject("page")?.optBoolean("captcha") == true
        if (captcha) {
            setStatus("Amazon is showing a robot check. Solve it in the page; extraction re-runs when the product loads.")
            log("captcha detected")
            return
        }
        fun mark(ok: Boolean) = if (ok) "✓" else "✗"
        val variants = d.optJSONArray("selectedVariant")?.length() ?: 0
        val specs = d.optJSONArray("specifications")?.length() ?: 0
        val warnings = d.optJSONArray("warnings")?.length() ?: 0
        val s = "title ${mark(!d.isNull("title"))} · price ${mark(!d.isNull("price"))} (${d.optString("priceStatus")}) · " +
            "variant $variants · specs $specs · rating ${mark(!d.isNull("rating"))} · $warnings warning(s)"
        log("extracted: $s")
        setStatus("Extracted [${modeName()}]: $s")
    }

    // ---------------------------------------------------------------- actions

    private fun copyMarkdown() {
        val md = lastMarkdown ?: return toast("Nothing extracted yet")
        clip("Product snapshot", md)
        log("copied markdown (${md.length} chars)")
    }

    private fun copyDiagnostics() = clip("Product Bridge diagnostics", diagnosticsText()).also { log("copied diagnostics") }

    private fun shareText() {
        val md = lastMarkdown ?: return toast("Nothing extracted yet")
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, md)
            putExtra(Intent.EXTRA_SUBJECT, lastData?.optString("title")?.take(80) ?: "Product snapshot")
        }
        log("share text (${md.length} chars)")
        startActivity(Intent.createChooser(send, "Share product snapshot"))
    }

    private fun shareMarkdownFile(mime: String) {
        val md = lastMarkdown ?: return toast("Nothing extracted yet")
        val file = File(exportDir(), "${fileStem()}.md").apply { writeText(md) }
        shareFile(file, mime, "Share snapshot file")
        log("share .md file as $mime (${md.length} chars)")
    }

    private fun exportHtml() {
        if (!Urls.isAllowedUrl(web.url)) return toast("No Amazon page loaded")
        setStatus("Sanitising page for export…")
        runScript("sanitizer.js", 15_000) { res ->
            if (res.has("error")) {
                log("sanitizer error: ${res.optString("error").take(500)}")
                setStatus("Sanitising failed; nothing exported.")
                return@runScript
            }
            val report = res.optJSONObject("report")
            log("sanitised export: ${report?.toString()}")
            val file = File(exportDir(), "${fileStem()}-${modeName()}-sanitised.html").apply { writeText(res.optString("html")) }
            setStatus("Sanitised export ready (${file.length() / 1024} KB). Choose where to send it.")
            shareFile(file, "text/html", "Send sanitised page")
        }
    }

    private fun reset() {
        handler.removeCallbacks(autoExtract)
        handler.removeCallbacks(loadWatchdog)
        web.stopLoading()
        web.loadUrl("about:blank")
        web.clearHistory()
        web.clearCache(true)
        CookieManager.getInstance().removeAllCookies(null)
        WebStorage.getInstance().deleteAllData()
        exportDir().deleteRecursively()
        lastData = null; lastDiagnostics = null; lastMarkdown = null
        resetLog()
        log("reset: cookies, storage, cache and exports cleared")
        setStatus("Session cleared. Paste or share a link to start again.")
        render()
    }

    // ---------------------------------------------------------------- helpers

    private fun exportDir() = File(cacheDir, "exports").apply { mkdirs() }

    private fun fileStem(): String {
        val asin = lastData?.optString("asin")?.takeIf { it.isNotBlank() && it != "null" } ?: "product"
        return "$asin-" + SimpleDateFormat("yyyyMMdd-HHmm", Locale.US).format(Date())
    }

    private fun shareFile(file: File, mime: String, title: String) {
        val uri: Uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri(file.name, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivity(Intent.createChooser(send, title))
    }

    private fun clip(label: String, text: String) {
        (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText(label, text))
        // Android 13+ shows its own clipboard confirmation.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) toast("Copied")
    }

    private fun diagnosticsText(): String {
        val data = lastData?.let { JSONObject(it.toString()) }?.apply {
            if (has("sharedUrl")) put("sharedUrl", Urls.forLog(optString("sharedUrl")))
        }
        return buildString {
            append("Product Bridge spike ${BuildConfig.VERSION_NAME} (${BuildConfig.GIT_SHA}) · Android ${Build.VERSION.RELEASE} · ${Build.MODEL}\n")
            append("WebView UA: ${web.settings.userAgentString}\n\n")
            append("LOG\n"); logLines.forEach { append(it).append('\n') }
            append("\nDATA\n").append(data?.toString(2) ?: "(none)")
            append("\n\nDIAGNOSTICS\n").append(lastDiagnostics?.toString(2) ?: "(none)")
        }
    }

    private fun render() {
        output.text = buildString {
            append(lastMarkdown ?: "(no extraction yet)")
            append("\n\n──────── diagnostics ────────\n")
            append(diagnosticsText())
        }
    }

    private fun resetLog() {
        logLines.clear()
        t0 = SystemClock.elapsedRealtime()
    }

    private fun log(msg: String) {
        val secs = (SystemClock.elapsedRealtime() - t0) / 1000.0
        logLines.add(String.format(Locale.US, "%6.2fs  %s", secs, msg))
        if (::output.isInitialized && lastMarkdown == null) render()
    }

    private fun setStatus(msg: String) { status.text = msg }

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()

    private fun applyViewState() {
        val (w, o) = when (viewState) { 1 -> 1f to 0f; 2 -> 0f to 1f; else -> 1f to 1f }
        web.visibility = if (w > 0) View.VISIBLE else View.GONE
        outputScroll.visibility = if (o > 0) View.VISIBLE else View.GONE
        (web.layoutParams as LinearLayout.LayoutParams).weight = w
        (outputScroll.layoutParams as LinearLayout.LayoutParams).weight = o
        viewButton.text = "View: " + listOf("split", "page", "result")[viewState]
        web.parent.requestLayout()
    }

    // ---------------------------------------------------------------- UI (plain views; the spike is disposable)

    private fun buildUi() {
        val dp = resources.displayMetrics.density
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

        urlField = EditText(this).apply {
            hint = "Paste an Amazon link"
            isSingleLine = true
            textSize = 13f
            imeOptions = EditorInfo.IME_ACTION_GO
            setOnEditorActionListener { _, _, _ -> go(); true }
        }
        val goButton = Button(this).apply { text = "Go"; setOnClickListener { go() } }
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(urlField, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(goButton)
        })

        modeButton = Button(this)
        viewButton = Button(this)
        val buttons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fun add(b: Button, label: String?, action: () -> Unit) {
            if (label != null) b.text = label
            b.isAllCaps = false
            b.setOnClickListener { action() }
            buttons.addView(b)
        }
        add(Button(this), "Extract", { extract(auto = false) })
        add(Button(this), "Copy", ::copyMarkdown)
        add(Button(this), "Share text", ::shareText)
        add(Button(this), "Share .md", { shareMarkdownFile("text/markdown") })
        add(Button(this), "Share .md (plain)", { shareMarkdownFile("text/plain") })
        add(modeButton, null, {
            desktopMode = !desktopMode
            applyMode()
            log("switched to ${modeName()} site")
            (web.url?.takeIf { Urls.isAllowedUrl(it) } ?: sharedUrl)?.let { load(it) }
        })
        add(viewButton, null, { viewState = (viewState + 1) % 3; applyViewState() })
        add(Button(this), "Export HTML", ::exportHtml)
        add(Button(this), "Copy diagnostics", ::copyDiagnostics)
        add(Button(this), "Reset", ::reset)
        root.addView(HorizontalScrollView(this).apply { addView(buttons) })

        status = TextView(this).apply {
            textSize = 12f
            setPadding((8 * dp).toInt(), (4 * dp).toInt(), (8 * dp).toInt(), (4 * dp).toInt())
            setBackgroundColor(0xFFEFEFEF.toInt())
        }
        root.addView(status)

        web = WebView(this)
        root.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        output = TextView(this).apply {
            typeface = Typeface.MONOSPACE
            textSize = 11f
            setTextIsSelectable(true)
            setPadding((8 * dp).toInt(), (8 * dp).toInt(), (8 * dp).toInt(), (8 * dp).toInt())
        }
        outputScroll = ScrollView(this).apply { addView(output) }
        root.addView(outputScroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        // targetSdk 35 draws edge-to-edge: pad for system bars and the keyboard.
        root.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val b = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                v.setPadding(b.left, b.top, b.right, b.bottom)
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
        setContentView(root)
        applyViewState()
        render()
    }

    private fun go() {
        val url = Urls.findAmazonUrl(urlField.text.toString())
        if (url == null) {
            toast("Not a supported amazon.com / a.co / amzn.to link")
            return
        }
        resetLog()
        log("manual URL entry")
        start(url)
    }
}
