import type { ExtractedPost, PostMedia, VideoPostMedia } from "../../shared/types/post.types";

export type ResolvedXVideoMedia = {
  duration?: number;
  posterUrl?: string;
  url: string;
  variants: string[];
};

const requestTimeoutMs = 5000;

export function computeSyndicationToken(statusId: string): string {
  const numericId = Number(statusId);
  const value = (numericId / 1e15) * Math.PI;

  if (!Number.isFinite(value) || value <= 0) {
    return "1";
  }

  return value.toString(36).replace(/(0+|\.)/g, "") || "1";
}

export function extractXStatusIdFromUrl(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    const isXHost =
      hostname === "x.com" || hostname.endsWith(".x.com") || hostname === "twitter.com" || hostname.endsWith(".twitter.com");

    if (!isXHost) {
      return undefined;
    }

    return /\/status\/(\d+)/.exec(url.pathname)?.[1];
  } catch {
    return undefined;
  }
}

export function getTwitterImageIdentity(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  try {
    const url = new URL(value);
    const filename = url.pathname.split("/").filter(Boolean).pop() ?? "";

    return filename.split(".")[0] || undefined;
  } catch {
    return undefined;
  }
}

export function extractTwitterVideoMediaId(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  try {
    const pathname = new URL(value).pathname;

    return /\/(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\/([^/.]+)(?:\/|\.)/.exec(pathname)?.[1];
  } catch {
    return undefined;
  }
}

export function extractTwitterVideoSourceId(value: string): string | undefined {
  try {
    const pathname = new URL(value).pathname;

    return /\/(?:ext_tw_video|amplify_video|tweet_video)\/([^/.]+)(?:\/|\.)/.exec(pathname)?.[1];
  } catch {
    return undefined;
  }
}

export function isTwitterDashInitUrl(pathname: string): boolean {
  return pathname.endsWith(".mp4") && /\/(?:vid|aud)\/[^/]+\/0\/0\//.test(pathname);
}

export function isTwitterHlsInitUrl(pathname: string): boolean {
  return pathname.endsWith(".mp4") && pathname.includes("/pl/") && /(?:^|\/)(?:init|map)\.mp4$/.test(pathname);
}

export function isVideoSegmentUrl(value: string): boolean {
  try {
    const pathname = new URL(value).pathname.toLowerCase();

    return (
      pathname.endsWith(".m4s") ||
      pathname.endsWith(".ts") ||
      pathname.includes("/seg/") ||
      isTwitterDashInitUrl(pathname) ||
      isTwitterHlsInitUrl(pathname)
    );
  } catch {
    return true;
  }
}

export function isLikelyAudioOnlySourceUrl(value: string): boolean {
  try {
    const pathname = new URL(value).pathname.toLowerCase();

    return /(?:^|\/)(?:audio|aud|mp4a|aac)(?:[./_-]|\/|$)/.test(pathname);
  } catch {
    return false;
  }
}

export function isHlsMasterPlaylistPath(pathname: string): boolean {
  return (
    pathname.endsWith(".m3u8") &&
    !/\/(\d{2,5})x(\d{2,5})(?:\/|$)/.test(pathname) &&
    !/\/(?:avc1|hev1|hvc1|vp09|av01)(?:\/|$)/.test(pathname)
  );
}

export function isLikelyPlayableMp4(pathname: string): boolean {
  return pathname.endsWith(".mp4") && !isTwitterDashInitUrl(pathname) && !isTwitterHlsInitUrl(pathname) && !pathname.includes("/pl/");
}

export function scoreVideoSourceUrl(value: string): number {
  try {
    const pathname = new URL(value).pathname.toLowerCase();

    if (isLikelyAudioOnlySourceUrl(value)) {
      return -1;
    }

    const resolution = /\/(\d{2,5})x(\d{2,5})(?:\/|$)/.exec(pathname);
    const pixels = resolution ? Number(resolution[1]) * Number(resolution[2]) : 0;

    if (isHlsMasterPlaylistPath(pathname)) {
      return 260_000;
    }

    if (isLikelyPlayableMp4(pathname)) {
      return 160_000 + pixels / 1000;
    }

    if (pathname.endsWith(".m3u8")) {
      return 80_000 + pixels / 1000;
    }

    return pixels / 1000;
  } catch {
    return 0;
  }
}

function normalizeTwitterVideoUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value || value.startsWith("blob:") || value.startsWith("data:")) {
    return undefined;
  }

  try {
    const url = new URL(value.replace(/\\u0026/g, "&").replace(/&amp;/g, "&"));

    if (!["http:", "https:"].includes(url.protocol) || url.hostname !== "video.twimg.com") {
      return undefined;
    }

    const normalized = url.toString();
    return isVideoSegmentUrl(normalized) ? undefined : normalized;
  } catch {
    return undefined;
  }
}

function normalizeTwitterPosterUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) {
    return undefined;
  }

  try {
    const url = new URL(value);

    if (!["http:", "https:"].includes(url.protocol) || !url.hostname.endsWith("twimg.com")) {
      return undefined;
    }

    return url.toString();
  } catch {
    return undefined;
  }
}

function finalizeResolvedVideo(
  variantCandidates: unknown[],
  posterCandidate: unknown,
  durationSeconds: unknown
): ResolvedXVideoMedia | null {
  const normalizedVariants = Array.from(
    new Set(variantCandidates.map(normalizeTwitterVideoUrl).filter((url): url is string => Boolean(url)))
  ).sort((a, b) => scoreVideoSourceUrl(b) - scoreVideoSourceUrl(a));
  const primaryUrl = normalizedVariants.find((url) => !isLikelyAudioOnlySourceUrl(url));

  if (!primaryUrl) {
    return null;
  }

  return {
    duration: typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : undefined,
    posterUrl: normalizeTwitterPosterUrl(posterCandidate),
    url: primaryUrl,
    variants: normalizedVariants
  };
}

function deduplicateResolvedVideos(videos: ResolvedXVideoMedia[]): ResolvedXVideoMedia[] {
  const merged: ResolvedXVideoMedia[] = [];

  for (const video of videos) {
    const videoSourceId = extractTwitterVideoSourceId(video.url);
    const videoPosterId = getTwitterImageIdentity(video.posterUrl);
    const existingIndex = merged.findIndex((candidate) => {
      const candidateSourceId = extractTwitterVideoSourceId(candidate.url);
      const candidatePosterId = getTwitterImageIdentity(candidate.posterUrl);

      if (videoSourceId && candidateSourceId && videoSourceId === candidateSourceId) {
        return true;
      }

      if (videoPosterId && candidatePosterId && videoPosterId === candidatePosterId) {
        return true;
      }

      return candidate.url === video.url;
    });

    if (existingIndex === -1) {
      merged.push(video);
      continue;
    }

    const existing = merged[existingIndex];
    const combinedVariants = Array.from(new Set([...existing.variants, ...video.variants])).sort(
      (a, b) => scoreVideoSourceUrl(b) - scoreVideoSourceUrl(a)
    );
    const primaryUrl = combinedVariants.find((url) => !isLikelyAudioOnlySourceUrl(url)) ?? existing.url;

    merged[existingIndex] = {
      duration: existing.duration ?? video.duration,
      posterUrl: existing.posterUrl ?? video.posterUrl,
      url: primaryUrl,
      variants: combinedVariants
    };
  }

  return merged;
}

