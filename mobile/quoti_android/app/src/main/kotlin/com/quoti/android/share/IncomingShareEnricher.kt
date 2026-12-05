package com.quoti.android.share

import com.quoti.android.core.model.PostMedia
import com.quoti.android.core.model.RelatedPost
import com.quoti.android.core.model.SocialPlatform
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

class IncomingShareEnricher(
    private val xAdapter: XPostEnrichmentAdapter = XPostEnrichmentAdapter(),
    private val openGraphAdapter: OpenGraphPostEnrichmentAdapter = OpenGraphPostEnrichmentAdapter(),
) {
    suspend fun enrich(draft: IncomingShareDraft): IncomingShareDraft {
        val sourceUrl = draft.post.sourceUrl ?: return draft
        if (draft.post.platform != SocialPlatform.X) {
            val enrichment =
                openGraphAdapter.fetch(
                    sourceUrl = sourceUrl,
                    platform = draft.post.platform,
                ) ?: return draft

            return draft.copy(
                post =
                    draft.post.copy(
                        authorName = enrichment.authorName ?: draft.post.authorName,
                        authorHandle = enrichment.authorHandle ?: draft.post.authorHandle,
                        authorAvatarUrl = enrichment.authorAvatarUrl ?: draft.post.authorAvatarUrl,
                        content = enrichment.content ?: draft.post.content,
                        sourceUrl = enrichment.canonicalUrl ?: draft.post.sourceUrl,
                        media = enrichment.media.ifEmpty { draft.post.media },
                    ),
                missingFields =
                    draft.missingFields
                        .removeIfPresent(IncomingShareMissingField.AuthorName, enrichment.authorName)
                        .removeIfPresent(IncomingShareMissingField.AuthorHandle, enrichment.authorHandle)
                        .removeIfPresent(IncomingShareMissingField.Content, enrichment.content),
            )
        }

        val enrichment = xAdapter.fetch(sourceUrl, visibleText = draft.post.content) ?: return draft
        return draft.copy(
            post =
                draft.post.copy(
                    authorName = enrichment.authorName ?: draft.post.authorName,
                    authorHandle = enrichment.authorHandle ?: draft.post.authorHandle,
                    authorAvatarUrl = enrichment.authorAvatarUrl ?: draft.post.authorAvatarUrl,
                    content = enrichment.content ?: draft.post.content,
                    publishedAt = enrichment.publishedAt ?: draft.post.publishedAt,
                    sourceUrl = enrichment.canonicalUrl ?: draft.post.sourceUrl,
                    media = enrichment.media.ifEmpty { draft.post.media },
                    relatedPost = enrichment.relatedPost ?: draft.post.relatedPost,
                ),
            missingFields =
                draft.missingFields
                    .removeIfPresent(IncomingShareMissingField.AuthorName, enrichment.authorName)
                    .removeIfPresent(IncomingShareMissingField.AuthorHandle, enrichment.authorHandle)
                    .removeIfPresent(IncomingShareMissingField.Content, enrichment.content),
        )
    }
}

class OpenGraphPostEnrichmentAdapter {
    suspend fun fetch(
        sourceUrl: String,
        platform: SocialPlatform,
    ): OpenGraphPostEnrichment? =
        withContext(Dispatchers.IO) {
            runCatching {
                val html = fetchText(sourceUrl) ?: return@runCatching null
                OpenGraphPostPageParser.extract(
                    html = html,
                    sourceUrl = sourceUrl,
                    platform = platform,
                )
            }.getOrNull()
        }

    private fun fetchText(url: String): String? {
        val connection = URL(url).openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = true
            connection.connectTimeout = 5_000
            connection.readTimeout = 7_000
            connection.setRequestProperty("User-Agent", "Quoti Android")
            connection.setRequestProperty("Accept", "application/activity+json, application/json, text/html;q=0.8")

            if (connection.responseCode !in 200..299) {
                return null
            }

            connection.inputStream.bufferedReader().use { reader -> reader.readText() }
        } finally {
            connection.disconnect()
        }
    }
}

data class OpenGraphPostEnrichment(
    val canonicalUrl: String?,
    val authorName: String?,
    val authorHandle: String?,
    val authorAvatarUrl: String?,
    val content: String?,
    val media: List<PostMedia>,
)

internal object OpenGraphPostPageParser {
    private val tagPattern =
        Regex(
            pattern = """<(meta|link)\b[^>]*>""",
            options = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
        )
    private val attributePattern =
        Regex(
            pattern = """([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(["'])(.*?)\2""",
            options = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
        )
    private val remoteUrlPattern =
        Regex("""https?://[^"'<\\\s]+""")
    private val jsonScriptPattern =
        Regex(
            pattern = """<script\b(?=[^>]*\btype\s*=\s*(["'])application/json\1)[^>]*>(.*?)</script>""",
            options = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
        )
    private val jsonLdScriptPattern =
        Regex(
            pattern = """<script\b(?=[^>]*\btype\s*=\s*(["'])application/ld\+json\1)[^>]*>(.*?)</script>""",
            options = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
        )

    fun extract(
        html: String,
        sourceUrl: String,
        platform: SocialPlatform,
    ): OpenGraphPostEnrichment? {
        val title =
            readMetaContent(html, "og:title")
                ?: readMetaContent(html, "twitter:title")
        val description =
            readMetaContent(html, "og:description")
                ?: readMetaContent(html, "description")
                ?: readMetaContent(html, "twitter:description")
        val canonicalUrl =
            readMetaContent(html, "og:url")
                ?: readCanonicalUrl(html)
                ?: sourceUrl
        val imageUrls =
            (
                readMetaContents(html, "og:image") +
                    readMetaContents(html, "og:image:url") +
                    readMetaContents(html, "og:image:secure_url") +
                    readMetaContents(html, "twitter:image") +
                    readMetaContents(html, "twitter:image:src")
            )
                .distinctBy { url -> url.normalizedRemoteAssetUrl().remoteAssetIdentity() }
        val videoUrls =
            (
                readMetaContents(html, "og:video") +
                    readMetaContents(html, "og:video:url") +
                    readMetaContents(html, "og:video:secure_url") +
                    readMetaContents(html, "twitter:player:stream")
            )
                .distinctBy { url -> url.normalizedRemoteAssetUrl().remoteAssetIdentity() }
        val titleMetadata = parseTitleMetadata(title, platform)
        val linkedInCreatorMetadata =
            if (platform == SocialPlatform.LinkedIn) {
                extractLinkedInCreatorMetadata(html)
            } else {
                null
            }
        val content = description.displayTextOrNull() ?: titleMetadata.content
        val linkedInFallbackHandle = linkedInCreatorMetadata?.profileUrl.toPlatformAuthorHandle(platform)
        val authorHandle =
            titleMetadata.authorHandle
                ?: linkedInFallbackHandle
                ?: canonicalUrl.toPlatformAuthorHandle(platform)
        val authorName =
            linkedInCreatorMetadata?.authorName
                ?: titleMetadata.authorName
                ?: linkedInFallbackHandle?.substringAfter("/")
                ?: authorHandle?.removePrefix("@")
        val allRemoteUrls = extractRemoteUrls(html)
        val authorAvatarUrl =
            linkedInCreatorMetadata?.authorAvatarUrl
                ?: findAuthorAvatarUrl(platform, imageUrls, allRemoteUrls)
        val trustedFallbackImageUrls =
            if (platform == SocialPlatform.Threads) {
                extractThreadsFallbackImageUrls(html)
            } else {
                emptyList()
            }
        val media =
            extractStructuredMedia(
                platform = platform,
                html = html,
                sourceUrl = sourceUrl,
                canonicalUrl = canonicalUrl,
                authorAvatarUrl = authorAvatarUrl,
            ).ifEmpty {
                buildMedia(
                    platform,
                    imageUrls + trustedFallbackImageUrls,
                    videoUrls + allRemoteUrls,
                    allRemoteUrls,
                    authorAvatarUrl,
                )
            }

        if (content.isNullOrBlank() && authorName.isNullOrBlank() && authorHandle.isNullOrBlank()) {
            return null
        }

        return OpenGraphPostEnrichment(
            canonicalUrl = canonicalUrl,
            authorName = authorName,
            authorHandle = authorHandle,
            authorAvatarUrl = authorAvatarUrl,
            content = content,
            media = media,
        )
    }

    fun readMetaContent(
        html: String,
        name: String,
    ): String? = readMetaContents(html, name).firstOrNull()

    private fun readMetaContents(
        html: String,
        name: String,
    ): List<String> {
        return tagPattern
            .findAll(html)
            .filter { match -> match.groupValues[1].equals("meta", ignoreCase = true) }
            .map { match -> match.value.readHtmlAttributes() }
            .filter { attributes ->
                attributes["property"]?.equals(name, ignoreCase = true) == true ||
                    attributes["name"]?.equals(name, ignoreCase = true) == true
            }
            .mapNotNull { attributes ->
                attributes["content"]
                    ?.decodeHtmlEntities()
                    ?.displayTextOrNull()
            }
            .distinctBy { value -> value.normalizedRemoteAssetUrl() }
            .toList()
    }

    private fun readCanonicalUrl(html: String): String? {
        return tagPattern
            .findAll(html)
            .filter { match -> match.groupValues[1].equals("link", ignoreCase = true) }
            .map { match -> match.value.readHtmlAttributes() }
            .firstOrNull { attributes ->
                attributes["rel"]
                    ?.split(Regex("""\s+"""))
                    ?.any { rel -> rel.equals("canonical", ignoreCase = true) } == true
            }
            ?.get("href")
            ?.decodeHtmlEntities()
            ?.displayTextOrNull()
    }

    private fun parseTitleMetadata(
        title: String?,
        platform: SocialPlatform,
    ): OpenGraphTitleMetadata {
        val cleanedTitle = title?.decodeHtmlEntities()?.displayTextOrNull()
            ?: return OpenGraphTitleMetadata()
        val platformName = Regex.escape(platform.label)

        if (platform == SocialPlatform.Threads) {
            Regex("""^(.+?)\s+\((@[^)]+)\)\s+on\s+Threads$""", RegexOption.IGNORE_CASE)
                .find(cleanedTitle)
                ?.let { match ->
                    return OpenGraphTitleMetadata(
                        authorName = match.groupValues[1].displayTextOrNull(),
                        authorHandle = match.groupValues[2].displayTextOrNull(),
                    )
                }
        }

        if (platform == SocialPlatform.LinkedIn) {
            Regex("""^(.+?)\s+\|\s+(.+?)$""", RegexOption.IGNORE_CASE)
                .find(cleanedTitle)
                ?.let { match ->
                    return OpenGraphTitleMetadata(
                        authorName = match.groupValues[2].displayTextOrNull(),
                        content = match.groupValues[1].displayTextOrNull(),
                    )
                }
        }

        Regex("""^(.+?)\s+on\s+$platformName:\s*"?(.*?)"?$""", RegexOption.IGNORE_CASE)
            .find(cleanedTitle)
            ?.let { match ->
                return OpenGraphTitleMetadata(
                    authorName = match.groupValues[1].displayTextOrNull(),
                    content = match.groupValues[2].displayTextOrNull(),
                )
            }

        Regex("""^(.+?)\s+on\s+$platformName$""", RegexOption.IGNORE_CASE)
            .find(cleanedTitle)
            ?.let { match ->
                return OpenGraphTitleMetadata(
                    authorName = match.groupValues[1].displayTextOrNull(),
                )
            }

        return OpenGraphTitleMetadata(content = cleanedTitle)
    }

