package com.quoti.android.share

import com.quoti.android.core.model.PostMedia
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class XSyndicationTweetParserTest {
    @Test
    fun computesExactSyndicationTokenMatchingTwitterEmbed() {
        assertEquals("6dq1a2xwd93", syndicationTokenForStatusId("20"))
        assertEquals("4ltxr9b3f", syndicationTokenForStatusId("1900000000000000000"))
        assertEquals("5fetxkf3qa", syndicationTokenForStatusId("2067553849628405831"))
        assertEquals("52d5no2wsi", syndicationTokenForStatusId("2089754425812275488"))
    }

    @Test
    fun parsesNoteTweetMultiPhotoAndMediaOnlyQuotedTweet() {
        val json =
            """
            {
              "id_str": "2067889372402205117",
              "created_at": "2026-06-15T14:22:00.000Z",
              "text": "Short truncated text https://t.co/abc",
              "note_tweet": {
                "text": "Full long note tweet text without truncation"
              },
              "user": {
                "name": "Guenole",
                "screen_name": "guenolekikabou",
                "profile_image_url_https": "https://pbs.twimg.com/profile_images/1/avatar_normal.jpg"
              },
              "mediaDetails": [
                {
                  "type": "photo",
                  "media_url_https": "https://pbs.twimg.com/media/first.jpg",
                  "ext_alt_text": "First photo"
                },
                {
                  "type": "photo",
                  "media_url_https": "https://pbs.twimg.com/media/second.png"
                }
              ],
              "quoted_tweet": {
                "id_str": "2067874979631317467",
                "text": "https://t.co/quotedmedia",
                "user": {
                  "name": "Thariq",
                  "screen_name": "trq212",
                  "profile_image_url_https": "https://pbs.twimg.com/profile_images/2/thariq_normal.png"
                },
                "mediaDetails": [
                  {
                    "type": "video",
                    "media_url_https": "https://pbs.twimg.com/ext_tw_video_thumb/456/pu/img/poster.jpg",
                    "video_info": {
                      "variants": [
                        {
                          "content_type": "video/mp4",
                          "url": "https://video.twimg.com/ext_tw_video/456/pu/vid/avc1/1280x720/quoted.mp4?tag=12"
                        },
                        {
                          "content_type": "application/x-mpegURL",
                          "url": "https://video.twimg.com/ext_tw_video/456/pu/pl/quoted.m3u8?tag=12"
                        }
                      ]
                    }
                  }
                ]
              }
            }
            """.trimIndent()

        val parsed = XSyndicationTweetParser.parse(json, requestedStatusId = "2067889372402205117")
        assertNotNull(parsed)
        assertEquals("https://x.com/guenolekikabou/status/2067889372402205117", parsed!!.canonicalUrl)
        assertEquals("2026-06-15T14:22:00.000Z", parsed.publishedAt)
        assertEquals("Guenole", parsed.authorName)
        assertEquals("@guenolekikabou", parsed.authorHandle)
        assertEquals("https://pbs.twimg.com/profile_images/1/avatar_400x400.jpg", parsed.authorAvatarUrl)
        assertEquals("Full long note tweet text without truncation", parsed.content)
        assertEquals(2, parsed.media.size)
        assertEquals("https://pbs.twimg.com/media/first.jpg", (parsed.media[0] as PostMedia.Image).url)
        assertEquals("First photo", (parsed.media[0] as PostMedia.Image).alt)

        val related = parsed.relatedPost
        assertNotNull(related)
        assertEquals("@trq212", related!!.authorHandle)
        assertEquals("", related.content)
        assertEquals(1, related.media.size)
        val relatedVideo = related.media.single() as PostMedia.Video
        assertEquals("https://video.twimg.com/ext_tw_video/456/pu/vid/avc1/1280x720/quoted.mp4?tag=12", relatedVideo.url)
        assertEquals("https://pbs.twimg.com/ext_tw_video_thumb/456/pu/img/poster.jpg", relatedVideo.posterUrl)
    }

    @Test
    fun parsesParentReplyAndLinkCardPreviewAndRejectsMismatchedId() {
        val json =
            """
            {
              "id_str": "2068000000000000000",
              "text": "Great read https://t.co/link123",
              "entities": {
                "urls": [
                  {
                    "url": "https://t.co/link123",
                    "expanded_url": "https://example.com/article"
                  }
                ]
              },
              "user": {
                "name": "Alice",
                "screen_name": "alice"
              },
              "card": {
                "binding_values": {
                  "summary_photo_image_large": {
                    "image_value": {
                      "url": "https://pbs.twimg.com/card_img/123/article.jpg?format=jpg&name=800x419"
                    }
                  }
                }
              },
              "parent": {
                "id_str": "2067900000000000000",
                "text": "Original parent post",
                "user": {
                  "name": "Bob",
                  "screen_name": "bob"
                }
              }
            }
            """.trimIndent()

        assertNull(XSyndicationTweetParser.parse(json, requestedStatusId = "9999999999999999999"))

        val parsed = XSyndicationTweetParser.parse(json, requestedStatusId = "2068000000000000000")
        assertNotNull(parsed)
        assertEquals("Great read https://example.com/article", parsed!!.content)
        assertEquals(1, parsed.media.size)
        assertTrue(parsed.media.single() is PostMedia.Image)
        assertEquals(
            "https://pbs.twimg.com/card_img/123/article.jpg?format=jpg&name=800x419",
            (parsed.media.single() as PostMedia.Image).url,
        )
        assertEquals("Original parent post", parsed.relatedPost?.content)
        assertEquals("@bob", parsed.relatedPost?.authorHandle)
    }
}