export function parseSyndicationTweetVideos(payload: unknown): ResolvedXVideoMedia[] {
  if (!isRecord(payload)) {
    return [];
  }

  const collected: ResolvedXVideoMedia[] = [];

  if (Array.isArray(payload.mediaDetails)) {
    for (const detail of payload.mediaDetails) {
      if (!isRecord(detail)) {
        continue;
      }

      const type = typeof detail.type === "string" ? detail.type.toLowerCase() : "";
      if (type !== "video" && type !== "animated_gif") {
        continue;
      }

      const videoInfo = isRecord(detail.video_info) ? detail.video_info : undefined;
      const variants = Array.isArray(videoInfo?.variants)
        ? videoInfo.variants.map((variant) => (isRecord(variant) ? variant.url : variant))
        : [];
      const durationMs = typeof videoInfo?.duration_millis === "number" ? videoInfo.duration_millis : undefined;
      const resolved = finalizeResolvedVideo(
        variants,
        detail.media_url_https ?? detail.media_url,
        durationMs !== undefined ? durationMs / 1000 : undefined
      );

      if (resolved) {
        collected.push(resolved);
      }
    }
  }

  if (isRecord(payload.video)) {
    const videoRecord = payload.video;
    const variants = Array.isArray(videoRecord.variants)
      ? videoRecord.variants.map((variant) => (isRecord(variant) ? variant.src ?? variant.url : variant))
      : [];
    const durationMs = typeof videoRecord.durationMs === "number" ? videoRecord.durationMs : undefined;
    const resolved = finalizeResolvedVideo(variants, videoRecord.poster, durationMs !== undefined ? durationMs / 1000 : undefined);

    if (resolved) {
      collected.push(resolved);
    }
  }

  return deduplicateResolvedVideos(collected);
}

export function parseFxTwitterTweetVideos(payload: unknown): ResolvedXVideoMedia[] {
  if (!isRecord(payload) || !isRecord(payload.tweet) || !isRecord(payload.tweet.media)) {
    return [];
  }

  const media = payload.tweet.media;
  const collected: ResolvedXVideoMedia[] = [];

  const collectFromList = (items: unknown, requireVideoType: boolean): void => {
    if (!Array.isArray(items)) {
      return;
    }

    for (const item of items) {
      if (!isRecord(item)) {
        continue;
      }

      if (requireVideoType) {
        const type = typeof item.type === "string" ? item.type.toLowerCase() : "";
        if (type !== "video" && type !== "gif") {
          continue;
        }
      }

      const variantUrls = Array.isArray(item.variants)
        ? item.variants.map((variant) => (isRecord(variant) ? variant.url ?? variant.src : variant))
        : [];
      const resolved = finalizeResolvedVideo(
        [...variantUrls, item.url],
        item.thumbnail_url ?? item.poster,
        typeof item.duration === "number" ? item.duration : undefined
      );

      if (resolved) {
        collected.push(resolved);
      }
    }
  };

  collectFromList(media.videos, false);
  collectFromList(media.all, true);

  return deduplicateResolvedVideos(collected);
}

async function fetchJsonWithTimeout(url: string, fetchImpl: typeof fetch): Promise<unknown | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), requestTimeoutMs);

  try {
    const response = await fetchImpl(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal
    });

    if (!response.ok) {
      return null;
    }

    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchXStatusVideoMedia(
  statusId: string,
  fetchImpl: typeof fetch = fetch
): Promise<ResolvedXVideoMedia[]> {
  if (!/^\d+$/.test(statusId)) {
    return [];
  }

  const token = computeSyndicationToken(statusId);
  const syndicationUrl = `https://cdn.syndication.twimg.com/tweet-result?id=${statusId}&lang=en&token=${token}`;
  const syndicationPayload = await fetchJsonWithTimeout(syndicationUrl, fetchImpl);
  const syndicationVideos = parseSyndicationTweetVideos(syndicationPayload);

  if (syndicationVideos.length > 0) {
    return syndicationVideos;
  }

  const fxTwitterUrl = `https://api.fxtwitter.com/status/${statusId}`;
  const fxTwitterPayload = await fetchJsonWithTimeout(fxTwitterUrl, fetchImpl);

  return parseFxTwitterTweetVideos(fxTwitterPayload);
}

function hasPlayableVideoSource(media: VideoPostMedia): boolean {
  const candidates = [media.url, ...(media.variants ?? [])]
    .map(normalizeTwitterVideoUrl)
    .filter((url): url is string => Boolean(url))
    .filter((url) => !isLikelyAudioOnlySourceUrl(url));
  const mediaId = extractTwitterVideoMediaId(media.posterUrl);

  if (!mediaId) {
    return candidates.length > 0;
  }

  return candidates.some((url) => extractTwitterVideoSourceId(url) === mediaId);
}