    private fun String.readHtmlAttributes(): Map<String, String> {
        return attributePattern
            .findAll(this)
            .associate { match ->
                match.groupValues[1].lowercase() to match.groupValues[3]
            }
    }

    private fun extractRemoteUrls(html: String): List<String> {
        return html
            .replace("\\/", "/")
            .replace("\\u002F", "/")
            .replace("\\u0026", "&")
            .replace("\\u003D", "=")
            .replace("\\u0025", "%")
            .decodeHtmlEntities()
            .let { normalizedHtml -> remoteUrlPattern.findAll(normalizedHtml) }
            .map { match -> match.value.normalizedRemoteAssetUrl() }
            .filter { url -> url.isNotBlank() }
            .distinct()
            .toList()
    }

    private fun extractLinkedInCreatorMetadata(html: String): LinkedInCreatorMetadata? {
        return html
            .extractJsonLdScripts()
            .flatMap { root -> root.findObjects { value -> value.optionalObject("creator") != null } }
            .mapNotNull { value -> value.optionalObject("creator")?.toLinkedInCreatorMetadata() }
            .firstOrNull { metadata ->
                metadata.authorName != null ||
                    metadata.profileUrl != null ||
                    metadata.authorAvatarUrl != null
            }
    }

    private fun JSONObject.toLinkedInCreatorMetadata(): LinkedInCreatorMetadata {
        val imageUrl =
            optionalObject("image")
                ?.optionalString("url")
                ?: optionalString("image")
                    ?.takeIf { value -> value.startsWith("http://") || value.startsWith("https://") }

        return LinkedInCreatorMetadata(
            authorName = optionalString("name")?.displayTextOrNull(),
            profileUrl = optionalString("url")?.displayTextOrNull(),
            authorAvatarUrl = imageUrl?.normalizedRemoteAssetUrl(),
        )
    }

    private fun findAuthorAvatarUrl(
        platform: SocialPlatform,
        imageUrls: List<String>,
        remoteUrls: List<String>,
    ): String? {
        val candidates = (remoteUrls + imageUrls).map { url -> url.normalizedRemoteAssetUrl() }

        return candidates.firstOrNull { url -> url.isPlatformProfileImageUrl(platform) }
    }

    private fun buildMedia(
        platform: SocialPlatform,
        imageUrls: List<String>,
        videoUrls: List<String>,
        remoteUrls: List<String>,
        authorAvatarUrl: String?,
    ): List<PostMedia> {
        // Threads pages contain many CDN URLs belonging to the surrounding app shell,
        // recommendations, or quoted content. Without structured post data, those URLs
        // cannot be safely attributed to the current post, so only trust image metadata
        // for Threads. Structured carousel media is handled before this fallback.
        val imageCandidates =
            if (platform == SocialPlatform.Threads) {
                imageUrls
            } else {
                imageUrls + remoteUrls
            }
        val postImageVariants =
            imageCandidates
                .map { url -> url.normalizedRemoteAssetUrl() }
                .filter { url -> url.isPlatformImageAssetUrl(platform) }
                .filterNot { url -> url.sameRemoteAssetAs(authorAvatarUrl) }
                .filterNot { url -> url.isPlatformProfileImageUrl(platform) }
                .groupBy { url -> url.remoteAssetIdentity() }
                .values
                .map { variants ->
                    variants
                        .distinct()
                        .sortedWith(
                            compareByDescending<String> { url -> url.remoteAssetScore(platform) }
                                .thenByDescending { url -> url.length },
                        )
                }
                .sortedByDescending { variants -> variants.firstOrNull()?.remoteAssetScore(platform) ?: 0 }
                .take(4)
                .toList()
        val videos =
            videoUrls
                .map { url -> url.normalizedRemoteAssetUrl() }
                .filter { url -> url.isPlatformVideoAssetUrl(platform) }
                .distinctBy { url -> url.remoteAssetIdentity() }
                .take(4)
                .toList()

        if (videos.isNotEmpty()) {
            val video =
                PostMedia.Video(
                    variants = videos,
                    url = videos.firstOrNull { url -> ".mp4" in url.lowercase() } ?: videos.firstOrNull(),
                    posterUrl = postImageVariants.firstOrNull()?.firstOrNull(),
                )
            val remainingImages =
                postImageVariants
                    .drop(1)
                    .mapNotNull { variants ->
                        val primaryUrl = variants.firstOrNull() ?: return@mapNotNull null
                        PostMedia.Image(
                            url = primaryUrl,
                            variants = variants.drop(1),
                        )
                    }

            return (listOf(video) + remainingImages).take(4)
        }

        return postImageVariants.mapNotNull { variants ->
            val primaryUrl = variants.firstOrNull() ?: return@mapNotNull null
            PostMedia.Image(
                url = primaryUrl,
                variants = variants.drop(1),
            )
        }
    }

    private fun extractStructuredMedia(
        platform: SocialPlatform,
        html: String,
        sourceUrl: String,
        canonicalUrl: String?,
        authorAvatarUrl: String?,
    ): List<PostMedia> {
        if (platform != SocialPlatform.Threads) {
            return emptyList()
        }

        val postCode = sourceUrl.threadsPostCode() ?: canonicalUrl.threadsPostCode() ?: return emptyList()
        return html
            .extractJsonScripts()
            .flatMap { root -> root.findObjects { value -> value.optionalString("code") == postCode } }
            .map { post -> post.toThreadsStructuredMedia(authorAvatarUrl) }
            .filter { media -> media.isNotEmpty() }
            .maxByOrNull { media -> media.size }
            ?.take(4)
            .orEmpty()
    }

    private fun String.extractJsonScripts(): List<JSONObject> =
        jsonScriptPattern
            .findAll(this)
            .mapNotNull { match ->
                runCatching { JSONObject(match.groupValues[2]) }.getOrNull()
            }
            .toList()

    private fun extractThreadsFallbackImageUrls(html: String): List<String> {
        val mediaKeys =
            setOf(
                "carousel",
                "carousel_media",
                "display_url",
                "image",
                "image_versions2",
                "images",
                "media",
                "thumbnail",
                "thumbnail_url",
            )

        return html
            .extractJsonScripts()
            .flatMap { root -> root.remoteUrlsForKeys(mediaKeys) }
            .map { url -> url.normalizedRemoteAssetUrl() }
            .filter { url -> url.isPlatformImageAssetUrl(SocialPlatform.Threads) }
            .distinct()
    }

    private fun JSONObject.remoteUrlsForKeys(keys: Set<String>): List<String> {
        val urls = mutableListOf<String>()
        val iterator = keys()
        while (iterator.hasNext()) {
            val key = iterator.next()
            if (key.lowercase() !in keys) {
                continue
            }
            collectRemoteUrlStrings(get(key), urls)
        }
        return urls
    }

    private fun collectRemoteUrlStrings(value: Any?, output: MutableList<String>) {
        when (value) {
            is String -> output += value
            is JSONObject -> {
                val iterator = value.keys()
                while (iterator.hasNext()) {
                    collectRemoteUrlStrings(value.get(iterator.next()), output)
                }
            }
            is JSONArray -> {
                for (index in 0 until value.length()) {
                    collectRemoteUrlStrings(value.get(index), output)
                }
            }
        }
    }

    private fun String.extractJsonLdScripts(): List<JSONObject> =
        jsonLdScriptPattern
            .findAll(this)
            .mapNotNull { match ->
                runCatching { JSONObject(match.groupValues[2].decodeHtmlEntities()) }.getOrNull()
            }
            .toList()

    private fun JSONObject.findObjects(predicate: (JSONObject) -> Boolean): List<JSONObject> {
        val matches = mutableListOf<JSONObject>()
        visitJsonObjects { value ->
            if (predicate(value)) {
                matches += value
            }
        }
        return matches
    }

    private fun JSONObject.visitJsonObjects(visitor: (JSONObject) -> Unit) {
        visitor(this)
        val keys = keys()
        while (keys.hasNext()) {
            when (val child = get(keys.next())) {
                is JSONObject -> child.visitJsonObjects(visitor)
                is JSONArray -> child.visitJsonObjects(visitor)
            }
        }
    }

    private fun JSONArray.visitJsonObjects(visitor: (JSONObject) -> Unit) {
        for (index in 0 until length()) {
            when (val child = get(index)) {
                is JSONObject -> child.visitJsonObjects(visitor)
                is JSONArray -> child.visitJsonObjects(visitor)
            }
        }
    }

    private fun JSONObject.toThreadsStructuredMedia(authorAvatarUrl: String?): List<PostMedia> {
        val mediaObjects =
            optionalArray("carousel_media")
                ?.jsonObjects()
                ?.takeIf { media -> media.isNotEmpty() }
                ?: listOf(this)

        return mediaObjects
            .mapNotNull { media -> media.toThreadsStructuredMediaItem(authorAvatarUrl) }
            .take(4)
    }

    private fun JSONObject.toThreadsStructuredMediaItem(authorAvatarUrl: String?): PostMedia? {
        val alt = optionalString("accessibility_caption")
        val imageVariants =
            optionalObject("image_versions2")
                ?.optionalArray("candidates")
                .threadImageCandidateUrls(authorAvatarUrl)
        val videoVariants =
            optionalArray("video_versions")
                .threadVideoCandidateUrls()

        return if (videoVariants.isNotEmpty()) {
            PostMedia.Video(
                variants = videoVariants,
                url = videoVariants.firstOrNull { url -> ".mp4" in url.lowercase() } ?: videoVariants.firstOrNull(),
                posterUrl = imageVariants.firstOrNull(),
                alt = alt,
            )
        } else {
            val primaryUrl = imageVariants.firstOrNull() ?: return null
            PostMedia.Image(
                url = primaryUrl,
                variants = imageVariants.drop(1),
                alt = alt,
            )
        }
    }

    private fun JSONArray?.threadImageCandidateUrls(authorAvatarUrl: String?): List<String> {
        if (this == null) {
            return emptyList()
        }

        return jsonObjects()
            .mapNotNull { candidate -> candidate.optionalString("url") }
            .map { url -> url.normalizedRemoteAssetUrl() }
            .filter { url -> url.isPlatformImageAssetUrl(SocialPlatform.Threads) }
            .filterNot { url -> url.sameRemoteAssetAs(authorAvatarUrl) }
            .filterNot { url -> url.isPlatformProfileImageUrl(SocialPlatform.Threads) }
            .distinct()
    }

    private fun JSONArray?.threadVideoCandidateUrls(): List<String> {
        if (this == null) {
            return emptyList()
        }

        return jsonObjects()
            .mapNotNull { candidate -> candidate.optionalString("url") }
            .map { url -> url.normalizedRemoteAssetUrl() }
            .filter { url -> url.isPlatformVideoAssetUrl(SocialPlatform.Threads) }
            .distinct()
    }

    private fun JSONArray.jsonObjects(): List<JSONObject> =
        List(length()) { index -> runCatching { getJSONObject(index) }.getOrNull() }.filterNotNull()

    private fun JSONObject.optionalObject(name: String): JSONObject? =
        if (has(name) && !isNull(name)) runCatching { getJSONObject(name) }.getOrNull() else null

    private fun JSONObject.optionalArray(name: String): JSONArray? =
        if (has(name) && !isNull(name)) runCatching { getJSONArray(name) }.getOrNull() else null

