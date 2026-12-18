import type { QuotiMessageResponse, ScopedVideoUrls } from "../../shared/types/extension-message.types";
import type { ExtractedPost, PostMedia, VideoPostMedia } from "../../shared/types/post.types";
import { latestPostStorageKey, readQuotiSettings } from "../../shared/settings/quoti-settings";
import {
  extractTwitterVideoMediaId,
  extractTwitterVideoSourceId,
  fetchXStatusVideoMedia,
  hydratePostMissingXVideoMedia,
  isLikelyAudioOnlySourceUrl,
  isVideoSegmentUrl,
  scoreVideoSourceUrl,
  type ResolvedXVideoMedia
} from "./x-video-resolver";

const contextMenuId = "quoti-create-card";
const supportedDocumentUrlPatterns = [
  "https://x.com/*",
  "https://twitter.com/*",
  "https://threads.com/*",
  "https://www.threads.com/*",
  "https://threads.net/*",
  "https://www.threads.net/*",
  "https://linkedin.com/*",
  "https://www.linkedin.com/*",
  "https://facebook.com/*",
  "https://www.facebook.com/*",
  "https://web.facebook.com/*",
  "https://m.facebook.com/*",
  "https://fb.watch/*"
];
const observedVideoUrlsStorageKey = "quoti-observed-video-urls";
const hydratedRelatedPostsStorageKey = "quoti-hydrated-related-posts";
const maxCachedVideoUrlsPerTab = 80;
const maxHydratedRelatedPosts = 40;
const maxResolvedStatusVideosCache = 60;
const hydratedRelatedPostsByUrl = new Map<string, ExtractedPost>();
const observedVideoUrlsByTabId = new Map<number, string[]>();
const resolvedStatusVideosCache = new Map<string, ResolvedXVideoMedia[]>();

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0 || !isTwitterVideoUrl(details.url) || isVideoSegmentUrl(details.url)) {
      return undefined;
    }

    void rememberObservedVideoUrl(details.tabId, details.url);
    return undefined;
  },
  {
    urls: ["https://video.twimg.com/*"],
    types: ["media", "xmlhttprequest", "other"]
  }
);

chrome.tabs.onRemoved.addListener((tabId) => {
  observedVideoUrlsByTabId.delete(tabId);
  void removeStoredObservedVideoUrls(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    observedVideoUrlsByTabId.delete(tabId);
    void removeStoredObservedVideoUrls(tabId);
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  chrome.action.setBadgeText({ text: "" });
  void syncContextMenu();

  if (details.reason === "install") {
    void chrome.runtime.openOptionsPage();
  }
});

chrome.runtime.onStartup.addListener(() => {
  void syncContextMenu();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "QUOTI_SETTINGS_UPDATED") {
    void syncContextMenu();
  }

  if (message.type === "QUOTI_OPEN_POPUP") {
    void openQuotiSurface().finally(() => sendResponse({ status: "ready" }));
    return true;
  }

  if (message.type === "QUOTI_READ_OBSERVED_VIDEO_URLS") {
    void readObservedVideoSnapshotFromSender(message.tabId ?? _sender.tab?.id).then((snapshot) =>
      sendResponse({
        status: "video-urls",
        observedVideoUrls: snapshot.observedVideoUrls,
        scopedVideoUrls: snapshot.scopedVideoUrls
      })
    );
    return true;
  }

  if (message.type === "QUOTI_RESOLVE_POST_VIDEO_MEDIA") {
    void hydrateMissingXVideoMediaWithCache(message.post)
      .then((post) => sendResponse({ status: "success", post }))
      .catch(() => sendResponse({ status: "success", post: message.post }));
    return true;
  }

  if (message.type === "QUOTI_HYDRATE_RELATED_POST") {
    void hydrateRelatedPost(message.post)
      .then((post) => sendResponse({ status: "success", post }))
      .catch(() => sendResponse({ status: "success", post: message.post }));
    return true;
  }

  if (message.type === "QUOTI_FETCH_IMAGE_DATA_URL") {
    void fetchImageAsDataUrl(message.url)
      .then((dataUrl) => sendResponse(dataUrl ? { status: "image-data-url", dataUrl } : { status: "error" }))
      .catch(() => sendResponse({ status: "error" }));
    return true;
  }

  if (message.type === "QUOTI_INLINE_POST_CAPTURED") {
    void handleInlinePostCaptured(message.post).finally(() => sendResponse({ status: "ready" }));
    return true;
  }

  return false;
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== contextMenuId || !tab?.id) {
    return;
  }

  void captureContextPost(tab.id);
});

