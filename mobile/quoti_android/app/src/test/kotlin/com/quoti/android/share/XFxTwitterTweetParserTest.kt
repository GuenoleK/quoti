package com.quoti.android.share

import com.quoti.android.core.model.PostMedia
import com.quoti.android.core.model.RelatedPost
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class XFxTwitterTweetParserTest {
    @Test
    fun parsesFullQuotedNoteTweetAndAvatars() {
        val fullQuotedText =
            "Essentially SaaS worked so well because you didn't wanna hire a developer.\n\n" +
                "And SaaS could use the economies of scale to offer it for much cheaper than paying a developer to build the same.\n\n" +
                "And you have the benefit of finally being able to make it completely personalized"
        val json =
            """
            {
              "code": 200,
              "message": "OK",
              "tweet": {
                "url": "https://x.com/sixringsbuild/status/2129220986457231551",
                "id": "2129220986457231551",
                "text": "je le trouve un peu bete parfois... tu sors de twitter tu vends ton saas",
                "created_timestamp": 1796480816,
                "author": {
                  "screen_name": "sixringsbuild",
                  "name": "Sixrings",
                  "avatar_url": "https://pbs.twimg.com/profile_images/2106116337441386496/2joEQgnz_200x200.jpg"
                },
                "quote": {
                  "url": "https://x.com/levelsio/status/2128798637958582422",
                  "id": "2128798637958582422",
                  "text": ${org.json.JSONObject.quote(fullQuotedText)},
                  "is_note_tweet": true,
                  "author": {
                    "screen_name": "levelsio",
                    "name": "@levelsio",
                    "avatar_url": "https://pbs.twimg.com/profile_images/2077111020305162240/PwddgOau_200x200.jpg"
                  }
                }
              }
            }
            """.trimIndent()

        val parsed = XFxTwitterTweetParser.parse(json, requestedStatusId = "2129220986457231551")
        assertNotNull(parsed)
        val post = parsed!!.enrichment
        assertEquals("Sixrings", post.authorName)
        assertEquals("@sixringsbuild", post.authorHandle)
        assertEquals(
            "https://pbs.twimg.com/profile_images/2106116337441386496/2joEQgnz_200x200.jpg",
            post.authorAvatarUrl,
        )
        assertEquals("2026-12-05T14:26:56Z", post.publishedAt)
        assertEquals("je le trouve un peu bete parfois... tu sors de twitter tu vends ton saas", post.content)

        val related = post.relatedPost
        assertNotNull(related)
        assertEquals("@levelsio", related!!.authorHandle)
        assertEquals(
            "https://pbs.twimg.com/profile_images/2077111020305162240/PwddgOau_200x200.jpg",
            related.authorAvatarUrl,
        )
        assertTrue(related.content.endsWith("completely personalized"))
    }

    @Test
    fun parsesMultiPhotoAndReplyGifAndRejectsErrorResponse() {
        val multiPhotoJson =
            """
            {
              "code": 200,
              "tweet": {
                "id": "2129295137818001678",
                "text": "Brighton update",
                "author": { "screen_name": "KalshiFC", "name": "Kalshi FC" },
                "media": {
                  "all": [
                    { "type": "photo", "url": "https://pbs.twimg.com/media/one.jpg?name=orig", "altText": "Coach" },
                    { "type": "photo", "url": "https://pbs.twimg.com/media/two.jpg?name=orig" }
                  ]
                }
              }
            }
            """.trimIndent()

        val multi = XFxTwitterTweetParser.parse(multiPhotoJson, requestedStatusId = "2129295137818001678")
        assertNotNull(multi)
        assertEquals(2, multi!!.enrichment.media.size)
        assertEquals("Coach", (multi.enrichment.media[0] as PostMedia.Image).alt)

        val replyGifJson =
            """
            {
              "code": 200,
              "tweet": {
                "id": "2127818417918894263",
                "text": "@lnstantFoot Y'en a un qui pendra une balle perdue !",
                "raw_text": {
                  "text": "@lnstantFoot Y'en a un qui pendra une balle perdue !",
                  "display_text_range": [13, 52]
                },
                "replying_to": "lnstantFoot",
                "replying_to_status": "2127810675053388277",
                "author": { "screen_name": "PlacideRod64741", "name": "P.R." },
                "media": {
                  "all": [
                    {
                      "type": "gif",
                      "url": "https://video.twimg.com/tweet_video/HYeHkO6WgAAlpRt.mp4",
                      "thumbnail_url": "https://pbs.twimg.com/tweet_video_thumb/HYeHkO6WgAAlpRt.jpg"
                    }
                  ]
                }
              }
            }
            """.trimIndent()

        val reply = XFxTwitterTweetParser.parse(replyGifJson, requestedStatusId = "2127818417918894263")
        assertNotNull(reply)
        assertEquals("Y'en a un qui pendra une balle perdue !", reply!!.enrichment.content)
        assertEquals("2127810675053388277", reply.replyingToStatusId)
        val video = reply.enrichment.media.single() as PostMedia.Video
        assertEquals("https://video.twimg.com/tweet_video/HYeHkO6WgAAlpRt.mp4", video.url)
        assertEquals("https://pbs.twimg.com/tweet_video_thumb/HYeHkO6WgAAlpRt.jpg", video.posterUrl)

        assertNull(XFxTwitterTweetParser.parse("""{"code":404,"message":"NOT_FOUND"}""", requestedStatusId = "123"))
    }

    @Test
    fun mergePrefersCompleteNoteTextAndFillsMissingParentReply() {
        val fx =
            XPostEnrichment(
                canonicalUrl = "https://x.com/a/status/2",
                authorName = "Alice",
                authorHandle = "@a",
                authorAvatarUrl = "https://pbs.twimg.com/profile_images/1/a_200x200.jpg",
                content = "Full untruncated note tweet content from FxTwitter",
                media = emptyList(),
                relatedPost = null,
            )
        val syndication =
            XPostEnrichment(
                canonicalUrl = "https://x.com/a/status/2",
                authorName = "Alice",
                authorHandle = "@a",
                authorAvatarUrl = "https://pbs.twimg.com/profile_images/1/a_400x400.jpg",
                content = "Short truncated",
                media = emptyList(),
                relatedPost =
                    RelatedPost(
                        authorHandle = "@b",
                        authorName = "Bob",
                        content = "Parent tweet from syndication",
                    ),
            )

        val merged = mergeXPostEnrichments(primary = fx, fallback = syndication)
        assertEquals("Full untruncated note tweet content from FxTwitter", merged.content)
        assertEquals("Parent tweet from syndication", merged.relatedPost?.content)
        assertEquals("@b", merged.relatedPost?.authorHandle)
    }
}