function findMatchingResolvedVideo(
  item: VideoPostMedia,
  videoIndex: number,
  resolvedVideos: ResolvedXVideoMedia[]
): ResolvedXVideoMedia | undefined {
  const posterIdentity = getTwitterImageIdentity(item.posterUrl);

  if (posterIdentity) {
    const byPosterIdentity = resolvedVideos.find((candidate) => getTwitterImageIdentity(candidate.posterUrl) === posterIdentity);
    if (byPosterIdentity) {
      return byPosterIdentity;
    }
  }

  const posterMediaId = extractTwitterVideoMediaId(item.posterUrl);

  if (posterMediaId) {
    const byMediaId = resolvedVideos.find((candidate) => extractTwitterVideoSourceId(candidate.url) === posterMediaId);
    if (byMediaId) {
      return byMediaId;
    }
  }

  if (resolvedVideos[videoIndex]) {
    return resolvedVideos[videoIndex];
  }

  return resolvedVideos.length === 1 ? resolvedVideos[0] : undefined;
}

export function mergeResolvedVideosIntoMedia(media: PostMedia[], resolvedVideos: ResolvedXVideoMedia[]): PostMedia[] {
  if (resolvedVideos.length === 0 || media.length === 0) {
    return media;
  }

  let videoIndex = 0;

  return media.map((item) => {
    if (item.type !== "video") {
      return item;
    }

    const currentVideoIndex = videoIndex;
    videoIndex += 1;

    if (hasPlayableVideoSource(item)) {
      return item;
    }

    const matched = findMatchingResolvedVideo(item, currentVideoIndex, resolvedVideos);
    if (!matched) {
      return item;
    }

    const existingVariants = [item.url, ...(item.variants ?? [])]
      .map(normalizeTwitterVideoUrl)
      .filter((url): url is string => Boolean(url));
    const variants = Array.from(new Set([...matched.variants, ...existingVariants])).sort(
      (a, b) => scoreVideoSourceUrl(b) - scoreVideoSourceUrl(a)
    );
    const primaryUrl = variants.find((url) => !isLikelyAudioOnlySourceUrl(url)) ?? matched.url;

    return {
      ...item,
      duration: item.duration ?? matched.duration,
      posterUrl: item.posterUrl ?? matched.posterUrl,
      url: primaryUrl,
      variants
    };
  });
}

function hasMissingVideoInMedia(media: PostMedia[] | undefined): boolean {
  return (media ?? []).some((item) => item.type === "video" && !hasPlayableVideoSource(item));
}

export async function hydratePostMissingXVideoMedia(
  post: ExtractedPost,
  fetchStatusVideos: (statusId: string) => Promise<ResolvedXVideoMedia[]> = fetchXStatusVideoMedia
): Promise<ExtractedPost> {
  const mainStatusId = post.platform === "x" && hasMissingVideoInMedia(post.media) ? extractXStatusIdFromUrl(post.sourceUrl) : undefined;
  const relatedStatusId = hasMissingVideoInMedia(post.relatedPost?.media)
    ? extractXStatusIdFromUrl(post.relatedPost?.sourceUrl)
    : undefined;

  if (!mainStatusId && !relatedStatusId) {
    return post;
  }

  const [mainVideos, relatedVideos] = await Promise.all([
    mainStatusId ? fetchStatusVideos(mainStatusId).catch(() => []) : Promise.resolve([]),
    relatedStatusId ? fetchStatusVideos(relatedStatusId).catch(() => []) : Promise.resolve([])
  ]);

  const nextMedia = mainVideos.length > 0 ? mergeResolvedVideosIntoMedia(post.media, mainVideos) : post.media;
  const nextRelatedPost =
    post.relatedPost && relatedVideos.length > 0 && post.relatedPost.media
      ? {
          ...post.relatedPost,
          media: mergeResolvedVideosIntoMedia(post.relatedPost.media, relatedVideos)
        }
      : post.relatedPost;

  if (nextMedia === post.media && nextRelatedPost === post.relatedPost) {
    return post;
  }

  return {
    ...post,
    media: nextMedia,
    relatedPost: nextRelatedPost
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