    private fun JSONObject.optionalString(name: String): String? =
        if (has(name) && !isNull(name)) getString(name).takeIf { value -> value.isNotBlank() } else null

    private data class OpenGraphTitleMetadata(
        val authorName: String? = null,
        val authorHandle: String? = null,
        val content: String? = null,
    )

    private data class LinkedInCreatorMetadata(
        val authorName: String?,
        val profileUrl: String?,
        val authorAvatarUrl: String?,
    )
}

class XPostEnrichmentAdapter {
    suspend fun fetch(
        sourceUrl: String,
        visibleText: String? = null,
    ): XPostEnrichment? =
        withContext(Dispatchers.IO) {
            runCatching {
                fetchPost(
                    sourceUrl = sourceUrl,
                    includeRelatedPost = true,
                    visibleText = visibleText,
                )
            }.getOrNull()
        }

    private suspend fun fetchPost(
        sourceUrl: String,
        includeRelatedPost: Boolean,
        visibleText: String? = null,
    ): XPostEnrichment? {
        val statusId = sourceUrl.statusId()
        if (statusId != null) {
            fetchFastApiPost(
                statusId = statusId,
                includeRelatedPost = includeRelatedPost,
                visibleText = visibleText,
            )?.let { fastPost ->
                return fastPost
            }
        }

        val oEmbed = fetchOEmbed(sourceUrl) ?: return null
        val canonicalUrl = oEmbed.optString("url").displayTextOrNull()
        val authorUrl = oEmbed.optString("author_url").displayTextOrNull()
        val authorHandle = authorUrl?.toAuthorHandle() ?: canonicalUrl?.toAuthorHandle()
        val oEmbedContent = XPostOEmbedParser.extractTweetText(oEmbed.optString("html"))
        val html = canonicalUrl?.let(::fetchText)
        val pageContent =
            html?.let { pageHtml ->
                XPostPageParser.extractTweetText(
                    html = pageHtml,
                    canonicalUrl = canonicalUrl,
                    fallbackText = oEmbedContent ?: visibleText?.takeUnless { it.isLikelySourceOnlyText() },
                ) ?: XPostPageParser.extractMetaTweetText(pageHtml)
            }
        val content =
            selectTweetText(
                oEmbedContent = oEmbedContent,
                pageContent = pageContent,
                visibleText = visibleText,
            )
        val authorAvatarUrl = html?.let { pageHtml ->
            XPostPageParser.extractAuthorAvatarUrl(pageHtml, authorHandle = authorHandle)
        }
        val pageMedia =
            html?.let { pageHtml ->
                XPostPageParser.extractMedia(
                    html = pageHtml,
                    canonicalUrl = canonicalUrl,
                )
            }.orEmpty()
        val relatedPost =
            if (includeRelatedPost && html != null) {
                XPostPageParser.extractRelatedStatusUrl(html, canonicalUrl = canonicalUrl.orEmpty())
                    ?.let { relatedUrl ->
                        fetchPost(
                            sourceUrl = relatedUrl,
                            includeRelatedPost = false,
                        )
                    }
                    ?.toRelatedPost()
            } else {
                null
            }
        val media = pageMedia.withoutMediaAlreadyOwnedBy(relatedPost?.media.orEmpty())

        return XPostEnrichment(
            canonicalUrl = canonicalUrl,
            authorName = oEmbed.optString("author_name").displayTextOrNull(),
            authorHandle = authorHandle,
            authorAvatarUrl = authorAvatarUrl,
            content = content,
            media = media,
            relatedPost = relatedPost,
        )
    }

    private suspend fun fetchFastApiPost(
        statusId: String,
        includeRelatedPost: Boolean,
        visibleText: String?,
    ): XPostEnrichment? =
        coroutineScope {
            val fxDeferred =
                async(Dispatchers.IO) {
                    fetchFxTwitterPost(
                        statusId = statusId,
                        includeRelatedPost = includeRelatedPost,
                    )
                }
            val syndicationDeferred =
                async(Dispatchers.IO) {
                    fetchSyndicationPost(
                        statusId = statusId,
                        includeRelatedPost = includeRelatedPost,
                        visibleText = visibleText,
                    )
                }

            val fxResult = fxDeferred.await()
            val fxPost = fxResult?.enrichment

            if (fxPost != null) {
                val needsParentReply =
                    includeRelatedPost &&
                        fxPost.relatedPost == null &&
                        !fxResult.replyingToStatusId.isNullOrBlank()

                if (!needsParentReply) {
                    syndicationDeferred.cancel()
                    return@coroutineScope fxPost.withResolvedVisibleText(visibleText)
                }

                val syndicationPost = syndicationDeferred.await()
                val merged = mergeXPostEnrichments(primary = fxPost, fallback = syndicationPost)
                if (merged.relatedPost != null) {
                    return@coroutineScope merged.withResolvedVisibleText(visibleText)
                }

                val parentPost =
                    fxResult.replyingToStatusId
                        ?.let { parentId ->
                            fetchFxTwitterPost(
                                statusId = parentId,
                                includeRelatedPost = false,
                            )?.enrichment?.toRelatedPost()
                        }

                return@coroutineScope merged
                    .copy(relatedPost = parentPost)
                    .withResolvedVisibleText(visibleText)
            }

            syndicationDeferred.await()?.withResolvedVisibleText(visibleText)
        }

    private fun fetchFxTwitterPost(
        statusId: String,
        includeRelatedPost: Boolean,
    ): XFxTwitterParsedTweet? {
        val endpoint = "https://api.fxtwitter.com/status/$statusId"
        val body = runCatching { fetchText(endpoint, acceptJson = true) }.getOrNull() ?: return null
        return XFxTwitterTweetParser.parse(
            jsonText = body,
            requestedStatusId = statusId,
            includeRelatedPost = includeRelatedPost,
        )
    }

    private fun fetchSyndicationPost(
        statusId: String,
        includeRelatedPost: Boolean,
        visibleText: String?,
    ): XPostEnrichment? {
        val token = syndicationTokenForStatusId(statusId)
        val endpoint = "https://cdn.syndication.twimg.com/tweet-result?id=$statusId&lang=en&token=$token"
        val body = runCatching { fetchText(endpoint, acceptJson = true) }.getOrNull() ?: return null
        val parsed =
            XSyndicationTweetParser.parse(
                jsonText = body,
                requestedStatusId = statusId,
                includeRelatedPost = includeRelatedPost,
            ) ?: return null
        return parsed.withResolvedVisibleText(visibleText)
    }

    private fun XPostEnrichment.withResolvedVisibleText(visibleText: String?): XPostEnrichment {
        val resolvedContent =
            selectTweetText(
                oEmbedContent = null,
                pageContent = content,
                visibleText = visibleText,
            ) ?: content

        return copy(content = resolvedContent)
    }

    private fun fetchOEmbed(sourceUrl: String): JSONObject? {
        val encodedUrl = URLEncoder.encode(sourceUrl, StandardCharsets.UTF_8.name())
        val endpoint = "https://publish.twitter.com/oembed?omit_script=true&dnt=true&url=$encodedUrl"
        val body = fetchText(endpoint, acceptJson = true) ?: return null
        return JSONObject(body)
    }

    private fun fetchText(
        url: String,
        acceptJson: Boolean = false,
    ): String? {
        val connection = URL(url).openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = true
            connection.connectTimeout = 4_000
            connection.readTimeout = 6_000
            connection.setRequestProperty("User-Agent", "Quoti/0.1.3 (Android)")
            if (acceptJson) {
                connection.setRequestProperty("Accept", "application/json")
            }

            if (connection.responseCode !in 200..299) {
                return null
            }

            connection.inputStream.bufferedReader().use { reader -> reader.readText() }
        } finally {
            connection.disconnect()
        }
    }
}

data class XPostEnrichment(
    val canonicalUrl: String?,
    val authorName: String?,
    val authorHandle: String?,
    val authorAvatarUrl: String?,
    val content: String?,
    val media: List<PostMedia>,
    val relatedPost: RelatedPost?,
    val publishedAt: String? = null,
) {
    fun toRelatedPost(): RelatedPost? {
        val relatedContent = content?.trim().orEmpty()
        if (relatedContent.isEmpty() && media.isEmpty()) {
            return null
        }
        return RelatedPost(
            authorHandle = authorHandle.displayTextOrNull(),
            authorName = authorName.displayTextOrNull(),
            authorAvatarUrl = authorAvatarUrl,
            content = relatedContent,
            media = media,
            sourceUrl = canonicalUrl,
        )
    }
}

internal fun syndicationTokenForStatusId(statusId: String): String {
    val numericId = statusId.toDoubleOrNull() ?: return "1"
    val value = (numericId / 1_000_000_000_000_000.0) * Math.PI
    if (!value.isFinite() || value <= 0.0) {
        return "1"
    }

    val intPart = kotlin.math.floor(value).toLong()
    var frac = value - intPart.toDouble()
    var delta = 0.5 * Math.ulp(value)
    val digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    val out = StringBuilder(intPart.toString(36))
    var count = 0

    while (frac >= delta && count < 20) {
        frac *= 36.0
        delta *= 36.0
        var digit = kotlin.math.floor(frac).toInt().coerceIn(0, 35)
        frac -= digit
        if (frac >= 0.5 && delta >= 0.5) {
            digit = (digit + 1).coerceAtMost(35)
            frac = 0.0
        }
        out.append(digits[digit])
        count += 1
    }

    return out
        .toString()
        .replace(Regex("(0+|\\.)"), "")
        .ifEmpty { "1" }
}

internal data class XFxTwitterParsedTweet(
    val enrichment: XPostEnrichment,
    val replyingToStatusId: String? = null,
)

internal fun mergeXPostEnrichments(
    primary: XPostEnrichment,
    fallback: XPostEnrichment?,
): XPostEnrichment {
    if (fallback == null) {
        return primary
    }

    val mergedRelatedPost =
        when {
            primary.relatedPost == null -> fallback.relatedPost
            fallback.relatedPost == null -> primary.relatedPost
            else ->
                primary.relatedPost.copy(
                    authorName = primary.relatedPost.authorName ?: fallback.relatedPost.authorName,
                    authorHandle = primary.relatedPost.authorHandle ?: fallback.relatedPost.authorHandle,
                    authorAvatarUrl = primary.relatedPost.authorAvatarUrl ?: fallback.relatedPost.authorAvatarUrl,
                    content = pickMoreCompleteTweetText(primary.relatedPost.content, fallback.relatedPost.content).orEmpty(),
                    media = primary.relatedPost.media.ifEmpty { fallback.relatedPost.media },
                    sourceUrl = primary.relatedPost.sourceUrl ?: fallback.relatedPost.sourceUrl,
                )
        }

    return primary.copy(
        canonicalUrl = primary.canonicalUrl ?: fallback.canonicalUrl,
        authorName = primary.authorName ?: fallback.authorName,
        authorHandle = primary.authorHandle ?: fallback.authorHandle,
        authorAvatarUrl = primary.authorAvatarUrl ?: fallback.authorAvatarUrl,
        content = pickMoreCompleteTweetText(primary.content, fallback.content),
        media = primary.media.ifEmpty { fallback.media },
        relatedPost = mergedRelatedPost,
        publishedAt = primary.publishedAt ?: fallback.publishedAt,
    )
}

