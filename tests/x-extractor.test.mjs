import assert from "node:assert/strict";
import test from "node:test";
import { loadFunctions } from "./source-functions.mjs";

class MockNode {
  constructor(nodeType, textContent = "") {
    this.nodeType = nodeType;
    this._textContent = textContent;
    this.parentElement = null;
  }

  get textContent() {
    return this._textContent;
  }
}
MockNode.TEXT_NODE = 3;

class MockElement extends MockNode {
  constructor(tagName, attrs = {}, ...children) {
    super(1, "");
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this.id = typeof attrs.id === "string" ? attrs.id : "";
    this.className = typeof attrs.class === "string" ? attrs.class : "";
    const classSet = new Set(this.className.split(/\s+/).filter(Boolean));
    this.classList = {
      contains: (name) => classSet.has(name),
      add: (name) => classSet.add(name),
      remove: (name) => classSet.delete(name)
    };
    this.style = { backgroundImage: "" };
    this.tabIndex = typeof attrs.tabIndex === "number" ? attrs.tabIndex : -1;
    this.childNodes = [];
    children.forEach((child) => {
      if (typeof child === "string") {
        const textNode = new MockNode(3, child);
        textNode.parentElement = this;
        this.childNodes.push(textNode);
      } else if (child) {
        child.parentElement = this;
        this.childNodes.push(child);
      }
    });
  }

  get textContent() {
    return this.childNodes.map((child) => child.textContent).join("");
  }

  get children() {
    return this.childNodes.filter((child) => child instanceof MockElement);
  }

  getAttribute(name) {
    return name in this.attrs ? this.attrs[name] : null;
  }

  getBoundingClientRect() {
    return this.attrs._rect ?? { top: 0, left: 0, right: 400, bottom: 300, width: 400, height: 300 };
  }

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  matches(selectorList) {
    return selectorList.split(",").some((sel) => matchesSingleSelector(this, sel.trim()));
  }