async function syncContextMenu(): Promise<void> {
  const settings = await readQuotiSettings();

  await chrome.contextMenus.removeAll();

  if (!settings.contextMenuEnabled) {
    return;
  }

  chrome.contextMenus.create({
    id: contextMenuId,
    title: "Create Quoti card",
    contexts: ["page", "selection", "link", "image", "video"],
    documentUrlPatterns: supportedDocumentUrlPatterns
  });
}

async function captureContextPost(tabId: number): Promise<void> {
  try {
    await ensureContentScript(tabId);
    const response = await requestContextPost(tabId);

    if (response.status === "success") {
      await chrome.storage.session.set({
        [latestPostStorageKey]: response.post
      });
      await openQuotiSurface();
    }
  } catch {
    await openQuotiSurface();
  }
}

async function requestContextPost(tabId: number): Promise<QuotiMessageResponse> {
  let latestResponse: QuotiMessageResponse | null = null;

  for (const delay of [0, 650, 1250]) {
    if (delay > 0) {
      await wait(delay);
    }

    const snapshot = await readObservedVideoSnapshot(tabId);
    const response = (await chrome.tabs.sendMessage(tabId, {
      type: "QUOTI_GET_CONTEXT_POST",
      observedVideoUrls: snapshot.observedVideoUrls,
      scopedVideoUrls: snapshot.scopedVideoUrls
    })) as QuotiMessageResponse;

    latestResponse = response;

    if (response.status !== "success" || !hasMissingVideoUrl(response.post)) {
      return response;
    }

    if (delay === 0) {
      const hydratedPost = await hydrateMissingXVideoMediaWithCache(response.post);
      latestResponse = { status: "success", post: hydratedPost };

      if (!hasMissingVideoUrl(hydratedPost)) {
        return latestResponse;
      }
    }
  }

  return latestResponse ?? { status: "empty", reason: "Quoti could not read this post." };
}

function hasMissingVideoUrl(post: ExtractedPost): boolean {
  return getAllPostMedia(post).some((media) => media.type === "video" && !hasVideoMediaSource(media));
}

function hasVideoMediaSource(media: VideoPostMedia): boolean {
  return filterVideoSourceUrlsForMedia(media.posterUrl, [media.url, ...(media.variants ?? [])]).some(
    (url) => !isLikelyAudioOnlySourceUrl(url)
  );
}

function getAllPostMedia(post: ExtractedPost): PostMedia[] {
  return [...post.media, ...(post.relatedPost?.media ?? [])];
}

function normalizeVideoSourceUrl(value: string | undefined): string | undefined {
  if (!value || value.startsWith("blob:") || value.startsWith("data:")) {
    return undefined;
  }

  try {
    const url = new URL(value.replace(/\\u0026/g, "&").replace(/&amp;/g, "&"));

    if (!["http:", "https:"].includes(url.protocol) || url.hostname !== "video.twimg.com") {
      return undefined;
    }

    return url.toString();
  } catch {
    return undefined;
  }
}

function filterVideoSourceUrlsForMedia(posterUrl: string | undefined, sourceUrls: Array<string | undefined>): string[] {
  const mediaId = extractTwitterVideoMediaId(posterUrl);
  const urls = sourceUrls
    .map(normalizeVideoSourceUrl)
    .filter((url): url is string => Boolean(url))
    .filter((url) => !isVideoSegmentUrl(url));

  if (!mediaId) {
    return [...new Set(urls)].sort((a, b) => scoreVideoSourceUrl(b) - scoreVideoSourceUrl(a));
  }

  return [...new Set(urls.filter((url) => extractTwitterVideoSourceId(url) === mediaId))].sort(
    (a, b) => scoreVideoSourceUrl(b) - scoreVideoSourceUrl(a)
  );
}