private fun pickMoreCompleteTweetText(
    primary: String?,
    fallback: String?,
): String? {
    val primaryText = primary?.trim()?.takeIf { it.isNotEmpty() }
    val fallbackText = fallback?.trim()?.takeIf { it.isNotEmpty() }

    if (primaryText == null) return fallbackText
    if (fallbackText == null) return primaryText

    return if (fallbackText.length > primaryText.length) fallbackText else primaryText
}

internal object XFxTwitterTweetParser {
    fun parse(
        jsonText: String,
        requestedStatusId: String? = null,
        includeRelatedPost: Boolean = true,
    ): XFxTwitterParsedTweet? {
        val root = runCatching { JSONObject(jsonText) }.getOrNull() ?: return null
        val code = root.optInt("code", 200)
        if (code !in 200..299) {
            return null
        }
        val tweet = root.optJSONObject("tweet") ?: return null
        return parseTweetObject(
            tweet = tweet,
            requestedStatusId = requestedStatusId,
            includeRelatedPost = includeRelatedPost,
        )
    }

    private fun parseTweetObject(
        tweet: JSONObject,
        requestedStatusId: String? = null,
        includeRelatedPost: Boolean = false,
    ): XFxTwitterParsedTweet? {
        val idStr = tweet.optString("id").displayTextOrNull()
        if (requestedStatusId != null && idStr != null && idStr != requestedStatusId) {
            return null
        }

        val author = tweet.optJSONObject("author")
        val screenName = author?.optString("screen_name")?.displayTextOrNull()
        val authorHandle = screenName?.let { handle -> "@$handle" }
        val authorName = author?.optString("name")?.displayTextOrNull()
        val authorAvatarUrl =
            author
                ?.optString("avatar_url")
                ?.displayTextOrNull()
                ?.normalizedProfileImageUrl()
        val canonicalUrl =
            tweet.optString("url").displayTextOrNull()
                ?: if (screenName != null && idStr != null) {
                    "https://x.com/$screenName/status/$idStr"
                } else {
                    null
                }
        val createdTimestamp = tweet.optLong("created_timestamp", 0L)
        val publishedAt =
            if (createdTimestamp > 0L) {
                runCatching { Instant.ofEpochSecond(createdTimestamp).toString() }.getOrNull()
            } else {
                null
            } ?: tweet.optString("created_at").displayTextOrNull()
        val content = extractTweetText(tweet)
        val media = extractTweetMedia(tweet.optJSONObject("media"))
        val relatedPost =
            if (includeRelatedPost) {
                tweet
                    .optJSONObject("quote")
                    ?.let { quote ->
                        parseTweetObject(
                            tweet = quote,
                            requestedStatusId = null,
                            includeRelatedPost = false,
                        )
                    }
                    ?.enrichment
                    ?.toRelatedPost()
            } else {
                null
            }

        if (content.isNullOrBlank() && media.isEmpty() && relatedPost == null) {
            return null
        }

        val replyingToStatusId = tweet.optString("replying_to_status").displayTextOrNull()
        return XFxTwitterParsedTweet(
            enrichment =
                XPostEnrichment(
                    canonicalUrl = canonicalUrl,
                    authorName = authorName,
                    authorHandle = authorHandle,
                    authorAvatarUrl = authorAvatarUrl,
                    content = content,
                    media = media,
                    relatedPost = relatedPost,
                    publishedAt = publishedAt,
                ),
            replyingToStatusId = replyingToStatusId,
        )
    }

    private fun extractTweetText(tweet: JSONObject): String? {
        var text = tweet.optString("text").displayTextOrNull() ?: return null
        val replyingTo = tweet.optString("replying_to").displayTextOrNull()
        val displayRange = tweet.optJSONObject("raw_text")?.optJSONArray("display_text_range")
        val rangeStart = displayRange?.optInt(0, 0) ?: 0

        if (replyingTo != null && rangeStart > 0) {
            val stripped =
                text.replace(
                    Regex("""^(?:@[A-Za-z0-9_]{1,15}\s+)+"""),
                    "",
                )
            if (stripped.isNotBlank()) {
                text = stripped
            }
        }

        return text.cleanTweetText()
    }

    private fun extractTweetMedia(mediaObject: JSONObject?): List<PostMedia> {
        if (mediaObject == null) {
            return emptyList()
        }

        val allItems = mediaObject.optJSONArray("all")
        if (allItems != null && allItems.length() > 0) {
            val parsed =
                buildList {
                    for (index in 0 until allItems.length()) {
                        val item = allItems.optJSONObject(index) ?: continue
                        parseMediaItem(item)?.let(::add)
                    }
                }.take(4)
            if (parsed.isNotEmpty()) {
                return parsed
            }
        }

        val fallback = mutableListOf<PostMedia>()
        mediaObject.optJSONArray("videos")?.let { videos ->
            for (index in 0 until videos.length()) {
                val item = videos.optJSONObject(index) ?: continue
                parseVideoItem(item)?.let(fallback::add)
            }
        }
        mediaObject.optJSONArray("photos")?.let { photos ->
            for (index in 0 until photos.length()) {
                val item = photos.optJSONObject(index) ?: continue
                parsePhotoItem(item)?.let(fallback::add)
            }
        }

        return fallback.take(4)
    }

    private fun parseMediaItem(item: JSONObject): PostMedia? {
        return when (item.optString("type").lowercase()) {
            "video", "gif", "animated_gif" -> parseVideoItem(item)
            "photo", "image" -> parsePhotoItem(item)
            else -> if (item.optJSONArray("formats") != null) parseVideoItem(item) else parsePhotoItem(item)
        }
    }

    private fun parsePhotoItem(item: JSONObject): PostMedia.Image? {
        val rawUrl = item.optString("url").displayTextOrNull() ?: return null
        val normalized = rawUrl.normalizedMediaUrl()
        val variants = if (normalized != rawUrl) listOf(rawUrl) else emptyList()
        val alt = item.optString("altText").displayTextOrNull()
        return PostMedia.Image(
            url = normalized,
            variants = variants,
            alt = alt,
        )
    }

    private fun parseVideoItem(item: JSONObject): PostMedia.Video? {
        val primaryUrl = item.optString("url").displayTextOrNull()?.normalizedMediaUrl()
        val thumbnailUrl = item.optString("thumbnail_url").displayTextOrNull()?.normalizedMediaUrl()
        val alt = item.optString("altText").displayTextOrNull()
        val formats = item.optJSONArray("formats")
        val variants =
            buildList {
                if (primaryUrl != null && (".mp4" in primaryUrl.lowercase() || ".m3u8" in primaryUrl.lowercase())) {
                    add(primaryUrl)
                }
                if (formats != null) {
                    for (index in 0 until formats.length()) {
                        val formatUrl =
                            formats
                                .optJSONObject(index)
                                ?.optString("url")
                                ?.displayTextOrNull()
                                ?.normalizedMediaUrl()
                                ?: continue
                        if (".mp4" in formatUrl.lowercase() || ".m3u8" in formatUrl.lowercase()) {
                            add(formatUrl)
                        }
                    }
                }
            }.distinct().sortedByDescending { url -> url.videoVariantScore() }

        if (variants.isEmpty() && thumbnailUrl == null) {
            return null
        }

        return PostMedia.Video(
            variants = variants,
            url = variants.firstOrNull { url -> ".mp4" in url.lowercase() } ?: variants.firstOrNull(),
            posterUrl = thumbnailUrl,
            alt = alt,
        )
    }
}

internal object XSyndicationTweetParser {
    fun parse(
        jsonText: String,
        requestedStatusId: String? = null,
        includeRelatedPost: Boolean = true,
    ): XPostEnrichment? {
        val root = runCatching { JSONObject(jsonText) }.getOrNull() ?: return null
        return parseTweetObject(
            tweet = root,
            requestedStatusId = requestedStatusId,
            includeRelatedPost = includeRelatedPost,
        )
    }

    private fun parseTweetObject(
        tweet: JSONObject,
        requestedStatusId: String? = null,
        includeRelatedPost: Boolean = false,
    ): XPostEnrichment? {
        val idStr = tweet.optString("id_str").displayTextOrNull()
        if (requestedStatusId != null && idStr != null && idStr != requestedStatusId) {
            return null
        }

        val user = tweet.optJSONObject("user")
        val screenName = user?.optString("screen_name")?.displayTextOrNull()
        val authorHandle = screenName?.let { handle -> "@$handle" }
        val authorName = user?.optString("name")?.displayTextOrNull()
        val authorAvatarUrl =
            user
                ?.optString("profile_image_url_https")
                ?.displayTextOrNull()
                ?.normalizedProfileImageUrl()
        val canonicalUrl =
            if (screenName != null && idStr != null) {
                "https://x.com/$screenName/status/$idStr"
            } else {
                null
            }
        val publishedAt = tweet.optString("created_at").displayTextOrNull()
        val content = extractTweetText(tweet)
        val media = extractTweetMedia(tweet)
        val relatedPost =
            if (includeRelatedPost) {
                val relatedObject = tweet.optJSONObject("quoted_tweet") ?: tweet.optJSONObject("parent")
                relatedObject
                    ?.let { related ->
                        parseTweetObject(
                            tweet = related,
                            requestedStatusId = null,
                            includeRelatedPost = false,
                        )
                    }
                    ?.toRelatedPost()
            } else {
                null
            }

        if (content.isNullOrBlank() && media.isEmpty() && relatedPost == null) {
            return null
        }

        return XPostEnrichment(
            canonicalUrl = canonicalUrl,
            authorName = authorName,
            authorHandle = authorHandle,
            authorAvatarUrl = authorAvatarUrl,
            content = content,
            media = media,
            relatedPost = relatedPost,
            publishedAt = publishedAt,
        )
    }

    private fun extractTweetText(tweet: JSONObject): String? {
        val noteText =
            tweet
                .optJSONObject("note_tweet")
                ?.let { note ->
                    note.optString("text").displayTextOrNull()
                        ?: note
                            .optJSONObject("note_tweet_results")
                            ?.optJSONObject("result")
                            ?.optString("text")
                            ?.displayTextOrNull()
                }
        if (noteText != null) {
            return noteText.cleanTweetText()
        }

        var rawText = tweet.optString("text").displayTextOrNull() ?: return null
        val urlEntities = tweet.optJSONObject("entities")?.optJSONArray("urls")
        if (urlEntities != null) {
            for (index in 0 until urlEntities.length()) {
                val entity = urlEntities.optJSONObject(index) ?: continue
                val shortUrl = entity.optString("url").displayTextOrNull() ?: continue
                val expandedUrl = entity.optString("expanded_url").displayTextOrNull() ?: continue
                rawText = rawText.replace(shortUrl, expandedUrl)
            }
        }

        return rawText.cleanTweetText()
    }

