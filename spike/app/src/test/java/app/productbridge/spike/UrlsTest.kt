package app.productbridge.spike

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UrlsTest {
    @Test fun amazonAppShareText() {
        assertEquals("https://a.co/d/7xYz123",
            Urls.findAmazonUrl("Check out this deal on Amazon!\nExample Printer\nhttps://a.co/d/7xYz123"))
    }
    @Test fun chromeShare() {
        assertEquals("https://www.amazon.com/dp/B0EXAMPLE1?th=1",
            Urls.findAmazonUrl("https://www.amazon.com/dp/B0EXAMPLE1?th=1"))
    }
    @Test fun httpUpgradedAndPunctuationTrimmed() {
        assertEquals("https://amzn.to/3abc", Urls.findAmazonUrl("see (http://amzn.to/3abc)."))
    }
    @Test fun rejectsLookalikes() {
        assertNull(Urls.findAmazonUrl("https://amazon.com.evil.example/dp/B0EXAMPLE1"))
        assertNull(Urls.findAmazonUrl("https://notamazon.com/dp/B0EXAMPLE1"))
        assertNull(Urls.findAmazonUrl("no link here"))
        assertFalse(Urls.isAllowedUrl("intent://www.amazon.com/dp/B0#Intent;scheme=https;end"))
    }
    @Test fun subdomainsAllowed() {
        assertTrue(Urls.isAllowedHost("www.amazon.com"))
        assertTrue(Urls.isAllowedHost("smile.amazon.com"))
        assertFalse(Urls.isAllowedHost("amazon.co.uk"))
    }
    @Test fun logHidesQuery() {
        assertEquals("https://www.amazon.com/s (+2 query params)", Urls.forLog("https://www.amazon.com/s?k=secret&ref=x"))
    }
}