async function handleInlinePostCaptured(post: unknown): Promise<void> {
  if (isExtractedPost(post)) {
    const hydratedPost = hasMissingVideoUrl(post) ? await hydrateMissingXVideoMediaWithCache(post) : post;

    await chrome.storage.session.set({
      [latestPostStorageKey]: hydratedPost
    });
  }

  await openQuotiSurface();
}

async function hydrateRelatedPost(post: ExtractedPost): Promise<ExtractedPost> {
  const relatedPost = post.relatedPost;
  const relatedSourceUrl = relatedPost?.sourceUrl;

  if (!relatedSourceUrl || !isSupportedXUrl(relatedSourceUrl) || !shouldHydrateRelatedPost(relatedPost.content)) {
    return post;
  }

  const cachedPost = await readHydratedRelatedPost(relatedSourceUrl);

  if (cachedPost) {
    return mergeHydratedRelatedPost(post, relatedPost, relatedSourceUrl, cachedPost);
  }

  const tab = await chrome.tabs.create({
    active: false,
    url: relatedSourceUrl
  });

  if (!tab.id) {
    return post;
  }

  try {
    await waitForTabReady(tab.id);
    await ensureContentScript(tab.id);

    const extractedPost = await extractPostFromHydrationTab(tab.id, relatedSourceUrl);

    if (!extractedPost) {
      return post;
    }

    await writeHydratedRelatedPost(relatedSourceUrl, extractedPost);

    return mergeHydratedRelatedPost(post, relatedPost, relatedSourceUrl, extractedPost);
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => undefined);
  }
}

function mergeHydratedRelatedPost(
  post: ExtractedPost,
  relatedPost: NonNullable<ExtractedPost["relatedPost"]>,
  relatedSourceUrl: string,
  extractedPost: ExtractedPost
): ExtractedPost {
  return {
    ...post,
    relatedPost: {
      ...relatedPost,
      authorHandle: extractedPost.authorHandle || relatedPost.authorHandle,
      authorName: extractedPost.authorName || relatedPost.authorName,
      authorAvatarUrl: extractedPost.authorAvatarUrl || relatedPost.authorAvatarUrl,
      content: extractedPost.content || relatedPost.content,
      media: extractedPost.media.length > 0 ? extractedPost.media : relatedPost.media,
      sourceUrl: extractedPost.sourceUrl ?? relatedSourceUrl
    }
  };
}

function shouldHydrateRelatedPost(content: string): boolean {
  const trimmedContent = content.trim();

  if (!trimmedContent) {
    return false;
  }

  if (/[.\u2026]\s*$/.test(trimmedContent)) {
    return true;
  }

  return /[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff0-9]$/.test(trimmedContent);
}

async function readHydratedRelatedPost(sourceUrl: string): Promise<ExtractedPost | null> {
  const memoryPost = hydratedRelatedPostsByUrl.get(sourceUrl);

  if (memoryPost) {
    return memoryPost;
  }

  const stored = await chrome.storage.session.get(hydratedRelatedPostsStorageKey);
  const cache = stored[hydratedRelatedPostsStorageKey] as Record<string, ExtractedPost> | undefined;
  const cachedPost = cache?.[sourceUrl];

  if (cachedPost && isExtractedPost(cachedPost)) {
    hydratedRelatedPostsByUrl.set(sourceUrl, cachedPost);
    return cachedPost;
  }

  return null;
}

async function writeHydratedRelatedPost(sourceUrl: string, post: ExtractedPost): Promise<void> {
  hydratedRelatedPostsByUrl.set(sourceUrl, post);

  const memoryEntries = [...hydratedRelatedPostsByUrl.entries()].slice(-maxHydratedRelatedPosts);
  hydratedRelatedPostsByUrl.clear();
  memoryEntries.forEach(([url, cachedPost]) => hydratedRelatedPostsByUrl.set(url, cachedPost));

  const stored = await chrome.storage.session.get(hydratedRelatedPostsStorageKey);
  const cache = (stored[hydratedRelatedPostsStorageKey] as Record<string, ExtractedPost> | undefined) ?? {};
  const nextCacheEntries = [...Object.entries(cache), [sourceUrl, post]].slice(-maxHydratedRelatedPosts);

  await chrome.storage.session.set({
    [hydratedRelatedPostsStorageKey]: Object.fromEntries(nextCacheEntries)
  });
}