    private fun extractTweetMedia(tweet: JSONObject): List<PostMedia> {
        val mediaDetails = tweet.optJSONArray("mediaDetails")
        if (mediaDetails != null && mediaDetails.length() > 0) {
            val parsed =
                buildList {
                    for (index in 0 until mediaDetails.length()) {
                        val item = mediaDetails.optJSONObject(index) ?: continue
                        parseMediaDetail(item)?.let(::add)
                    }
                }.take(4)
            if (parsed.isNotEmpty()) {
                return parsed
            }
        }

        val fallbackMedia = mutableListOf<PostMedia>()
        tweet.optJSONObject("video")?.let { videoObject ->
            val poster = videoObject.optString("poster").displayTextOrNull()?.normalizedMediaUrl()
            val variantsArray = videoObject.optJSONArray("variants")
            val variants =
                buildList {
                    if (variantsArray != null) {
                        for (index in 0 until variantsArray.length()) {
                            val src =
                                variantsArray
                                    .optJSONObject(index)
                                    ?.optString("src")
                                    ?.displayTextOrNull()
                                    ?.normalizedMediaUrl()
                                    ?: continue
                            if (".mp4" in src.lowercase() || ".m3u8" in src.lowercase()) {
                                add(src)
                            }
                        }
                    }
                }.distinct().sortedByDescending { url -> url.videoVariantScore() }
            if (variants.isNotEmpty() || poster != null) {
                fallbackMedia +=
                    PostMedia.Video(
                        variants = variants,
                        url = variants.firstOrNull { url -> ".mp4" in url.lowercase() } ?: variants.firstOrNull(),
                        posterUrl = poster,
                    )
            }
        }

        val photos = tweet.optJSONArray("photos")
        if (photos != null) {
            for (index in 0 until photos.length()) {
                val photo = photos.optJSONObject(index) ?: continue
                val rawUrl = photo.optString("url").displayTextOrNull() ?: continue
                val normalized = rawUrl.normalizedMediaUrl()
                val variants = if (normalized != rawUrl) listOf(rawUrl) else emptyList()
                fallbackMedia +=
                    PostMedia.Image(
                        url = normalized,
                        variants = variants,
                        alt = photo.optString("accessibilityLabel").displayTextOrNull(),
                    )
            }
        }

        if (fallbackMedia.isNotEmpty()) {
            return fallbackMedia.take(4)
        }

        val cardImageUrl = extractCardPreviewImageUrl(tweet.optJSONObject("card"))
        return if (cardImageUrl != null) {
            listOf(PostMedia.Image(url = cardImageUrl))
        } else {
            emptyList()
        }
    }

    private fun parseMediaDetail(item: JSONObject): PostMedia? {
        val type = item.optString("type").lowercase()
        val rawMediaUrl = item.optString("media_url_https").displayTextOrNull()
        val normalizedMediaUrl = rawMediaUrl?.normalizedMediaUrl()
        val alt = item.optString("ext_alt_text").displayTextOrNull()
        val videoInfo = item.optJSONObject("video_info")

        if (type == "video" || type == "animated_gif" || videoInfo != null) {
            val variantsArray = videoInfo?.optJSONArray("variants")
            val variants =
                buildList {
                    if (variantsArray != null) {
                        for (index in 0 until variantsArray.length()) {
                            val variant = variantsArray.optJSONObject(index) ?: continue
                            val url = variant.optString("url").displayTextOrNull()?.normalizedMediaUrl() ?: continue
                            if (".mp4" in url.lowercase() || ".m3u8" in url.lowercase()) {
                                add(url)
                            }
                        }
                    }
                }.distinct().sortedByDescending { url -> url.videoVariantScore() }

            if (variants.isEmpty() && normalizedMediaUrl == null) {
                return null
            }

            return PostMedia.Video(
                variants = variants,
                url = variants.firstOrNull { url -> ".mp4" in url.lowercase() } ?: variants.firstOrNull(),
                posterUrl = normalizedMediaUrl,
                alt = alt,
            )
        }

        if (normalizedMediaUrl == null) {
            return null
        }

        val variants = if (rawMediaUrl != normalizedMediaUrl) listOf(rawMediaUrl) else emptyList()
        return PostMedia.Image(
            url = normalizedMediaUrl,
            variants = variants,
            alt = alt,
        )
    }

    private fun extractCardPreviewImageUrl(card: JSONObject?): String? {
        val bindingValues = card?.optJSONObject("binding_values") ?: return null
        val preferredKeys =
            listOf(
                "photo_image_full_size_large",
                "summary_photo_image_large",
                "player_image_large",
                "thumbnail_image_large",
                "photo_image_full_size",
                "summary_photo_image",
                "player_image",
                "thumbnail_image",
            )

        for (key in preferredKeys) {
            val imageUrl =
                bindingValues
                    .optJSONObject(key)
                    ?.optJSONObject("image_value")
                    ?.optString("url")
                    ?.displayTextOrNull()
            if (imageUrl != null && !imageUrl.contains("/profile_images/")) {
                return imageUrl
            }
        }

        return null
    }
}

internal object XPostOEmbedParser {
    fun extractTweetText(html: String): String? {
        val paragraph =
            Regex("""<p\b[^>]*>(.*?)</p>""", RegexOption.DOT_MATCHES_ALL)
                .find(html)
                ?.groupValues
                ?.get(1)
                ?: return null

        return paragraph.cleanTweetText(markCollapsedText = paragraph.hasExplicitCollapsedTweetMarker())
    }
}

internal object XPostPageParser {
    private val metaTagPattern =
        Regex(
            pattern = """<meta\b[^>]*>""",
            options = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
        )
    private val htmlAttributePattern =
        Regex(
            pattern = """([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(["'])(.*?)\2""",
            options = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
        )
    private val imageUrlPattern =
        Regex("""https://pbs\.twimg\.com/(?:media|card_img)/[^"'<\s]+""")
    private val profileImageUrlPattern =
        Regex("""https://pbs\.twimg\.com/profile_images/[^"'<\s]+""")
    private val videoPosterPattern =
        Regex("""https://pbs\.twimg\.com/(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)/[^"'<\s]+""")
    private val videoVariantPattern =
        Regex("""https://video\.twimg\.com/[^"'<\s]+?(?:\.mp4|\.m3u8)(?:\?[^"'<\s]+)?""")
    private val statusUrlPattern =
        Regex("""(?:https://(?:x|twitter)\.com)?/([A-Za-z0-9_]{1,15})/status/(\d+)""")
    private val tweetTextPattern =
        Regex("(?:\\\\?\")?(full_text|fullText|text)(?:\\\\?\")?\\s*:\\s*\\\\?\"((?:\\\\.|[^\"\\\\])*)\\\\?\"")

    fun extractTweetText(
        html: String,
        canonicalUrl: String,
        fallbackText: String? = null,
    ): String? {
        val statusId = canonicalUrl.statusId() ?: return null
        val normalized = html.normalizedHtml()
        val fallbackComparison = fallbackText
            ?.toTweetComparisonPrefix()
            ?.takeIf { it.isNotBlank() }
        val windows = extractTargetStatusWindows(normalized, statusId)

        return windows
            .flatMap { window -> extractTweetTextCandidates(window, fallbackComparison) }
            .distinctBy { candidate -> candidate.content.compactForTweetComparison() }
            .sortedWith(
                compareByDescending<XTweetTextCandidate> { candidate ->
                    if (fallbackComparison.isNullOrBlank()) candidate.score else candidate.content.length
                }
                    .thenByDescending { candidate -> candidate.score }
                    .thenByDescending { candidate -> candidate.content.length },
            )
            .firstOrNull()
            ?.content
    }

    fun extractMetaTweetText(html: String): String? {
        return (
            OpenGraphPostPageParser.readMetaContent(html, "og:description")
                ?: OpenGraphPostPageParser.readMetaContent(html, "description")
                ?: OpenGraphPostPageParser.readMetaContent(html, "twitter:description")
        )?.cleanTweetText()
    }

    fun extractMedia(
        html: String,
        canonicalUrl: String? = null,
    ): List<PostMedia> {
        val normalized = html.normalizedHtml()
        extractSchemaMedia(normalized, canonicalUrl)
            .takeIf { media -> media.isNotEmpty() }
            ?.let { media -> return media }

        val targetStatusId = canonicalUrl?.statusId()
        val statusAnchors = if (targetStatusId != null) normalized.extractStatusAnchors() else emptyList()
        val belongsToTargetStatus: (IntRange) -> Boolean =
            if (targetStatusId == null) {
                { true }
            } else {
                { range -> mediaRangeBelongsToStatus(range, targetStatusId, statusAnchors) }
            }
        val rawImageMatches =
            imageUrlPattern
                .findAll(normalized)
                .filter { match -> belongsToTargetStatus(match.range) }
                .map { match -> match.value.normalizedRawMediaUrl() to match.value.normalizedMediaUrl() }
                .filterNot { (_, imageUrl) -> imageUrl.contains("profile_images") }
                .distinctBy { (_, imageUrl) -> imageUrl.mediaIdentity() }
                .take(4)
                .toList()
        val imageUrls = rawImageMatches.map { (_, normalizedUrl) -> normalizedUrl }
        val rawImageUrlByNormalized = rawImageMatches.associate { (rawUrl, normalizedUrl) -> normalizedUrl to rawUrl }
        val videos = extractVideos(normalized, imageUrls, belongsToTargetStatus)
        val videoPosters = videos.mapNotNull { media -> media.posterUrl }.toSet()
        val images =
            imageUrls
                .filterNot { imageUrl -> imageUrl in videoPosters }
                .distinctBy { imageUrl -> imageUrl.mediaIdentity() }
                .take(4)
                .map { imageUrl ->
                    val rawUrl = rawImageUrlByNormalized[imageUrl]
                    PostMedia.Image(
                        url = imageUrl,
                        variants = if (rawUrl != null && rawUrl != imageUrl) listOf(rawUrl) else emptyList(),
                    )
                }
                .toList()

        return (videos + images).take(4)
    }

    private fun extractSchemaMedia(
        normalizedHtml: String,
        canonicalUrl: String?,
    ): List<PostMedia> {
        val targetStatusId = canonicalUrl?.statusId() ?: return emptyList()
        if (
            readItemPropContents(normalizedHtml, "url")
                .none { url -> url.statusId() == targetStatusId }
        ) {
            return emptyList()
        }

        val targetVideoUrl =
            readItemPropContents(normalizedHtml, "contentUrl")
                .firstOrNull { url -> url.isXVideoAssetUrl() }
        if (targetVideoUrl != null) {
            val targetVideoIdentity = targetVideoUrl.videoAssetIdentity()
            val variants =
                (listOf(targetVideoUrl) +
                        videoVariantPattern
                            .findAll(normalizedHtml)
                            .map { match -> match.value.normalizedMediaUrl() }
                            .filter { url -> url.videoAssetIdentity() == targetVideoIdentity }
                            .toList())
                    .distinct()
                    .sortedWith(compareByDescending<String> { url -> url.videoVariantScore() })
                    .take(6)

            if (variants.isNotEmpty()) {
                val posterUrl =
                    readItemPropContents(normalizedHtml, "thumbnailUrl")
                        .firstOrNull { url -> url.isXImageAssetUrl() }

                return listOf(
                    PostMedia.Video(
                        variants = variants,
                        url = variants.firstOrNull { url -> ".mp4" in url.lowercase() } ?: variants.firstOrNull(),
                        posterUrl = posterUrl,
                    ),
                )
            }
        }

        val imageUrls =
            (readItemPropContents(normalizedHtml, "image") +
                    readItemPropContents(normalizedHtml, "thumbnailUrl"))
                .filter { url -> url.isXImageAssetUrl() }
                .distinctBy { url -> url.mediaIdentity() }
                .take(4)

        return imageUrls.map { url -> PostMedia.Image(url = url) }
    }

