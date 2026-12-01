package app.productbridge.spike

import java.net.URI

/** URL handling for shared Amazon links. Pure Kotlin so it can be unit tested on the JVM. */
object Urls {
    /** Registrable domains Product Bridge will load in the main frame. US Amazon only for V1. */
    private val ALLOWED = listOf("amazon.com", "a.co", "amzn.to", "amzn.com")

    private val URL_IN_TEXT = Regex("""https?://[^\s<>"']+""", RegexOption.IGNORE_CASE)

    fun isAllowedHost(host: String?): Boolean {
        val h = host?.lowercase()?.trimEnd('.') ?: return false
        return ALLOWED.any { h == it || h.endsWith(".$it") }
    }

    fun isAllowedUrl(url: String?): Boolean {
        val uri = parse(url) ?: return false
        return uri.scheme?.lowercase() == "https" && isAllowedHost(uri.host)
    }

    /**
     * Finds the first supported Amazon URL in shared text. The Amazon app shares e.g.
     * "Check out this item on Amazon https://a.co/d/abc123"; Chrome shares the bare URL.
     * http is upgraded to https.
     */
    fun findAmazonUrl(sharedText: String?): String? {
        if (sharedText.isNullOrBlank()) return null
        return URL_IN_TEXT.findAll(sharedText)
            .map { it.value.trimEnd('.', ',', ')', ']', '}', '!', '?', ';', ':') }
            .map { if (it.startsWith("http://", ignoreCase = true)) "https://" + it.substring(7) else it }
            .firstOrNull { isAllowedUrl(it) }
    }

    /** Host + path with query/fragment summarised, for diagnostic logs (queries can hold search terms). */
    fun forLog(url: String?): String {
        val uri = parse(url) ?: return url?.take(40) ?: "(null)"
        val q = uri.rawQuery?.split('&')?.size ?: 0
        return "${uri.scheme}://${uri.host}${uri.rawPath ?: ""}" + (if (q > 0) " (+$q query params)" else "")
    }

    private fun parse(url: String?): URI? = try { url?.let { URI(it.trim()) } } catch (e: Exception) { null }
}