async function extractPostFromHydrationTab(tabId: number, expectedStatusUrl: string): Promise<ExtractedPost | null> {
  let latestResponse: QuotiMessageResponse | null = null;

  for (const delay of [0, 850, 1600, 2600]) {
    if (delay > 0) {
      await wait(delay);
    }

    const snapshot = await readObservedVideoSnapshot(tabId);
    const response = (await chrome.tabs.sendMessage(tabId, {
      type: "QUOTI_GET_SELECTED_POST",
      observedVideoUrls: snapshot.observedVideoUrls,
      scopedVideoUrls: snapshot.scopedVideoUrls,
      expectedStatusUrl
    })) as QuotiMessageResponse;

    latestResponse = response;

    if (response.status === "success" && response.post.content) {
      return hasMissingVideoUrl(response.post) ? hydrateMissingXVideoMediaWithCache(response.post) : response.post;
    }
  }

  if (latestResponse?.status !== "success") {
    return null;
  }

  return hasMissingVideoUrl(latestResponse.post)
    ? hydrateMissingXVideoMediaWithCache(latestResponse.post)
    : latestResponse.post;
}

function waitForTabReady(tabId: number): Promise<void> {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(handleUpdated);
      resolve();
    }, 8000);

    const handleUpdated = (updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") {
        return;
      }

      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(handleUpdated);
      resolve();
    };

    chrome.tabs.onUpdated.addListener(handleUpdated);
    void chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(handleUpdated);
        resolve();
      }
    });
  });
}

function isSupportedXUrl(url: string): boolean {
  try {
    const parsedUrl = new URL(url);

    return ["x.com", "twitter.com"].includes(parsedUrl.hostname) && /\/status\/\d+/.test(parsedUrl.pathname);
  } catch {
    return false;
  }
}

function isExtractedPost(value: unknown): value is ExtractedPost {
  return typeof value === "object" && value !== null && "content" in value && "authorName" in value;
}

async function openQuotiSurface(): Promise<void> {
  try {
    await chrome.action.openPopup();
  } catch {
    // Chrome can reject programmatic popup opening in some contexts.
    // The post remains stored for the next manual extension open.
  }
}

async function ensureContentScript(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "QUOTI_PING" });
    return;
  } catch {
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ["assets/content-script.css"]
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content-script.js"]
    });
  }
}

type ObservedVideoSnapshot = {
  observedVideoUrls: string[];
  scopedVideoUrls: ScopedVideoUrls;
};

async function hydrateMissingXVideoMediaWithCache(post: ExtractedPost): Promise<ExtractedPost> {
  if (!hasMissingVideoUrl(post)) {
    return post;
  }

  return hydratePostMissingXVideoMedia(post, async (statusId) => {
    const cached = resolvedStatusVideosCache.get(statusId);
    if (cached) {
      return cached;
    }

    const videos = await fetchXStatusVideoMedia(statusId);
    if (videos.length > 0) {
      resolvedStatusVideosCache.set(statusId, videos);
      if (resolvedStatusVideosCache.size > maxResolvedStatusVideosCache) {
        const oldestKey = resolvedStatusVideosCache.keys().next().value;
        if (oldestKey) {
          resolvedStatusVideosCache.delete(oldestKey);
        }
      }
    }

    return videos;
  });
}

async function readObservedVideoSnapshot(tabId: number): Promise<ObservedVideoSnapshot> {
  const cachedVideoUrls = await readCachedObservedVideoUrls(tabId);

  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: readMainWorldVideoSnapshot
    });

    const snapshot = result?.result as
      | {
          byPosterIdentity?: Record<string, string[]>;
          byStatusId?: Record<string, string[]>;
          observedVideoUrls?: unknown[];
        }
      | undefined;
    const pageVideoUrls = Array.isArray(snapshot?.observedVideoUrls)
      ? snapshot.observedVideoUrls.filter((url): url is string => typeof url === "string")
      : [];
    const urls = [...new Set([...cachedVideoUrls, ...pageVideoUrls])].slice(-maxCachedVideoUrlsPerTab);

    if (urls.length > cachedVideoUrls.length) {
      observedVideoUrlsByTabId.set(tabId, urls);
      await writeStoredObservedVideoUrls(tabId, urls);
    }

    return {
      observedVideoUrls: urls,
      scopedVideoUrls: {
        byPosterIdentity: snapshot?.byPosterIdentity ?? {},
        byStatusId: snapshot?.byStatusId ?? {}
      }
    };
  } catch {
    return {
      observedVideoUrls: cachedVideoUrls,
      scopedVideoUrls: {}
    };
  }
}