    private fun readItemPropContents(
        html: String,
        itemProp: String,
    ): List<String> {
        return metaTagPattern
            .findAll(html)
            .map { match ->
                htmlAttributePattern
                    .findAll(match.value)
                    .associate { attribute ->
                        attribute.groupValues[1].lowercase() to attribute.groupValues[3]
                    }
            }
            .filter { attributes -> attributes["itemprop"]?.equals(itemProp, ignoreCase = true) == true }
            .mapNotNull { attributes ->
                attributes["content"]
                    ?.decodeHtmlEntities()
                    ?.normalizedMediaUrl()
                    ?.takeIf { url -> url.isNotBlank() }
            }
            .distinct()
            .toList()
    }

    private fun String.isXImageAssetUrl(): Boolean {
        val value = lowercase()
        return value.startsWith("https://pbs.twimg.com/") &&
            ("/media/" in value || "/card_img/" in value) &&
            !value.contains("/profile_images/")
    }

    private fun String.isXVideoAssetUrl(): Boolean {
        val value = lowercase()
        return value.startsWith("https://video.twimg.com/") &&
            (".mp4" in value || ".m3u8" in value)
    }

    private fun String.videoAssetIdentity(): String {
        val path = runCatching { URI(this).path }.getOrNull().orEmpty()
        return Regex("""/(?:amplify_video|ext_tw_video|tweet_video)/([^/]+)(?:/|$)""")
            .find(path)
            ?.groupValues
            ?.get(1)
            ?: path
    }

    fun extractAuthorAvatarUrl(
        html: String,
        authorHandle: String?,
    ): String? {
        val normalized = html.normalizedHtml()
        val profileImageMatches = profileImageUrlPattern.findAll(normalized).toList()
        if (profileImageMatches.isEmpty()) {
            return null
        }

        val handle = authorHandle
            ?.removePrefix("@")
            ?.takeIf { it.isNotBlank() }
        val selected =
            handle?.let { author ->
                val handleRanges =
                    Regex(Regex.escape(author), RegexOption.IGNORE_CASE)
                        .findAll(normalized)
                        .map { match -> match.range }
                        .toList()
                val afterHandleMatch =
                    profileImageMatches
                        .mapNotNull { match ->
                            handleRanges
                                .filter { range -> match.range.first >= range.last }
                                .minOfOrNull { range -> match.range.first - range.last }
                                ?.takeIf { distance -> distance <= 1_200 }
                                ?.let { distance -> match to distance }
                        }
                        .minByOrNull { (_, distance) -> distance }
                        ?.first

                afterHandleMatch
                    ?: profileImageMatches
                        .mapNotNull { match ->
                            handleRanges
                                .minOfOrNull { range -> match.range.distanceTo(range) }
                                ?.takeIf { distance -> distance <= 1_200 }
                                ?.let { distance -> match to distance }
                        }
                        .minByOrNull { (_, distance) -> distance }
                        ?.first
            } ?: profileImageMatches.firstOrNull()

        return selected?.value?.normalizedProfileImageUrl()
    }

    fun extractRelatedStatusUrl(
        html: String,
        canonicalUrl: String,
    ): String? {
        val normalized = html.normalizedHtml()
        val canonicalStatusId = canonicalUrl.statusId()
        val quotedStatusIds = extractQuotedStatusIds(normalized, canonicalStatusId)
        val candidates =
            statusUrlPattern
                .findAll(normalized)
                .map { match ->
                    XStatusCandidate(
                        handle = match.groupValues[1],
                        statusId = match.groupValues[2],
                        range = match.range,
                    )
                }
                .filterNot { candidate -> candidate.statusId == canonicalStatusId }
                .filterNot { candidate -> candidate.handle.isReservedXPathSegment() }
                .distinctBy { candidate -> candidate.statusId }
                .toList()

        val selected =
            candidates.firstOrNull { candidate ->
                candidate.statusId in quotedStatusIds &&
                    isCompatibleRelatedStatusId(candidate.statusId, canonicalStatusId, allowSyntheticExplicitQuote = true)
            }
                ?: candidates.firstOrNull { candidate ->
                    hasRelatedSignalAround(normalized, candidate.range) &&
                        isCompatibleRelatedStatusId(candidate.statusId, canonicalStatusId, allowSyntheticExplicitQuote = true)
                }
                ?: candidates.firstOrNull { candidate ->
                    hasEmbeddedStatusCardAround(normalized, candidate.range) &&
                        isCompatibleRelatedStatusId(candidate.statusId, canonicalStatusId, allowSyntheticExplicitQuote = false)
                }

        return selected?.toString()
    }

    private fun extractQuotedStatusIds(
        normalizedHtml: String,
        canonicalStatusId: String?,
    ): Set<String> {
        val windows =
            if (canonicalStatusId != null) {
                extractTargetStatusWindows(normalizedHtml, canonicalStatusId)
                    .map { window -> window.text }
                    .ifEmpty { listOf(normalizedHtml) }
            } else {
                listOf(normalizedHtml)
            }
        val refPattern =
            Regex(
                pattern = """quoted_tweet_results.{0,400}?TweetResults:(\d+)""",
                option = RegexOption.DOT_MATCHES_ALL,
            )

        return windows
            .flatMap { window -> refPattern.findAll(window).map { match -> match.groupValues[1] }.toList() }
            .toSet()
    }

    private fun isCompatibleRelatedStatusId(
        candidateStatusId: String,
        canonicalStatusId: String?,
        allowSyntheticExplicitQuote: Boolean,
    ): Boolean {
        val canonicalId = canonicalStatusId?.toLongOrNull() ?: return true
        val candidateId = candidateStatusId.toLongOrNull() ?: return true

        if (canonicalId >= 1_000_000_000_000L && candidateId >= 1_000_000_000_000L) {
            return candidateId < canonicalId
        }

        if (allowSyntheticExplicitQuote) {
            return true
        }

        return candidateId < canonicalId
    }

    private fun extractTargetStatusWindows(
        normalizedHtml: String,
        statusId: String,
    ): List<XHtmlWindow> {
        val anchorRanges =
            normalizedHtml
                .extractStatusAnchors()
                .filter { anchor -> anchor.statusId == statusId }
                .map { anchor -> anchor.range }
                .sortedBy { range -> range.first }

        return anchorRanges
            .map { range ->
                val start = (range.first - 30_000).coerceAtLeast(0)
                val end = (range.last + 50_000).coerceAtMost(normalizedHtml.length)

                start to end
            }
            .distinct()
            .map { (start, end) ->
                XHtmlWindow(
                    text = normalizedHtml.substring(start, end),
                )
            }
    }

    private fun extractTweetTextCandidates(
        window: XHtmlWindow,
        fallbackComparison: String?,
    ): List<XTweetTextCandidate> {
        return tweetTextPattern
            .findAll(window.text)
            .mapNotNull { match ->
                val content =
                    match
                        .groupValues[2]
                        .decodeJsonText()
                        .cleanTweetText()
                        ?: return@mapNotNull null
                val comparison = content.compactForTweetComparison()

                if (!content.isLikelyTweetText()) {
                    return@mapNotNull null
                }

                if (fallbackComparison != null && !comparison.isCompatibleWithFallback(fallbackComparison)) {
                    return@mapNotNull null
                }

                val context = window.text.contextAround(match.range)

                XTweetTextCandidate(
                    content = content,
                    score =
                        scoreTweetTextCandidate(
                            key = match.groupValues[1],
                            context = context,
                            comparison = comparison,
                            fallbackComparison = fallbackComparison,
                        ),
                )
            }
            .toList()
    }

    private fun scoreTweetTextCandidate(
        key: String,
        context: String,
        comparison: String,
        fallbackComparison: String?,
    ): Int {
        var score =
            when (key) {
                "full_text", "fullText" -> 120
                else -> 20
            }
        val normalizedContext = context.lowercase()

        if ("note_tweet" in normalizedContext || "notetweet" in normalizedContext) {
            score += 180
        }

        if ("legacy" in normalizedContext) {
            score += 80
        }

        if ("tweet_results" in normalizedContext || "tweetresults" in normalizedContext) {
            score += 40
        }

        if (fallbackComparison != null) {
            val commonPrefixLength = comparison.commonPrefixLength(fallbackComparison)

            score += (commonPrefixLength * 4).coerceAtMost(220)

            if (comparison.startsWith(fallbackComparison)) {
                score += 260
            }

            if (comparison.length > fallbackComparison.length) {
                score += (comparison.length - fallbackComparison.length).coerceAtMost(120)
            }
        }

        return score + (comparison.length / 4).coerceAtMost(100)
    }

    private fun extractVideos(
        normalizedHtml: String,
        fallbackPosters: List<String>,
        belongsToTargetStatus: (IntRange) -> Boolean = { true },
    ): List<PostMedia.Video> {
        val variantMatches =
            videoVariantPattern
                .findAll(normalizedHtml)
                .filter { match -> belongsToTargetStatus(match.range) }
                .toList()
        val variants =
            variantMatches
                .map { match -> match.value.normalizedMediaUrl() }
                .distinct()
                .sortedWith(
                    compareByDescending<String> { url -> url.videoVariantScore() },
                )
                .take(6)
                .toList()
        val posters =
            videoPosterPattern
                .findAll(normalizedHtml)
                .filter { match -> belongsToTargetStatus(match.range) }
                .map { match -> match.value.normalizedMediaUrl() }
                .distinct()
                .take(2)
                .toList()
        val selectedPosters =
            posters.ifEmpty {
                fallbackPosters
                    .takeIf { it.isNotEmpty() && normalizedHtml.hasVideoEntitySignalAround(variantMatches) }
                    ?.take(1)
                    .orEmpty()
            }

        if (variants.isEmpty()) {
            return emptyList()
        }

        if (selectedPosters.isEmpty() && fallbackPosters.isNotEmpty()) {
            return emptyList()
        }

        return listOf(
            PostMedia.Video(
                variants = variants,
                url = variants.firstOrNull { url -> ".mp4" in url } ?: variants.firstOrNull(),
                posterUrl = selectedPosters.firstOrNull(),
            ),
        )
    }

    private fun String.hasVideoEntitySignalAround(matches: List<MatchResult>): Boolean {
        return matches.any { match ->
            val start = (match.range.first - 1_200).coerceAtLeast(0)
            val end = (match.range.last + 1_200).coerceAtMost(lastIndex)
            val window = substring(start, end + 1).lowercase()

            "video_info" in window ||
                "videoinfo" in window ||
                "video_variant" in window ||
                "animated_gif" in window ||
                "<video" in window ||
                "\"type\":\"video\"" in window ||
                "type:\"video\"" in window ||
                "type:video" in window
        }
    }

    private fun hasRelatedSignalAround(
        value: String,
        range: IntRange,
    ): Boolean {
        val start = (range.first - 1_000).coerceAtLeast(0)
        val end = (range.last + 1_000).coerceAtMost(value.lastIndex)
        val window = value.substring(start, end + 1).lowercase()

        return "quoted_status" in window ||
            "quotedstatus" in window ||
            "quoted_status_permalink" in window ||
            "quoted_tweet_results" in window
    }

    private fun hasEmbeddedStatusCardAround(
        value: String,
        range: IntRange,
    ): Boolean {
        val start = (range.first - 500).coerceAtLeast(0)
        val end = (range.last + 5_000).coerceAtMost(value.lastIndex)
        val window = value.substring(start, end + 1).lowercase()

        return "data-href" in window &&
            "role=\"link\"" in window &&
            ("line-clamp-5" in window || "media_entities" in window || "<video" in window)
    }

    private data class XStatusCandidate(
        val handle: String,
        val statusId: String,
        val range: IntRange,
    ) {
        override fun toString(): String = "https://x.com/$handle/status/$statusId"
    }

