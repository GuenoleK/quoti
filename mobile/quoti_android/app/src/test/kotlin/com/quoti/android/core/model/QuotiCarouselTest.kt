package com.quoti.android.core.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class QuotiCarouselTest {
    @Test
    fun formatRelatedPostContentKeepsMediumQuoteAndCapsEssays() {
        val levelsioQuote =
            "💯\n\nEssentially SaaS worked so well because you didn't wanna hire a developer to make something and repeat the work other people already did\n\nAnd SaaS could use the economies of scale of offering the same software to thousands of people to then offer it for much cheaper than paying a developer to build the same\n\nBut now everyone has their own AI as a super cheap developer so you can pay for a $100/mo Claude/Codex subscription instead of $5,000/mo (so 100x cheaper)\n\nAnd you have the benefit of finally being able to make it completely personalized"
        assertEquals(levelsioQuote, formatRelatedPostContent(levelsioQuote))

        val essay =
            (1..14).joinToString(" ") { index ->
                "Sentence number $index explains an important product insight about building calm editorial tools."
            }
        val capped = formatRelatedPostContent(essay)
        assertTrue(capped.endsWith("…"))
        assertTrue(capped.length <= RelatedPostMaxChars + 5)
    }

    @Test
    fun splitsLongMainPostIntoBalancedCarouselSlidesWithMediaAndQuoteOnFinalSlide() {
        val shortPost =
            QuotiPost(
                id = "short",
                platform = SocialPlatform.X,
                authorName = "Quoti",
                authorHandle = "@quoti",
                content = "Short post.",
                capturedAt = "2026-12-05T00:00:00Z",
            )
        assertFalse(shortPost.isCarouselEligible())
        assertEquals(1, buildPostCarouselSlides(shortPost, enabled = true).size)

        val longContent =
            listOf(
                "First paragraph sets up the entire thesis about why editorial capture tools matter when sharing public conversations online across messaging apps.",
                "Second paragraph dives deeper into the craft: typography, spacing, and visual restraint let the quoted author's voice stay front and center without clutter.",
                "Third paragraph contrasts unreadable tall screenshots with balanced multi-card carousels where every slide carries a natural pause and readable rhythm.",
                "Fourth paragraph wraps up with the practical workflow: users can copy a single slide or export the whole deck in one action whenever a post is long.",
            ).joinToString("\n\n")

        val longPost =
            shortPost.copy(
                id = "long",
                content = longContent,
                media = listOf(PostMedia.Image(url = "https://pbs.twimg.com/media/pic.jpg")),
                relatedPost = RelatedPost(authorName = "Quoted", authorHandle = "@quoted", content = "Context"),
            )

        assertTrue(longPost.isCarouselEligible())
        assertEquals(1, buildPostCarouselSlides(longPost, enabled = false).size)

        val slides = buildPostCarouselSlides(longPost, enabled = true)
        assertTrue(slides.size >= 2)
        assertEquals("1 / ${slides.size}", slides.first().pageLabel)
        assertTrue(slides.first().post.media.isEmpty())
        assertNull(slides.first().post.relatedPost)
        assertTrue(slides.last().post.content.length >= CarouselMinTailChars)
        assertEquals(1, slides.last().post.media.size)
        assertNotNull(slides.last().post.relatedPost)
    }
}