function readMainWorldVideoSnapshot(): {
  byPosterIdentity: Record<string, string[]>;
  byStatusId: Record<string, string[]>;
  observedVideoUrls: string[];
} {
  const globalUrls = new Set<string>();
  const byPosterIdentityMap = new Map<string, Set<string>>();
  const byStatusIdMap = new Map<string, Set<string>>();
  const blockedKeys = new Set([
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
  ]);

  const isSegment = (value: string): boolean => {
    try {
      const pathname = new URL(value).pathname.toLowerCase();

      return (
        pathname.endsWith(".m4s") ||
        pathname.endsWith(".ts") ||
        pathname.includes("/seg/") ||
        (pathname.endsWith(".mp4") && /\/(?:vid|aud)\/[^/]+\/0\/0\//.test(pathname)) ||
        (pathname.endsWith(".mp4") && pathname.includes("/pl/") && /(?:^|\/)(?:init|map)\.mp4$/.test(pathname))
      );
    } catch {
      return true;
    }
  };

  const isAudioOnly = (value: string): boolean => {
    try {
      const pathname = new URL(value).pathname.toLowerCase();

      return /(?:^|\/)(?:audio|aud|mp4a|aac)(?:[./_-]|\/|$)/.test(pathname);
    } catch {
      return false;
    }
  };

  const normalizeVideoUrl = (value: string): string | null => {
    if (!value || value.startsWith("blob:") || value.startsWith("data:")) {
      return null;
    }

    try {
      const url = new URL(value.replace(/\\u0026/g, "&").replace(/&amp;/g, "&"));

      if (!["http:", "https:"].includes(url.protocol) || url.hostname !== "video.twimg.com" || isSegment(url.toString())) {
        return null;
      }

      return url.toString();
    } catch {
      return null;
    }
  };

  const scoreVideoUrl = (value: string): number => {
    try {
      const pathname = new URL(value).pathname.toLowerCase();

      if (isAudioOnly(value)) {
        return -1;
      }

      const resolution = /\/(\d{2,5})x(\d{2,5})(?:\/|$)/.exec(pathname);
      const pixels = resolution ? Number(resolution[1]) * Number(resolution[2]) : 0;
      const isMasterHls =
        pathname.endsWith(".m3u8") &&
        !/\/(\d{2,5})x(\d{2,5})(?:\/|$)/.test(pathname) &&
        !/\/(?:avc1|hev1|hvc1|vp09|av01)(?:\/|$)/.test(pathname);

      if (isMasterHls) {
        return 260_000;
      }

      if (pathname.endsWith(".mp4") && !pathname.includes("/pl/")) {
        return 160_000 + pixels / 1000;
      }

      if (pathname.endsWith(".m3u8")) {
        return 80_000 + pixels / 1000;
      }

      return pixels / 1000;
    } catch {
      return 0;
    }
  };

  const getImageIdentity = (value: string | undefined): string | undefined => {
    if (!value) {
      return undefined;
    }

    try {
      const pathname = new URL(value).pathname;
      const filename = pathname.split("/").filter(Boolean).pop() ?? "";

      return filename.split(".")[0] || undefined;
    } catch {
      return undefined;
    }
  };

  const addToMap = (map: Map<string, Set<string>>, key: string | undefined, url: string): void => {
    if (!key) {
      return;
    }

    let set = map.get(key);
    if (!set) {
      set = new Set<string>();
      map.set(key, set);
    }

    set.add(url);
  };

  const collectFromString = (value: string, targetUrls: Set<string>, posterIdentity?: string, statusId?: string): void => {
    const matches = value.match(/https?:\/\/video\.twimg\.com\/[^"'\s\\<>]+/g) ?? [];

    matches.map(normalizeVideoUrl).forEach((url) => {
      if (!url) {
        return;
      }

      globalUrls.add(url);
      targetUrls.add(url);
      addToMap(byPosterIdentityMap, posterIdentity, url);
      addToMap(byStatusIdMap, statusId, url);
    });
  };

  const extractPosterIdentityFromMediaRecord = (record: Record<string, unknown>): string | undefined => {
    const candidates = [record.media_url_https, record.media_url, record.poster, record.thumbnail_url];

    for (const candidate of candidates) {
      if (typeof candidate === "string") {
        const identity = getImageIdentity(candidate);
        if (identity) {
          return identity;
        }
      }
    }

    return undefined;
  };

  const collectFromValue = (
    value: unknown,
    depth: number,
    targetUrls: Set<string>,
    seen: WeakSet<object>,
    activePosterIdentity?: string,
    activeStatusId?: string
  ): void => {
    if (depth > 10 || targetUrls.size > 120 || value === null || value === undefined) {
      return;
    }

    if (typeof value === "string") {
      collectFromString(value, targetUrls, activePosterIdentity, activeStatusId);
      return;
    }

    if (typeof value !== "object" || seen.has(value)) {
      return;
    }

    seen.add(value);

    if ((typeof Node !== "undefined" && value instanceof Node) || (typeof Window !== "undefined" && value instanceof Window)) {
      return;
    }

    if (Array.isArray(value)) {
      value.slice(0, 80).forEach((item) => collectFromValue(item, depth + 1, targetUrls, seen, activePosterIdentity, activeStatusId));
      return;
    }

    const record = value as Record<string, unknown>;
    const recordPosterIdentity = extractPosterIdentityFromMediaRecord(record) ?? activePosterIdentity;
    const rawId = typeof record.rest_id === "string" ? record.rest_id : typeof record.id_str === "string" ? record.id_str : undefined;
    const recordStatusId = rawId && /^\d+$/.test(rawId) ? rawId : activeStatusId;

    Object.entries(record)
      .filter(([key]) => !blockedKeys.has(key))
      .slice(0, 160)
      .forEach(([, item]) => collectFromValue(item, depth + 1, targetUrls, seen, recordPosterIdentity, recordStatusId));
  };

  const inspectReactNode = (node: Element, targetUrls: Set<string>, seen: WeakSet<object>, posterIdentity?: string, statusId?: string): void => {
    const record = node as unknown as Record<string, unknown>;

    Object.keys(record).forEach((key) => {
      if (key.startsWith("__reactProps$")) {
        collectFromValue(record[key], 0, targetUrls, seen, posterIdentity, statusId);
        return;
      }

      if (key.startsWith("__reactFiber$")) {
        let fiber = record[key] as Record<string, unknown> | null | undefined;
        let hops = 0;

        while (fiber && typeof fiber === "object" && hops < 15) {
          if (fiber.memoizedProps) {
            collectFromValue(fiber.memoizedProps, 0, targetUrls, seen, posterIdentity, statusId);
          }

          if (fiber.pendingProps && fiber.pendingProps !== fiber.memoizedProps) {
            collectFromValue(fiber.pendingProps, 0, targetUrls, seen, posterIdentity, statusId);
          }

          fiber = fiber.return as Record<string, unknown> | null | undefined;
          hops += 1;
        }
      }
    });
  };

  const findContainerPosterIdentity = (container: HTMLElement): string | undefined => {
    const video = container.tagName === "VIDEO" ? (container as HTMLVideoElement) : container.querySelector<HTMLVideoElement>("video");

    if (video?.poster) {
      const id = getImageIdentity(video.poster);
      if (id) {
        return id;
      }
    }

    for (const img of Array.from(container.querySelectorAll<HTMLImageElement>("img"))) {
      const id = getImageIdentity(img.currentSrc || img.src);
      if (id) {
        return id;
      }
    }

    for (const el of [container, ...Array.from(container.querySelectorAll<HTMLElement>("*"))].slice(0, 30)) {
      const bg = el.style?.backgroundImage || "";
      const match = /https?:\/\/pbs\.twimg\.com\/[^"'\s\\<>),]+/.exec(bg)?.[0];
      const id = getImageIdentity(match);
      if (id) {
        return id;
      }
    }

    return undefined;
  };

  const embeddedQuoteSelector = '[data-slot="embedded-tweet-frame"]';

  const isInsideQuote = (element: Element): boolean =>
    Boolean(element.closest(`${embeddedQuoteSelector}, [role="link"][tabindex="0"]`));

  const findArticleStatusId = (article: HTMLElement): string | undefined => {
    const dataHref = article.getAttribute("data-href");
    const dataHrefId = dataHref ? /\/status\/(\d+)/.exec(dataHref)?.[1] : undefined;
    if (dataHrefId) {
      return dataHrefId;
    }

    const times = Array.from(article.querySelectorAll<HTMLTimeElement>("time"));

    for (const time of times) {
      if (isInsideQuote(time) || time.closest("form")) {
        continue;
      }

      const href = time.closest("a")?.getAttribute("href");
      const statusId = href ? /\/status\/(\d+)/.exec(href)?.[1] : undefined;
      if (statusId) {
        return statusId;
      }
    }

    for (const link of Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]'))) {
      if (isInsideQuote(link) || link.closest("form")) {
        continue;
      }

      const href = link.getAttribute("href");
      const statusId = href ? /\/status\/(\d+)/.exec(href)?.[1] : undefined;
      if (statusId) {
        return statusId;
      }
    }

    return undefined;
  };

  const getCanonicalArticles = (): HTMLElement[] => {
    const seenArticles = new Set<HTMLElement>();
    const results: HTMLElement[] = [];

    Array.from(document.querySelectorAll<HTMLElement>('[role="article"], article')).forEach((element) => {
      let current: HTMLElement | null = element;

      while (current) {
        const quoteFrame: HTMLElement | null = current.closest<HTMLElement>(embeddedQuoteSelector);
        if (!quoteFrame) {
          break;
        }
        current = quoteFrame.parentElement?.closest<HTMLElement>('[role="article"], article') ?? null;
      }

      if (current?.tagName === "ARTICLE") {
        const outerRoleArticle = current.parentElement?.closest<HTMLElement>('[role="article"]');
        if (outerRoleArticle && !outerRoleArticle.closest(embeddedQuoteSelector)) {
          current = outerRoleArticle;
        }
      }

      if (current && !seenArticles.has(current)) {
        seenArticles.add(current);
        results.push(current);
      }
    });

    return results;
  };

  try {
    performance.getEntriesByType("resource").forEach((entry) => collectFromString(entry.name, globalUrls));
  } catch {
    // Continue with DOM-attached data.
  }

  getCanonicalArticles()
    .slice(0, 40)
    .forEach((article) => {
      const articleStatusId = findArticleStatusId(article);
      const articleSeen = new WeakSet<object>();
      const articleUrls = new Set<string>();
      inspectReactNode(article, articleUrls, articleSeen, undefined, articleStatusId);

      const rawVideoNodes = Array.from(
        article.querySelectorAll<HTMLElement>(
          '[data-testid="videoComponent"], [data-testid="videoPlayer"], [data-testid="previewInterstitial"], video, img[src*="_thumb/"]'
        )
      ).filter((node) => !node.closest("form"));
      const videoContainers = Array.from(
        new Set(
          rawVideoNodes.map((node) =>
            node.tagName === "IMG" && node.parentElement && node.parentElement !== article ? node.parentElement : node
          )
        )
      );

      videoContainers.forEach((container) => {
        const posterIdentity = findContainerPosterIdentity(container);
        const isQuoted = isInsideQuote(container);
        const statusId = isQuoted ? undefined : articleStatusId;
        const containerUrls = new Set<string>();
        const seen = new WeakSet<object>();
        const nodes: Element[] = [container, ...Array.from(container.querySelectorAll("*")).slice(0, 60)];

        let ancestor: HTMLElement | null = container.parentElement;
        while (ancestor) {
          nodes.push(ancestor);
          if (ancestor === article) {
            break;
          }
          ancestor = ancestor.parentElement;
        }

        nodes.forEach((node) => inspectReactNode(node, containerUrls, seen, posterIdentity, statusId));
      });
    });

  const sortUrls = (urls: Iterable<string>): string[] => [...new Set(urls)].sort((a, b) => scoreVideoUrl(b) - scoreVideoUrl(a));

  return {
    observedVideoUrls: sortUrls(globalUrls),
    byPosterIdentity: Object.fromEntries([...byPosterIdentityMap.entries()].map(([key, urls]) => [key, sortUrls(urls)])),
    byStatusId: Object.fromEntries([...byStatusIdMap.entries()].map(([key, urls]) => [key, sortUrls(urls)]))
  };
}

async function readObservedVideoSnapshotFromSender(tabId: number | undefined): Promise<ObservedVideoSnapshot> {
  if (!tabId) {
    return { observedVideoUrls: [], scopedVideoUrls: {} };
  }

  return readObservedVideoSnapshot(tabId);
}

async function readCachedObservedVideoUrls(tabId: number): Promise<string[]> {
  const memoryUrls = observedVideoUrlsByTabId.get(tabId) ?? [];
  const storedUrls = await readStoredObservedVideoUrls(tabId);
  const urls = [...new Set([...storedUrls, ...memoryUrls])]
    .filter((url) => !isVideoSegmentUrl(url))
    .slice(-maxCachedVideoUrlsPerTab);

  if (urls.length > 0) {
    observedVideoUrlsByTabId.set(tabId, urls);
  }

  return urls;
}

async function rememberObservedVideoUrl(tabId: number, url: string): Promise<void> {
  if (isVideoSegmentUrl(url)) {
    return;
  }

  const currentMemory = observedVideoUrlsByTabId.get(tabId) ?? [];
  if (!currentMemory.includes(url)) {
    observedVideoUrlsByTabId.set(tabId, [...currentMemory, url].slice(-maxCachedVideoUrlsPerTab));
  }

  const cachedUrls = await readCachedObservedVideoUrls(tabId);

  if (cachedUrls.includes(url) && currentMemory.includes(url)) {
    return;
  }

  const urls = [...new Set([...cachedUrls, url])].slice(-maxCachedVideoUrlsPerTab);

  observedVideoUrlsByTabId.set(tabId, urls);
  await writeStoredObservedVideoUrls(tabId, urls);
}

async function readStoredObservedVideoUrls(tabId: number): Promise<string[]> {
  const stored = await chrome.storage.session.get(observedVideoUrlsStorageKey);
  const cache = stored[observedVideoUrlsStorageKey] as Record<string, string[]> | undefined;
  const urls = cache?.[String(tabId)];

  return Array.isArray(urls) ? urls.filter((url): url is string => typeof url === "string") : [];
}

async function writeStoredObservedVideoUrls(tabId: number, urls: string[]): Promise<void> {
  const stored = await chrome.storage.session.get(observedVideoUrlsStorageKey);
  const cache = (stored[observedVideoUrlsStorageKey] as Record<string, string[]> | undefined) ?? {};

  await chrome.storage.session.set({
    [observedVideoUrlsStorageKey]: {
      ...cache,
      [String(tabId)]: urls
    }
  });
}

async function removeStoredObservedVideoUrls(tabId: number): Promise<void> {
  const stored = await chrome.storage.session.get(observedVideoUrlsStorageKey);
  const cache = (stored[observedVideoUrlsStorageKey] as Record<string, string[]> | undefined) ?? {};

  if (!(String(tabId) in cache)) {
    return;
  }

  const nextCache = { ...cache };
  delete nextCache[String(tabId)];

  await chrome.storage.session.set({
    [observedVideoUrlsStorageKey]: nextCache
  });
}

async function fetchImageAsDataUrl(rawUrl: unknown): Promise<string | null> {
  if (typeof rawUrl !== "string") {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "https:") {
    return null;
  }

  const response = await fetch(parsedUrl.toString(), {
    credentials: "omit",
    referrerPolicy: "no-referrer"
  });

  if (!response.ok) {
    return null;
  }

  const buffer = await response.arrayBuffer();
  const mimeType = response.headers.get("content-type")?.split(";")[0]?.trim() || "image/png";

  return `data:${mimeType};base64,${arrayBufferToBase64(buffer)}`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 8192;
  const parts: string[] = [];

  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize);
    parts.push(String.fromCharCode(...chunk));
  }

  return btoa(parts.join(""));
}

function isTwitterVideoUrl(url: string): boolean {
  try {
    return new URL(url).hostname === "video.twimg.com";
  } catch {
    return false;
  }
}

function wait(duration: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, duration));
}