    private data class XHtmlWindow(
        val text: String,
    )

    private data class XTweetTextCandidate(
        val content: String,
        val score: Int,
    )
}

private data class XStatusAnchor(
    val statusId: String,
    val range: IntRange,
)

internal fun selectTweetText(
    oEmbedContent: String?,
    pageContent: String?,
    visibleText: String? = null,
): String? {
    val oEmbedText = oEmbedContent?.takeIf { it.isNotBlank() }
    val pageText = pageContent?.takeIf { it.isNotBlank() }
    val visibleShareText =
        visibleText
            ?.takeUnless { it.isLikelySourceOnlyText() }
            ?.cleanTweetText()
            ?.takeIf { it.isLikelyTweetText() }

    if (oEmbedText == null) {
        return selectTweetTextFromPageAndVisible(pageText, visibleShareText)
    }

    val oEmbedComparison = oEmbedText.toTweetTextSelectionComparison()
    val pageComparison = pageText?.toTweetTextSelectionComparison()
    val visibleComparison = visibleShareText?.toTweetTextSelectionComparison()
    val visibleCompletesOEmbed =
        !visibleComparison.isNullOrBlank() &&
            oEmbedComparison.isNotBlank() &&
            visibleComparison.length > oEmbedComparison.length &&
            visibleComparison.isCompatibleWithFallback(oEmbedComparison)
    val visibleCompletesPage =
        !visibleComparison.isNullOrBlank() &&
            !pageComparison.isNullOrBlank() &&
            visibleComparison.length > pageComparison.length &&
            visibleComparison.isCompatibleWithFallback(pageComparison)

    if (visibleShareText != null && (visibleCompletesOEmbed || visibleCompletesPage)) {
        return visibleShareText
    }

    if (pageText == null || pageComparison == null) {
        return oEmbedText
    }

    val pageCompletesOEmbed =
        oEmbedComparison.isNotBlank() &&
            pageComparison.length > oEmbedComparison.length &&
            pageComparison.isCompatibleWithFallback(oEmbedComparison)

    return if (pageCompletesOEmbed && oEmbedText.hasBracketedTruncationMarker()) {
        pageText
    } else if (pageCompletesOEmbed && pageText.length > oEmbedText.length) {
        pageText
    } else {
        oEmbedText
    }
}

private fun selectTweetTextFromPageAndVisible(
    pageText: String?,
    visibleShareText: String?,
): String? {
    if (pageText == null) {
        return visibleShareText
    }
    if (visibleShareText == null) {
        return pageText
    }

    val pageComparison = pageText.toTweetTextSelectionComparison()
    val visibleComparison = visibleShareText.toTweetTextSelectionComparison()

    return if (
        visibleComparison.length > pageComparison.length &&
        visibleComparison.isCompatibleWithFallback(pageComparison)
    ) {
        visibleShareText
    } else {
        pageText
    }
}

private fun String.toAuthorHandle(): String? {
    val path = runCatching { URI(this).path }.getOrNull() ?: return null
    val handle = path.split("/").firstOrNull { it.isNotBlank() } ?: return null
    return "@$handle"
}

private fun String?.toPlatformAuthorHandle(platform: SocialPlatform): String? {
    if (isNullOrBlank()) {
        return null
    }

    val uri = runCatching { URI(this) }.getOrNull() ?: return null
    val segments = uri.path.split("/").filter { it.isNotBlank() }

    return when (platform) {
        SocialPlatform.Threads ->
            segments
                .firstOrNull()
                ?.removePrefix("@")
                ?.displayTextOrNull()
                ?.let { handle -> "@$handle" }

        SocialPlatform.LinkedIn -> {
            if (segments.firstOrNull()?.equals("posts", ignoreCase = true) == true) {
                return segments
                    .getOrNull(1)
                    ?.displayTextOrNull()
                    ?.substringBefore("_")
                    ?.let { handle -> "in/$handle" }
            }

            val handleRootIndex =
                segments.indexOfFirst { segment ->
                    segment.equals("in", ignoreCase = true) ||
                        segment.equals("company", ignoreCase = true) ||
                        segment.equals("school", ignoreCase = true)
                }
            if (handleRootIndex == -1) {
                return null
            }

            segments
                .getOrNull(handleRootIndex + 1)
                ?.displayTextOrNull()
                ?.let { handle -> "${segments[handleRootIndex].lowercase()}/$handle" }
        }

        SocialPlatform.Facebook ->
            segments
                .firstOrNull { segment -> !segment.isReservedFacebookPathSegment() }
                ?.displayTextOrNull()
                ?.let { handle -> "@$handle" }

        else -> null
    }
}

private fun String?.threadsPostCode(): String? {
    if (isNullOrBlank()) {
        return null
    }

    val path = runCatching { URI(this).path }.getOrNull() ?: return null
    val segments = path.split("/").filter { segment -> segment.isNotBlank() }
    val postIndex = segments.indexOfFirst { segment -> segment.equals("post", ignoreCase = true) }

    return segments.getOrNull(postIndex + 1)?.displayTextOrNull()
}

private fun String.statusId(): String? {
    val path = runCatching { URI(this).path }.getOrNull() ?: return null
    val segments = path.split("/").filter { it.isNotBlank() }
    val statusIndex = segments.indexOf("status")
    return segments.getOrNull(statusIndex + 1)
}

private fun String.normalizedHtml(): String {
    return replace("\\/", "/")
        .replace("\\u002F", "/")
        .decodeHtmlEntities()
}

private fun String.normalizedRawMediaUrl(): String {
    return trim()
        .trimEnd('\\')
        .replace("\\/", "/")
        .replace("\\u002F", "/")
        .decodeHtmlEntities()
        .trimEnd(',', ';')
}

private fun String.normalizedMediaUrl(): String {
    return normalizedRawMediaUrl()
        .replace(Regex("""([?&]name=)[A-Za-z0-9_]+"""), "$1large")
        .replace(Regex(""":(?:small|medium|large|orig)$"""), ":large")
}

private fun String.normalizedProfileImageUrl(): String {
    return normalizedMediaUrl()
        .replace(
            Regex("""_normal(\.(?:jpg|jpeg|png|webp))""", RegexOption.IGNORE_CASE),
            "_400x400$1",
        )
}

private fun String.mediaIdentity(): String {
    val path = runCatching { URI(this).path }.getOrNull().orEmpty()
    val fileName = path.substringAfterLast("/")
    return fileName
        .substringBefore("?")
        .substringBefore(":")
        .substringBeforeLast(".", fileName)
}

private fun IntRange.distanceTo(other: IntRange): Int {
    return when {
        last < other.first -> other.first - last
        other.last < first -> first - other.last
        else -> 0
    }
}

private fun mediaRangeBelongsToStatus(
    range: IntRange,
    statusId: String,
    anchors: List<XStatusAnchor>,
): Boolean {
    val targetAnchors = anchors.filter { anchor -> anchor.statusId == statusId }
    if (targetAnchors.isEmpty()) {
        return true
    }

    val precedingAnchor =
        anchors
            .filter { anchor -> anchor.range.first <= range.first }
            .maxByOrNull { anchor -> anchor.range.first }
    if (precedingAnchor != null && range.distanceTo(precedingAnchor.range) <= MaxMediaStatusAnchorDistance) {
        return precedingAnchor.statusId == statusId
    }

    val closestTargetDistance =
        targetAnchors.minOfOrNull { anchor -> range.distanceTo(anchor.range) }
            ?: return false
    val closestOtherDistance =
        anchors
            .filterNot { anchor -> anchor.statusId == statusId }
            .minOfOrNull { anchor -> range.distanceTo(anchor.range) }

    if (closestTargetDistance > MaxMediaStatusAnchorDistance) {
        return false
    }

    return closestOtherDistance == null ||
        closestTargetDistance <= closestOtherDistance ||
        closestOtherDistance > NearbyStatusAnchorDistance
}

private fun String.extractStatusAnchors(): List<XStatusAnchor> {
    // X reuses numeric IDs for users and media. Only post records can delimit ownership.
    val typedObjects =
        Regex("""\{[^{}]{0,512}?(?:\\?")?__typename(?:\\?")?\s*:\s*\\?"([A-Za-z0-9_]+)""")
            .findAll(this)
            .map { match ->
                (match.range.first..findObjectEnd(match.range.first)) to match.groupValues[1]
            }
            .toList()
    val idAnchors =
        Regex("""(?:\\?")?rest_id(?:\\?")?\s*:\s*\\?"?(\d+)""")
            .findAll(this)
            .filter { match ->
                val recordType = typedObjects.lastOrNull { (range, _) -> match.range.first in range }?.second
                recordType == null || recordType == "Tweet" || recordType == "TweetResults"
            }
            .map { match ->
                XStatusAnchor(
                    statusId = match.groupValues[1],
                    range = match.range,
                )
            }
    val tweetResultAnchors =
        Regex("""TweetResults:(\d+)\b""")
            .findAll(this)
            .filter { match ->
                val prefixStart = (match.range.first - 36).coerceAtLeast(0)
                val prefix = substring(prefixStart, match.range.first).lowercase()
                "__ref" !in prefix && "quoted_tweet_results" !in prefix
            }
            .map { match ->
                XStatusAnchor(
                    statusId = match.groupValues[1],
                    range = match.range,
                )
            }
    val statusUrlAnchors =
        Regex("""(?:https://(?:x|twitter)\.com)?/[A-Za-z0-9_]{1,15}/status/(\d+)""")
            .findAll(this)
            .filter { match ->
                val prefixStart = (match.range.first - 60).coerceAtLeast(0)
                val prefix = substring(prefixStart, match.range.first).lowercase()
                "in_reply_to" !in prefix &&
                    "quoted_status_permalink" !in prefix &&
                    "conversation" !in prefix &&
                    "expanded" !in prefix
            }
            .map { match ->
                XStatusAnchor(
                    statusId = match.groupValues[1],
                    range = match.range,
                )
            }

    return (idAnchors + tweetResultAnchors + statusUrlAnchors)
        .distinctBy { anchor -> anchor.statusId to anchor.range.first }
        .sortedBy { anchor -> anchor.range.first }
        .toList()
}

private fun String.findObjectEnd(start: Int): Int {
    var depth = 0
    var quote: Char? = null
    var escaped = false
    for (index in start until length) {
        val char = this[index]
        if (quote != null) {
            if (escaped) {
                escaped = false
            } else if (char == '\\') {
                escaped = true
            } else if (char == quote) {
                quote = null
            }
        } else {
            when (char) {
                '"', '\'' -> quote = char
                '{' -> depth++
                '}' -> if (--depth == 0) return index
            }
        }
    }
    return lastIndex
}

private fun String.isReservedXPathSegment(): Boolean {
    return lowercase() in
        setOf(
            "i",
            "intent",
            "share",
            "home",
            "explore",
            "notifications",
            "messages",
            "search",
        )
}

private fun String.isReservedFacebookPathSegment(): Boolean {
    return lowercase() in
        setOf(
            "permalink.php",
            "story.php",
            "photo.php",
            "watch",
            "groups",
            "share",
            "reel",
            "reels",
            "events",
            "pages",
            "profile.php",
        )
}

private fun String.isLikelyProfileImageUrl(): Boolean {
    val value = lowercase()

    return "profile_pic" in value ||
        "profile_images" in value ||
        "avatar" in value
}

