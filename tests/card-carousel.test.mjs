import assert from "node:assert/strict";
import test from "node:test";
import { loadFunctions } from "./source-functions.mjs";

const carousel = loadFunctions(
  "src/shared/utils/card-carousel.util.ts",
  [
    "formatRelatedPostContent",
    "splitTextIntoCarouselChunks",
    "buildPostCarouselSlides",
    "isPostCarouselEligible",
    "deduplicateAuthorIdentity",
    "normalizeMultilineText",
    "splitBalanced",
    "findBestBreakPoint",
    "findClosestMatch",
    "findClosestSentenceBreak",
    "truncateAtNaturalBoundary",
    "findLastSentenceEnd",
    "trimTrailingJoiners",
    "skipLeadingWhitespace"
  ],
  {
    exports: {},
    RELATED_POST_MAX_CHARS: 680,
    RELATED_POST_MAX_LINES: 12,
    CAROUSEL_TRIGGER_MIN_CHARS: 560,
    CAROUSEL_TRIGGER_MULTILINE_CHARS: 420,
    CAROUSEL_TRIGGER_MULTILINE_LINES: 9,
    CAROUSEL_TARGET_CHARS: 440,
    CAROUSEL_MIN_TAIL_CHARS: 180,
    CAROUSEL_MAX_SLIDES: 6
  }
);

test("formatRelatedPostContent preserves 552-char quoted note tweet and caps very long quotes cleanly", () => {
  const levelsioQuote =
    "💯\n\nEssentially SaaS worked so well because you didn't wanna hire a developer to make something and repeat the work other people already did\n\nAnd SaaS could use the economies of scale of offering the same software to thousands of people to then offer it for much cheaper than paying a developer to build the same\n\nBut now everyone has their own AI as a super cheap developer so you can pay for a $100/mo Claude/Codex subscription instead of $5,000/mo (so 100x cheaper)\n\nAnd you have the benefit of finally being able to make it completely personalized";
  assert.equal(carousel.formatRelatedPostContent(levelsioQuote), levelsioQuote);

  const longEssay = Array.from(
    { length: 14 },
    (_, i) => `Sentence number ${i + 1} explains an important product insight about building calm editorial tools.`
  ).join(" ");
  const capped = carousel.formatRelatedPostContent(longEssay);
  assert.ok(capped.endsWith("…"));
  assert.ok(capped.length <= 685);
});

test("splitTextIntoCarouselChunks avoids orphan slides and splits long posts on natural boundaries", () => {
  const shortPost = "A concise tweet that fits comfortably on a single Quoti card.";
  assert.deepEqual([...carousel.splitTextIntoCarouselChunks(shortPost)], [shortPost]);

  const barelyOver = `${"A".repeat(480)} ${"B".repeat(120)}`;
  assert.equal(carousel.splitTextIntoCarouselChunks(barelyOver).length, 1);

  const longParagraphPost = [
    "First paragraph sets up the entire thesis about why editorial capture tools matter when sharing public conversations online across messaging apps.",
    "Second paragraph dives deeper into the craft: typography, spacing, and visual restraint let the quoted author's voice stay front and center without clutter.",
    "Third paragraph contrasts unreadable tall screenshots with balanced multi-card carousels where every slide carries a natural pause and readable rhythm.",
    "Fourth paragraph wraps up with the practical workflow: users can copy a single slide or export the whole deck in one action whenever a post is long."
  ].join("\n\n");

  const chunks = carousel.splitTextIntoCarouselChunks(longParagraphPost);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks[chunks.length - 1].length >= 180);

  const slides = carousel.buildPostCarouselSlides(
    {
      id: "long-1",
      platform: "x",
      authorName: "Author",
      authorHandle: "@author",
      content: longParagraphPost,
      media: [{ type: "image", url: "https://pbs.twimg.com/media/pic.jpg" }],
      relatedPost: { authorName: "Quoted", authorHandle: "@quoted", content: "Context" },
      capturedAt: "2026-12-05T00:00:00Z"
    },
    true
  );

  assert.equal(slides.length, chunks.length);
  assert.equal(slides[0].pageLabel, `1 / ${chunks.length}`);
  assert.equal(slides[0].post.media.length, 0);
  assert.equal(slides[0].post.relatedPost, undefined);
  assert.equal(slides[slides.length - 1].post.media.length, 1);
  assert.ok(slides[slides.length - 1].post.relatedPost);
});

test("deduplicateAuthorIdentity collapses identical @handle display names", () => {
  assert.deepEqual({ ...carousel.deduplicateAuthorIdentity("@levelsio", "@levelsio") }, {
    name: undefined,
    handle: "@levelsio"
  });
  assert.deepEqual({ ...carousel.deduplicateAuthorIdentity("Sixrings", "@sixringsbuild") }, {
    name: "Sixrings",
    handle: "@sixringsbuild"
  });
});