  closest(selectorList) {
    let cur = this;
    while (cur) {
      if (cur instanceof MockElement && cur.matches(selectorList)) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selectorList) {
    const out = [];
    const visit = (node) => {
      for (const child of node.childNodes) {
        if (child instanceof MockElement) {
          if (child.matches(selectorList)) {
            out.push(child);
          }
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }

  querySelector(selectorList) {
    return this.querySelectorAll(selectorList)[0] ?? null;
  }
}

function matchesSingleSelector(el, selector) {
  if (!selector) return false;
  if (selector === "*") return true;

  if (selector.includes(" ")) {
    const parts = selector.split(/\s+/);
    const tail = parts.pop();
    if (!matchesSingleSelector(el, tail)) return false;
    let cur = el.parentElement;
    const ancestorSel = parts.join(" ");
    while (cur) {
      if (cur instanceof MockElement && matchesSingleSelector(cur, ancestorSel)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  const tagMatch = /^([a-zA-Z0-9_-]+)/.exec(selector);
  if (tagMatch && el.tagName !== tagMatch[1].toUpperCase()) {
    return false;
  }

  const classPattern = /\.([a-zA-Z0-9_-]+)/g;
  let classMatch;
  while ((classMatch = classPattern.exec(selector))) {
    if (!el.classList?.contains(classMatch[1])) return false;
  }

  const attrPattern = /\[([a-zA-Z0-9_-]+)(?:([*^$]?=)"([^"]*)")?\]/g;
  let match;
  while ((match = attrPattern.exec(selector))) {
    const [, attrName, op, expected] = match;
    const actual = el.getAttribute(attrName);
    if (actual === null || actual === undefined) return false;
    if (!op) continue;
    if (op === "=" && actual !== expected) return false;
    if (op === "*=" && !actual.includes(expected)) return false;
    if (op === "^=" && !actual.startsWith(expected)) return false;
    if (op === "$=" && !actual.endsWith(expected)) return false;
  }

  return true;
}

class MockImage extends MockElement {
  constructor(attrs = {}) {
    super("IMG", attrs);
    this.src = attrs.src ?? "";
    this.currentSrc = attrs.currentSrc ?? this.src;
    this.srcset = attrs.srcset ?? "";
    this.alt = attrs.alt ?? "";
  }
}

class MockVideo extends MockElement {
  constructor(attrs = {}, ...children) {
    super("VIDEO", attrs, ...children);
    this.src = attrs.src ?? "";
    this.currentSrc = attrs.currentSrc ?? this.src;
    this.poster = attrs.poster ?? "";
    this.duration = attrs.duration ?? 0;
  }
}

class MockTime extends MockElement {
  constructor(attrs = {}, ...children) {
    super("TIME", attrs, ...children);
    this.dateTime = attrs.dateTime ?? "";
  }
}

const el = (tag, attrs = {}, ...children) => new MockElement(tag, attrs, ...children);
const span = (text) => new MockElement("SPAN", {}, text);

const extractor = loadFunctions(
  "src/extension/content/x-post-extractor.ts",
  [
    "isOlderSnowflakeId",
    "extractStatusIdFromUrl",
    "normalizeTwitterImageUrl",
    "normalizeImageUrl",
    "normalizePostImageUrl",
    "normalizeAuthorAvatarUrl",
    "normalizeVideoUrl",
    "isVideoSegmentUrl",
    "scoreVideoUrl",
    "isLikelyAudioOnlySourceUrl",
    "isTwitterDashInitUrl",
    "isTwitterHlsInitUrl",
    "isHlsMasterPlaylistPath",
    "isLikelyPlayableMp4",
    "extractTwitterVideoMediaId",
    "extractTwitterVideoSourceId",
    "isMatchingTwitterVideoSourceId",
    "filterVideoUrlsForPoster",
    "resolveScopedVideoUrls",
    "getScopedVideoUrlsForMedia",
    "rememberLocalObservedVideoUrls",
    "readLocalObservedVideoUrls",
    "collectTwitterPostImageUrls",
    "extractTwitterPostImageUrls",
    "extractXPostFromArticle",
    "findPrimaryAuthorBlock",
    "findAuthorBlockInRoot",
    "findAriaLabelledBySlotId",
    "getArticleSlotElement",
    "findPrimaryTimeElement",
    "findPrimaryTimeLink",
    "readPrimarySourceUrl",
    "readPublishedAt",
    "decodeSnowflakeIsoDate",
    "isCanonicalStatusHref",
    "isInsideReplyComposer",
    "isInsideEmbeddedQuote",
    "isClosestWithinRoot",
    "isWithinArticleRoot",
    "normalizeXPostElement",
    "shouldInjectInlineButton",
    "getInlineButtonPlacement",
    "findViewsElement",
    "isViewsText",
    "getCurrentPlatform",
    "findQuoteContainer",
    "hasQuoteContentSignal",
    "validateQuoteContainer",
    "collectContainerStatusIds",
    "readPostContent",
    "findPrimaryTextBlock",
    "findQuotedTextBlock",
    "findStructuralXTextBlock",
    "readRelatedPost",
    "readBestRelatedPostContent",
    "readReactTextCandidates",
    "readReactRenderedText",
    "readReactProps",
    "collectReactTextCandidates",
    "collectKnownTweetTextCandidates",
    "scoreReactTextCandidateKey",
    "buildRelatedPostContentCandidate",
    "getLastVisibleParagraph",
    "sliceCandidateFromVisibleContent",
    "scoreRelatedPostContentCandidate",
    "readRelatedPostSourceUrl",
    "readReactStatusUrl",
    "collectReactStatusUrls",
    "normalizeStatusUrl",
    "readSourceUrl",
    "readAuthorName",
    "readAuthorHandle",
    "readAuthorAvatarUrl",
    "readAuthorAvatarCandidates",
    "scoreAuthorAvatarCandidate",
    "readAvatarLinkHandle",
    "normalizeHandle",
    "isAuthorSeparator",
    "readTweetTextBlockContent",
    "readPostMedia",
    "getTwitterImageIdentity",
    "readPostVideos",
    "findVideoPosterUrl",
    "findVideoContainerPosterUrl",
    "readVideoAlt",
    "readVideoUrls",
    "readArticleAttachedVideoUrls",
    "collectTwitterVideoUrls",
    "extractTwitterVideoUrls",
    "readPostImages",
    "readPostImageCandidates",
    "readPostDomImageCandidates",
    "readPostBackgroundImageCandidates",
    "readPostReactImageCandidates",
    "isExcludedElement",
    "isInsideExcludedContainer",
    "isLikelyPostImage",
    "isLikelyPostImageElement",
    "readElementBackgroundImageValue",
    "readImageSourceUrl",
    "readBestSrcsetCandidate",
    "normalizeText",
    "compactText",
    "normalizePostContent"
  ],
  {
    Node: MockNode,
    HTMLElement: MockElement,
    HTMLImageElement: MockImage,
    HTMLVideoElement: MockVideo,
    HTMLTimeElement: MockTime,
    Window: class {},
    URL,
    window: {
      location: { origin: "https://x.com", hostname: "x.com", pathname: "/" },
      getComputedStyle: () => ({ backgroundImage: "" })
    },
    document: { body: new MockElement("BODY") },
    performance: { getEntriesByType: () => [] },
    blockedReactTraversalKeys: new Set([
      "return",
      "sibling",
      "child",
      "alternate",
      "stateNode",
      "_owner",
      "_store",
      "dependencies",
      "memoizedState",
      "updateQueue",
      "quoted_status_result",
      "quoted_tweet_results",
      "quoted_status",
      "parent",
      "replies",
      "timeline",
      "conversation"
    ]),
    avatarImageSelector:
      '[data-testid="Tweet-User-Avatar"] img, [data-testid^="UserAvatar-Container"] img, [data-testid="UserAvatar-Container-unknown"] img, .x-avatar img, img[src*="/profile_images/"], img[srcset*="/profile_images/"]',
    avatarContainerSelector:
      '[data-testid="Tweet-User-Avatar"], [data-testid^="UserAvatar-Container"], [data-testid="UserAvatar-Container-unknown"], .x-avatar',
    embeddedQuoteSelector: '[data-slot="embedded-tweet-frame"]',
    inlineButtonClassName: "quoti-inline-button",
    twitterSnowflakeEpochMs: 1288834974657n,
    maxLocalObservedVideoUrls: 120,
    localObservedVideoUrls: [],
    findGenericSourceLink: () => null,
    readGenericPostContent: () => "",
    readGenericPostMedia: () => []
  }
);

test("isOlderSnowflakeId rejects higher/equal IDs (comments) and accepts older IDs (quotes)", () => {
  assert.equal(extractor.isOlderSnowflakeId("2067874979631317467", "2067889372402205117"), true);
  assert.equal(extractor.isOlderSnowflakeId("2067889372402205117", "2067889372402205117"), false);
  assert.equal(extractor.isOlderSnowflakeId("2067999999999999999", "2067889372402205117"), false);
});

test("normalizeTwitterImageUrl upgrades /media/ to large but preserves /card_img/ query params", () => {
  assert.equal(
    extractor.normalizePostImageUrl("https://pbs.twimg.com/media/Abc123?format=jpg&name=small"),
    "https://pbs.twimg.com/media/Abc123?format=jpg&name=large"
  );
  assert.equal(
    extractor.normalizePostImageUrl("https://pbs.twimg.com/card_img/2069662/preview.jpg?format=jpg&name=800x419"),
    "https://pbs.twimg.com/card_img/2069662/preview.jpg?format=jpg&name=800x419"
  );
});

test("resolveScopedVideoUrls never leaks tab-wide observedVideoUrls when poster mediaId is absent", () => {
  const foreignObserved = ["https://video.twimg.com/amplify_video/999999/vid/avc1/720x720/other.mp4"];
  const result = extractor.resolveScopedVideoUrls([], "https://pbs.twimg.com/media/generic-poster.jpg", [], foreignObserved);
  assert.equal(result.length, 0);

  const matched = extractor.resolveScopedVideoUrls(
    [],
    "https://pbs.twimg.com/amplify_video_thumb/999999/img/thumb.jpg",
    [],
    foreignObserved
  );
  assert.deepEqual([...matched], foreignObserved);
});

test("collectTwitterPostImageUrls ignores blocked React Fiber and quoted_status keys", () => {
  const urls = new Set();
  const seen = new WeakSet();
  const props = {
    cardUrl: "https://pbs.twimg.com/card_img/111/own.jpg?format=jpg&name=small",
    return: { memoizedProps: { url: "https://pbs.twimg.com/media/foreign-parent.jpg" } },
    sibling: { memoizedProps: { url: "https://pbs.twimg.com/media/foreign-sibling.jpg" } },
    quoted_status_result: { url: "https://pbs.twimg.com/media/foreign-quote.jpg" }
  };

  extractor.collectTwitterPostImageUrls(props, urls, seen, 0);
  assert.deepEqual([...urls], ["https://pbs.twimg.com/card_img/111/own.jpg?format=jpg&name=small"]);
});

test("extractXPostFromArticle isolates media-only quoted tweet and does not leak into main post media", () => {
  const quoteImage = new MockImage({ src: "https://pbs.twimg.com/media/quote-only.jpg?format=jpg&name=small" });
  const quoteContainer = el(
    "DIV",
    { role: "link", tabIndex: 0 },
    el("DIV", { "data-testid": "User-Name" }, span("Quoted Author"), span("@quoted")),
    el("A", { href: "/quoted/status/100" }, new MockTime({ dateTime: "2026-01-01T00:00:00Z" })),
    el("DIV", { "data-testid": "tweetPhoto" }, quoteImage)
  );
  const article = el(
    "ARTICLE",
    {},
    el("DIV", { "data-testid": "User-Name" }, span("Main Author"), span("@main")),
    el("A", { href: "/main/status/200" }, new MockTime({ dateTime: "2026-01-02T00:00:00Z" })),
    el("DIV", { "data-testid": "tweetText" }, "Commenting on this photo"),
    quoteContainer
  );

  const post = extractor.extractXPostFromArticle(article, []);
  assert.equal(post.content, "Commenting on this photo");
  assert.equal(post.media.length, 0);
  assert.ok(post.relatedPost);
  assert.equal(post.relatedPost.content, "");
  assert.equal(post.relatedPost.media.length, 1);
  assert.equal(post.relatedPost.media[0].url, "https://pbs.twimg.com/media/quote-only.jpg?format=jpg&name=large");
});

test("extractXPostFromArticle handles text-less main tweet quoting another tweet", () => {
  const quoteContainer = el(
    "DIV",
    { role: "link", tabIndex: 0 },
    el("DIV", { "data-testid": "User-Name" }, span("Quoted Author"), span("@quoted")),
    el("A", { href: "/quoted/status/100" }, new MockTime({ dateTime: "2026-01-01T00:00:00Z" })),
    el("DIV", { "data-testid": "tweetText" }, "Original quoted words")
  );
  const article = el(
    "ARTICLE",
    {},
    el("DIV", { "data-testid": "User-Name" }, span("Main Author"), span("@main")),
    el("A", { href: "/main/status/200" }, new MockTime({ dateTime: "2026-01-02T00:00:00Z" })),
    el("DIV", { "data-testid": "tweetPhoto" }, new MockImage({ src: "https://pbs.twimg.com/media/main-pic.jpg" })),
    quoteContainer
  );

  const post = extractor.extractXPostFromArticle(article, []);
  assert.equal(post.content, "");
  assert.equal(post.media.length, 1);
  assert.ok(post.relatedPost);
  assert.equal(post.relatedPost.content, "Original quoted words");
});

test("extractXPostFromArticle captures unmounted video container via poster + observed video URL", () => {
  const poster = new MockImage({ src: "https://pbs.twimg.com/ext_tw_video_thumb/777888/pu/img/frame.jpg" });
  const videoContainer = el("DIV", { "data-testid": "videoComponent" }, poster);
  const article = el(
    "ARTICLE",
    {},
    el("DIV", { "data-testid": "User-Name" }, span("Video Author"), span("@vauthor")),
    el("A", { href: "/vauthor/status/500" }, new MockTime({ dateTime: "2026-01-02T00:00:00Z" })),
    el("DIV", { "data-testid": "tweetText" }, "Watch this"),
    videoContainer
  );

  const post = extractor.extractXPostFromArticle(article, [
    "https://video.twimg.com/ext_tw_video/777888/pu/vid/avc1/1280x720/clip.mp4?tag=12",
    "https://video.twimg.com/ext_tw_video/999999/pu/vid/avc1/1280x720/unrelated.mp4?tag=12"
  ]);
  assert.equal(post.media.length, 1);
  assert.equal(post.media[0].type, "video");
  assert.equal(post.media[0].url, "https://video.twimg.com/ext_tw_video/777888/pu/vid/avc1/1280x720/clip.mp4?tag=12");
});

test("extractXPostFromArticle rejects embedded comment with higher Snowflake ID as relatedPost", () => {
  const commentContainer = el(
    "DIV",
    { role: "link", tabIndex: 0 },
    el("DIV", { "data-testid": "User-Name" }, span("Commenter"), span("@commenter")),
    el("A", { href: "/commenter/status/2067999999999999999" }, new MockTime({ dateTime: "2026-01-03T00:00:00Z" })),
    el("DIV", { "data-testid": "tweetText" }, "Reply comment text"),
    el("DIV", { "data-testid": "tweetPhoto" }, new MockImage({ src: "https://pbs.twimg.com/media/comment-meme.jpg" }))
  );
  const article = el(
    "ARTICLE",
    {},
    el("DIV", { "data-testid": "User-Name" }, span("Main Author"), span("@main")),
    el("A", { href: "/main/status/2067889372402205117" }, new MockTime({ dateTime: "2026-01-02T00:00:00Z" })),
    el("DIV", { "data-testid": "tweetText" }, "Main tweet text"),
    commentContainer
  );

  const post = extractor.extractXPostFromArticle(article, []);
  assert.equal(post.content, "Main tweet text");
  assert.equal(post.relatedPost, undefined);
});

test("disposeXPostExtractor and readContentScriptSettings do not throw when chrome.storage is undefined", async () => {
  const lifecycle = loadFunctions(
    "src/extension/content/x-post-extractor.ts",
    ["disposeXPostExtractor", "readContentScriptSettings", "normalizeContentScriptSettings"],
    {
      exports: {},
      chrome: {},
      initialized: true,
      hoveredArticle: null,
      contextArticle: null,
      pendingInlineInjection: false,
      observer: null,
      settingsStorageKey: "quoti-settings",
      inlineButtonPreferenceVersion: 1,
      defaultContentScriptSettings: { hoverCaptureEnabled: true, inlineButtonEnabled: true },
      document: {
        removeEventListener() {}
      },
      handleMouseOver() {},
      handleContextMenu() {},
      handleDocumentPointerDown() {},
      handleDocumentClick() {},
      handleStorageChanged() {},
      removeInlineButtons() {}
    }
  );

  assert.doesNotThrow(() => lifecycle.disposeXPostExtractor());
  const settings = await lifecycle.readContentScriptSettings();
  assert.equal(settings.hoverCaptureEnabled, true);
  assert.equal(settings.inlineButtonEnabled, true);
});

test("extractXPostFromArticle resolves custom /media/ video poster via scopedVideoUrls without leaking tab-wide observedVideoUrls", () => {
  const poster = new MockImage({ src: "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg?format=jpg&name=small" });
  const videoContainer = el("DIV", { "data-testid": "videoComponent" }, poster);
  const article = el(
    "ARTICLE",
    {},
    el("DIV", { "data-testid": "User-Name" }, span("Arsenal"), span("@Arsenal")),
    el("A", { href: "/Arsenal/status/2130241083040747603" }, new MockTime({ dateTime: "2026-12-08T10:00:26Z" })),
    el("DIV", { "data-testid": "tweetText" }, "Ready to leave a legacy."),
    videoContainer
  );

  const foreignObserved = ["https://video.twimg.com/amplify_video/999999/vid/avc1/720x720/foreign.mp4"];
  const unattributed = extractor.extractXPostFromArticle(article, foreignObserved);
  assert.equal(unattributed.media.length, 1);
  assert.equal(unattributed.media[0].type, "video");
  assert.equal(unattributed.media[0].url, undefined);

  const scoped = extractor.extractXPostFromArticle(article, foreignObserved, {
    byPosterIdentity: {
      HZAh0mLW4AAoS8L: [
        "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29",
        "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/XTc_icj41rklLjQ1.mp4?tag=29"
      ]
    },
    byStatusId: {}
  });
  assert.equal(scoped.media.length, 1);
  assert.equal(
    scoped.media[0].url,
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29"
  );
  assert.equal(scoped.media[0].variants.length, 2);
});

test("rememberLocalObservedVideoUrls filters out non-video URLs and segment files", () => {
  extractor.localObservedVideoUrls.length = 0;
  extractor.rememberLocalObservedVideoUrls([
    "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg",
    "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/seg/0.m4s",
    "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/0/0/1080x1080/init.mp4",
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29"
  ]);

  assert.deepEqual([...extractor.localObservedVideoUrls], [
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29"
  ]);
});

test("scoreVideoUrl ranks master HLS playlist above video-only variant HLS playlist", () => {
  const master = extractor.scoreVideoUrl(
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29"
  );
  const mp4 = extractor.scoreVideoUrl(
    "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/XTc_icj41rklLjQ1.mp4?tag=29"
  );
  const variant = extractor.scoreVideoUrl(
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/avc1/1080x1080/hSwdafLJ_ZWeRPHI.m3u8"
  );

  assert.ok(master > mp4);
  assert.ok(mp4 > variant);
});

test("extractXPostFromArticle extracts new X timeline DOM with embedded quote tweet and Snowflake timestamp", () => {
  const mainAvatar = new MockImage({
    alt: "@bastiengares",
    src: "https://pbs.twimg.com/profile_images/1991550537712480256/k5JASM2a_normal.jpg"
  });
  const quoteAvatar = new MockImage({
    alt: "@GPTabby",
    src: "https://pbs.twimg.com/profile_images/2125164013801578496/XYCTJNQa_normal.jpg"
  });
  const quoteImage = new MockImage({
    alt: "Image",
    src: "https://pbs.twimg.com/media/HZwZRBDXEAE7FyI?format=jpg&name=small"
  });

  const quoteFrame = el(
    "DIV",
    {
      role: "link",
      tabIndex: 0,
      "data-slot": "embedded-tweet-frame",
      "data-href": "/GPTabby/status/2133608108073357547"
    },
    el("A", { href: "/GPTabby/status/2133608108073357547", tabindex: "-1" }),
    el(
      "ARTICLE",
      {},
      el(
        "DIV",
        { class: "x-middot-group" },
        el(
          "DIV",
          {},
          el("DIV", { class: "x-avatar" }, quoteAvatar),
          el(
            "DIV",
            {},
            el("SPAN", {}, el("DIV", { dir: "auto" }, "GPTabby")),
            el("SPAN", {}, el("SPAN", { dir: "ltr" }, "@GPTabby"))
          )
        ),
        el("SPAN", {}, el("SPAN", {}, "1h"))
      ),
      el(
        "DIV",
        {},
        el("SPAN", {}, "À l'origine en anglais et traduit"),
        el("BUTTON", {}, el("SPAN", {}, "Afficher l'original"))
      ),
      el("DIV", { dir: "auto", lang: "en" }, el("SPAN", {}, "MISTRAL IS BACK")),
      el("A", { "data-engagement-action": "media", href: "/GPTabby/status/2133608108073357547/photo/1" }, quoteImage)
    )
  );

  const timeLink = el("A", { id: "_r_dh_-time", href: "/bastiengares/status/2133614263050621083" }, "51 min");
  const timeWrapper = el("SPAN", {}, timeLink);

  const outerArticle = el(
    "DIV",
    {
      role: "article",
      "data-href": "/bastiengares/status/2133614263050621083",
      "aria-labelledby": "_r_dh_-promoted _r_dh_-author _r_dh_-time _r_dh_-text _r_dh_-attachments _r_dh_-counts"
    },
    el("A", { "aria-hidden": "true", href: "/bastiengares/status/2133614263050621083", tabindex: "-1" }),
    el(
      "ARTICLE",
      { role: "none" },
      el(
        "DIV",
        { class: "x-middot-group" },
        el(
          "DIV",
          {},
          el("A", { href: "/bastiengares" }, el("DIV", { class: "x-avatar" }, mainAvatar)),
          el(
            "DIV",
            { id: "_r_dh_-author" },
            el("SPAN", {}, el("A", { href: "/bastiengares" }, el("DIV", { dir: "auto" }, "Bastien Gares"))),
            el("SPAN", {}, el("A", { href: "/bastiengares" }, el("SPAN", { dir: "ltr" }, "@bastiengares")))
          )
        ),
        timeWrapper
      ),
      el("DIV", { dir: "auto", lang: "fr" }, el("SPAN", { id: "_r_dh_-text" }, el("SPAN", {}, "En résumé… ils sont forts chez Mistral🚀"))),
      el("DIV", { id: "_r_dh_-attachments" }, quoteFrame)
    )
  );

  const post = extractor.extractXPostFromArticle(outerArticle, []);
  assert.equal(post.authorName, "Bastien Gares");
  assert.equal(post.authorHandle, "@bastiengares");
  assert.equal(post.authorAvatarUrl, "https://pbs.twimg.com/profile_images/1991550537712480256/k5JASM2a_normal.jpg");
  assert.equal(post.content, "En résumé… ils sont forts chez Mistral🚀");
  assert.equal(post.sourceUrl, "https://x.com/bastiengares/status/2133614263050621083");
  assert.equal(post.publishedAt, extractor.decodeSnowflakeIsoDate("2133614263050621083"));
  assert.equal(post.media.length, 0);

  assert.ok(post.relatedPost);
  assert.equal(post.relatedPost.authorName, "GPTabby");
  assert.equal(post.relatedPost.authorHandle, "@GPTabby");
  assert.equal(post.relatedPost.authorAvatarUrl, "https://pbs.twimg.com/profile_images/2125164013801578496/XYCTJNQa_normal.jpg");
  assert.equal(post.relatedPost.content, "MISTRAL IS BACK");
  assert.equal(post.relatedPost.sourceUrl, "https://x.com/GPTabby/status/2133608108073357547");
  assert.equal(post.relatedPost.media.length, 1);
  assert.equal(post.relatedPost.media[0].url, "https://pbs.twimg.com/media/HZwZRBDXEAE7FyI?format=jpg&name=large");

  assert.equal(extractor.shouldInjectInlineButton(outerArticle), true);
  const placement = extractor.getInlineButtonPlacement(outerArticle);
  assert.ok(placement);
  assert.equal(placement.kind, "meta");
  assert.equal(placement.target, timeWrapper);
  assert.equal(placement.after, timeLink);

  // Inner <article role="none"> and nested quote <article> normalize back to outerArticle
  const innerArticle = outerArticle.querySelector('article[role="none"]');
  const quoteInnerArticle = quoteFrame.querySelector("article");
  assert.equal(extractor.normalizeXPostElement(innerArticle), outerArticle);
  assert.equal(extractor.normalizeXPostElement(quoteInnerArticle), outerArticle);
});

test("extractXPostFromArticle extracts new X focal status page and ignores embedded reply composer form", () => {
  const authorAvatar = new MockImage({
    alt: "@addyosmani",
    src: "https://pbs.twimg.com/profile_images/2090232066021769216/IwGLjoSy_normal.jpg"
  });
  const viewerAvatar = new MockImage({
    alt: "@viewer",
    src: "https://pbs.twimg.com/profile_images/999999/viewer_normal.jpg"
  });
  const viewsLink = el("A", { href: "/addyosmani/status/2133626124265816114/analytics" }, "4 110", "Vues");
  const metaRow = el(
    "DIV",
    {},
    el("SPAN", {}, el("A", { href: "/addyosmani/status/2133626124265816114" }, "19:11 · 17 déc. 2026")),
    el("SPAN", {}, "·"),
    viewsLink
  );

  const focalArticle = el(
    "ARTICLE",
    {},
    el(
      "DIV",
      {},
      el("A", { href: "/addyosmani" }, el("DIV", { class: "x-avatar" }, authorAvatar)),
      el(
        "DIV",
        {},
        el("SPAN", {}, el("A", { href: "/addyosmani" }, el("DIV", { dir: "auto" }, "Addy Osmani"))),
        el("SPAN", {}, el("A", { href: "/addyosmani" }, el("SPAN", { dir: "ltr" }, "@addyosmani")))
      )
    ),
    el("DIV", { dir: "auto", lang: "en" }, el("SPAN", {}, "The path to an AI-native SDLC")),
    metaRow,
    el(
      "FORM",
      {},
      el("A", { href: "/viewer" }, el("DIV", { class: "x-avatar" }, viewerAvatar)),
      el("DIV", {}, "Répondre à ", el("SPAN", { dir: "ltr" }, "@addyosmani")),
      el("DIV", { dir: "auto" }, "Draft reply text that must not leak")
    )
  );

  const post = extractor.extractXPostFromArticle(focalArticle, []);
  assert.equal(post.authorName, "Addy Osmani");
  assert.equal(post.authorHandle, "@addyosmani");
  assert.equal(post.authorAvatarUrl, "https://pbs.twimg.com/profile_images/2090232066021769216/IwGLjoSy_normal.jpg");
  assert.equal(post.content, "The path to an AI-native SDLC");
  assert.equal(post.sourceUrl, "https://x.com/addyosmani/status/2133626124265816114");
  assert.equal(post.publishedAt, "2026-12-17T18:11:23.538Z");

  const placement = extractor.getInlineButtonPlacement(focalArticle);
  assert.ok(placement);
  assert.equal(placement.kind, "views");
  assert.equal(placement.after, viewsLink);
});

test("extractXPostFromArticle handles textless new X timeline post and unmounted video thumbnail without data-testid", () => {
  const thumb = new MockImage({
    alt: "Miniature de la vidéo",
    src: "https://pbs.twimg.com/ext_tw_video_thumb/2130593879455862786/pu/img/f11hh1HT3xDEN8s0?format=jpg&name=medium"
  });
  const outerArticle = el(
    "DIV",
    {
      role: "article",
      "data-href": "/demo/status/2133178131863445583",
      "aria-labelledby": "_r_c9_-author _r_c9_-time _r_c9_-text _r_c9_-attachments"
    },
    el(
      "ARTICLE",
      { role: "none" },
      el(
        "DIV",
        { id: "_r_c9_-author" },
        el("DIV", { dir: "auto" }, "Demo Account"),
        el("SPAN", { dir: "ltr" }, "@demo")
      ),
      el("DIV", { id: "_r_c9_-attachments" }, el("DIV", {}, thumb), el("A", { href: "/other/status/100" }, el("DIV", { dir: "auto" }, "Attribution")))
    )
  );

  const post = extractor.extractXPostFromArticle(outerArticle, [
    "https://video.twimg.com/ext_tw_video/2130593879455862786/pu/pl/yPNRiPYb1QVq7OBY.m3u8?tag=12"
  ]);
  assert.equal(post.content, "");
  assert.equal(post.media.length, 1);
  assert.equal(post.media[0].type, "video");
  assert.equal(post.media[0].url, "https://video.twimg.com/ext_tw_video/2130593879455862786/pu/pl/yPNRiPYb1QVq7OBY.m3u8?tag=12");
});