private fun String.normalizedRemoteAssetUrl(): String {
    return trim()
        .trimEnd('\\', '"', '\'', ',', ';', ')', ']', '}')
        .replace("\\/", "/")
        .replace("\\u002F", "/")
        .replace("\\u0026", "&")
        .replace("\\u003D", "=")
        .replace("\\u0025", "%")
        .decodeHtmlEntities()
}

private fun String.remoteAssetIdentity(): String {
    val normalized = normalizedRemoteAssetUrl()
    val path = runCatching { URI(normalized).path }.getOrNull()
    val fileName = path?.substringAfterLast("/")?.takeIf { it.isNotBlank() }

    return fileName ?: normalized.substringBefore("?")
}

private fun String.remoteAssetScore(platform: SocialPlatform): Int {
    val value = lowercase()
    val dimensions =
        Regex("""[sp](\d+)x(\d+)""")
            .findAll(value)
            .mapNotNull { match ->
                val width = match.groupValues[1].toIntOrNull() ?: return@mapNotNull null
                val height = match.groupValues[2].toIntOrNull() ?: return@mapNotNull null
                width * height
            }
            .maxOrNull()
            ?: 0
    val signatureScore =
        when (platform) {
            SocialPlatform.Threads ->
                (if ("oh=" in value) 1_000_000_000 else 0) +
                    (if ("oe=" in value) 100_000_000 else 0) +
                    (if ("ccb=" in value) 10_000_000 else 0)

            else -> 0
        }

    return signatureScore + dimensions.coerceAtMost(9_000_000)
}

private fun String.sameRemoteAssetAs(other: String?): Boolean {
    return !other.isNullOrBlank() && remoteAssetIdentity() == other.remoteAssetIdentity()
}

private fun String.isPlatformImageAssetUrl(platform: SocialPlatform): Boolean {
    val value = lowercase()

    if (!value.isPlatformAssetHost(platform) || value.isStaticPlatformAssetUrl(platform)) {
        return false
    }

    return when (platform) {
        SocialPlatform.Threads ->
            Regex("""\.(?:jpg|jpeg|png|webp)(?:[?#]|$)""").containsMatchIn(value) ||
                "/t51." in value

        SocialPlatform.LinkedIn ->
            Regex("""\.(?:jpg|jpeg|png|webp)(?:[?#]|$)""").containsMatchIn(value) ||
                "/dms/image/" in value

        SocialPlatform.Facebook ->
            Regex("""\.(?:jpg|jpeg|png|webp)(?:[?#]|$)""").containsMatchIn(value) ||
                "/lookaside/" in value ||
                "/v/t" in value

        else -> false
    }
}

private fun String.isPlatformVideoAssetUrl(platform: SocialPlatform): Boolean {
    val value = lowercase()

    return value.isPlatformAssetHost(platform) &&
        (".mp4" in value || ".m3u8" in value)
}

private fun String.isPlatformProfileImageUrl(platform: SocialPlatform): Boolean {
    val value = lowercase()

    return when (platform) {
        SocialPlatform.Threads ->
            "/t51.82787-19/" in value ||
                "/t51.2885-19/" in value ||
                "profile_pic" in value ||
                "profilepic" in value ||
                value.isLikelyProfileImageUrl()

        SocialPlatform.LinkedIn ->
            "profile-displayphoto" in value ||
                "profile-framedphoto" in value ||
                "member-photo" in value ||
                value.isLikelyProfileImageUrl()

        SocialPlatform.Facebook ->
            "profile_pic" in value ||
                "profilepic" in value ||
                "/t39.30808-1/" in value ||
                "/t1.6435-1/" in value ||
                value.isLikelyProfileImageUrl()

        else -> false
    }
}

private fun String.isPlatformAssetHost(platform: SocialPlatform): Boolean {
    val value = lowercase()

    return when (platform) {
        SocialPlatform.Threads ->
            "cdninstagram.com" in value ||
                "fbcdn.net" in value ||
                "scontent" in value

        SocialPlatform.LinkedIn ->
            "media.licdn.com" in value ||
                "media-exp" in value ||
                "licdn.com/dms/image/" in value

        SocialPlatform.Facebook ->
            "fbcdn.net" in value ||
                "fbsbx.com" in value ||
                "scontent" in value ||
                "lookaside.facebook.com" in value ||
                "lookaside.fbsbx.com" in value

        else -> false
    }
}

private fun String.isStaticPlatformAssetUrl(platform: SocialPlatform): Boolean {
    val value = lowercase()

    return when (platform) {
        SocialPlatform.Threads ->
            "static.cdninstagram.com/rsrc.php" in value

        SocialPlatform.LinkedIn ->
            "static.licdn.com" in value ||
                "/sc/h/" in value

        SocialPlatform.Facebook ->
            "static.xx.fbcdn.net/rsrc.php" in value ||
                "/rsrc.php/" in value

        else -> false
    }
}

private const val MaxMediaStatusAnchorDistance = 18_000
private const val NearbyStatusAnchorDistance = 12_000

private fun String.videoVariantScore(): Int {
    val resolution =
        Regex("""/(\d+)x(\d+)/""")
            .find(this)
            ?.let { match -> match.groupValues[1].toInt() * match.groupValues[2].toInt() }
            ?: 0
    val formatScore = if (".mp4" in this) 1_000_000_000 else 0

    return formatScore + resolution
}

private fun String.decodeJsonText(): String {
    var decoded = this

    repeat(2) {
        val next =
            runCatching {
                JSONObject("""{"value":"$decoded"}""").getString("value")
            }.getOrNull() ?: return decoded

        if (next == decoded) {
            return decoded
        }

        decoded = next
    }

    return decoded
}

private fun String.cleanTweetText(markCollapsedText: Boolean = false): String? {
    val cleaned =
        replace("\\r\\n", "\n")
        .replace("\\n", "\n")
        .replace("\\r", "\n")
        .replace("\\t", " ")
        .replace(Regex("""(?i)<br\s*/?>"""), "\n")
        .replace(Regex("""<[^>]+>"""), "")
        .decodeHtmlEntities()
        .replace(Regex("""(?m)\s*(?:https?://)?(?:pic\.twitter\.com|t\.co)/\S+\s*$"""), "")
        .lines()
        .joinToString("\n") { line -> line.trim() }
        .replace(Regex("""\(\s+@"""), "(@")
        .trim()

    return (if (markCollapsedText) cleaned.withBracketedTruncationMarker() else cleaned)
        .takeIf { it.isNotBlank() }
}

private fun String.hasCollapsedTweetMarker(): Boolean {
    return Regex(
        pattern = """(?is)(?:…|\.\.\.)\s*<a\b[^>]*>\s*(?:https?://)?(?:pic\.twitter\.com|t\.co)/""",
    ).containsMatchIn(this) ||
        Regex("""(?i)\b(?:voir plus|show more|afficher plus)\b""").containsMatchIn(this)
}

private fun String.hasExplicitCollapsedTweetMarker(): Boolean {
    return Regex("""(?i)\b(?:voir plus|show more|afficher plus)\b""").containsMatchIn(this)
}

private fun String.withBracketedTruncationMarker(): String {
    return replace(
        Regex("""(?i)\s*(?:…|\.\.\.)?\s*(?:voir plus|show more|afficher plus)\s*$"""),
        " [...]",
    ).replace(
        Regex("""\s*(?:…|\.\.\.)\s*$"""),
        " [...]",
    )
}

private fun String.isLikelyTweetText(): Boolean {
    return isNotBlank() &&
        length <= 4_000 &&
        !startsWith("http://") &&
        !startsWith("https://") &&
        !equals("X", ignoreCase = true)
}

private fun String.isLikelySourceOnlyText(): Boolean {
    val trimmed = trim()

    return trimmed.startsWith("http://") || trimmed.startsWith("https://")
}

private fun String?.displayTextOrNull(): String? = this?.trim()?.takeIf { value -> value.isNotEmpty() }

private fun String.toTweetComparisonPrefix(): String {
    return cleanTweetText()
        ?.replace(Regex("""(?i)\s*(?:…|\.\.\.)?\s*(?:show more|voir plus|afficher plus)\s*$"""), "")
        ?.replace(Regex("""\s*(?:…|\.\.\.)\s*$"""), "")
        ?.compactForTweetComparison()
        .orEmpty()
}

private fun String.toTweetTextSelectionComparison(): String {
    return replace(Regex("""\s*\[\.\.\.\]\s*$"""), "")
        .replace(Regex("""(?i)\s*(?:…|\.\.\.)?\s*(?:show more|voir plus|afficher plus)\s*$"""), "")
        .replace(Regex("""\s*(?:…|\.\.\.)\s*$"""), "")
        .compactForTweetComparison()
}

private fun String.hasBracketedTruncationMarker(): Boolean {
    return Regex("""\s*\[\.\.\.\]\s*$""").containsMatchIn(this)
}

private fun String.hasTrailingEllipsisMarker(): Boolean {
    return Regex("""\s*(?:\u2026|\.\.\.)\s*$""").containsMatchIn(this)
}

private fun String.compactForTweetComparison(): String {
    return replace(Regex("""\s+"""), " ")
        .trim()
}

private fun String.isCompatibleWithFallback(fallbackComparison: String): Boolean {
    if (fallbackComparison.isBlank()) {
        return true
    }

    if (startsWith(fallbackComparison) || fallbackComparison.startsWith(this)) {
        return true
    }

    val requiredPrefix =
        ((fallbackComparison.length * 0.7).toInt())
            .coerceAtLeast(16)
            .coerceAtMost(48)

    return commonPrefixLength(fallbackComparison) >= requiredPrefix
}

private fun String.commonPrefixLength(other: String): Int {
    return zip(other).takeWhile { (left, right) -> left == right }.size
}

private fun String.contextAround(
    range: IntRange,
    before: Int = 1_200,
    after: Int = 600,
): String {
    val start = (range.first - before).coerceAtLeast(0)
    val end = (range.last + after).coerceAtMost(lastIndex)

    return substring(start, end + 1)
}

private fun List<PostMedia>.withoutMediaAlreadyOwnedBy(ownedMedia: List<PostMedia>): List<PostMedia> {
    if (ownedMedia.isEmpty()) {
        return this
    }

    val ownedKeys = ownedMedia.flatMap(PostMedia::mediaKeys).toSet()
    return filterNot { media -> media.mediaKeys().any { key -> key in ownedKeys } }
}

private fun PostMedia.mediaKeys(): List<String> {
    return when (this) {
        is PostMedia.Image -> (listOf(url) + variants).map { value -> value.mediaIdentity() }
        is PostMedia.Video -> (listOfNotNull(posterUrl, url) + variants)
            .map { value -> value.mediaIdentity() }
    }
}

private fun String.decodeHtmlEntities(): String {
    return replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace(Regex("""&#x([0-9a-fA-F]+);""")) { match ->
            match.groupValues[1].toIntOrNull(16)?.toCodePointString() ?: match.value
        }
        .replace(Regex("""&#(\d+);""")) { match ->
            match.groupValues[1].toIntOrNull()?.toCodePointString() ?: match.value
        }
}

private fun Int.toCodePointString(): String {
    return runCatching { String(Character.toChars(this)) }.getOrElse { "" }
}

private fun Set<IncomingShareMissingField>.removeIfPresent(
    field: IncomingShareMissingField,
    value: String?,
): Set<IncomingShareMissingField> {
    return if (value.isNullOrBlank()) this else this - field
}
