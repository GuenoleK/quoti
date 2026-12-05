import type { ExtractedPost } from "../types/post.types";

export const RELATED_POST_MAX_CHARS = 680;
export const RELATED_POST_MAX_LINES = 12;
export const CAROUSEL_TRIGGER_MIN_CHARS = 560;
export const CAROUSEL_TRIGGER_MULTILINE_CHARS = 420;
export const CAROUSEL_TRIGGER_MULTILINE_LINES = 9;
export const CAROUSEL_TARGET_CHARS = 440;
export const CAROUSEL_MIN_TAIL_CHARS = 180;
export const CAROUSEL_MAX_SLIDES = 6;

export type PostCarouselSlide = {
  index: number;
  total: number;
  pageLabel?: string;
  post: ExtractedPost;
};

export function formatRelatedPostContent(content: string): string {
  const normalized = normalizeMultilineText(content);

  if (!normalized) {
    return "";
  }

  const lines = normalized.split("\n");
  const exceedsLines = lines.length > RELATED_POST_MAX_LINES;
  const exceedsChars = normalized.length > RELATED_POST_MAX_CHARS;

  if (!exceedsChars && !exceedsLines) {
    return normalized;
  }

  let candidate = exceedsLines ? lines.slice(0, RELATED_POST_MAX_LINES).join("\n") : normalized;

  if (candidate.length > RELATED_POST_MAX_CHARS) {
    candidate = truncateAtNaturalBoundary(candidate, RELATED_POST_MAX_CHARS);
  } else {
    candidate = trimTrailingJoiners(candidate);
  }

  return candidate ? `${candidate}…` : "";
}

export function splitTextIntoCarouselChunks(content: string): string[] {
  const normalized = normalizeMultilineText(content);

  if (!normalized) {
    return [];
  }

  const lineCount = normalized.split("\n").length;
  const eligible =
    normalized.length > CAROUSEL_TRIGGER_MIN_CHARS ||
    (normalized.length >= CAROUSEL_TRIGGER_MULTILINE_CHARS && lineCount >= CAROUSEL_TRIGGER_MULTILINE_LINES);

  if (!eligible) {
    return [normalized];
  }

  const maxTargetCount = Math.min(
    CAROUSEL_MAX_SLIDES,
    Math.max(2, Math.ceil(normalized.length / CAROUSEL_TARGET_CHARS))
  );

  for (let targetCount = maxTargetCount; targetCount >= 2; targetCount -= 1) {
    const chunks = splitBalanced(normalized, targetCount);

    if (chunks.length >= 2 && chunks[chunks.length - 1].length >= CAROUSEL_MIN_TAIL_CHARS) {
      return chunks;
    }
  }

  return [normalized];
}

export function buildPostCarouselSlides(post: ExtractedPost, enabled = true): PostCarouselSlide[] {
  if (!enabled) {
    return [{ index: 0, total: 1, post }];
  }

  const chunks = splitTextIntoCarouselChunks(post.content);

  if (chunks.length <= 1) {
    return [{ index: 0, total: 1, post }];
  }

  const total = chunks.length;

  return chunks.map((chunk, index) => {
    const isLast = index === total - 1;

    return {
      index,
      total,
      pageLabel: `${index + 1} / ${total}`,
      post: {
        ...post,
        content: chunk,
        media: isLast ? post.media : [],
        relatedPost: isLast ? post.relatedPost : undefined
      }
    };
  });
}

export function isPostCarouselEligible(post: ExtractedPost | null | undefined): boolean {
  if (!post) {
    return false;
  }

  return splitTextIntoCarouselChunks(post.content).length > 1;
}

export function deduplicateAuthorIdentity(
  authorName: string | undefined,
  authorHandle: string | undefined
): { name?: string; handle?: string } {
  const name = authorName?.trim() || undefined;
  const handle = authorHandle?.trim() || undefined;

  if (name && handle && name.replace(/^@/, "").toLowerCase() === handle.replace(/^@/, "").toLowerCase()) {
    return { name: undefined, handle };
  }

  return { name, handle };
}

function normalizeMultilineText(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitBalanced(text: string, targetCount: number): string[] {
  const chunks: string[] = [];
  let cursor = 0;

  for (let slideIndex = 0; slideIndex < targetCount - 1; slideIndex += 1) {
    const remainingSlides = targetCount - slideIndex;
    const remainingLength = text.length - cursor;

    if (remainingLength <= CAROUSEL_MIN_TAIL_CHARS) {
      break;
    }

    const idealLength = Math.ceil(remainingLength / remainingSlides);
    const minCut = cursor + Math.max(120, Math.floor(idealLength * 0.55));
    const maxCut = Math.min(cursor + Math.ceil(idealLength * 1.3), text.length - CAROUSEL_MIN_TAIL_CHARS);

    if (minCut >= maxCut) {
      break;
    }

    const cutIndex = findBestBreakPoint(text, cursor + idealLength, minCut, maxCut);

    if (cutIndex <= cursor || cutIndex >= text.length) {
      break;
    }

    const slice = text.slice(cursor, cutIndex).trim();

    if (slice) {
      chunks.push(slice);
    }

    cursor = skipLeadingWhitespace(text, cutIndex);
  }

  const tail = text.slice(cursor).trim();

  if (tail) {
    chunks.push(tail);
  }

  return chunks;
}

function findBestBreakPoint(text: string, target: number, minCut: number, maxCut: number): number {
  const paragraphBreak = findClosestMatch(text, /\n\n+/g, target, minCut, maxCut, false);
  if (paragraphBreak !== -1) {
    return paragraphBreak;
  }

  const lineBreak = findClosestMatch(text, /\n/g, target, minCut, maxCut, false);
  if (lineBreak !== -1) {
    return lineBreak;
  }

  const sentenceBreak = findClosestSentenceBreak(text, target, minCut, maxCut);
  if (sentenceBreak !== -1) {
    return sentenceBreak;
  }

  const wordBreak = findClosestMatch(text, /\s+/g, target, minCut, maxCut, false);
  if (wordBreak !== -1) {
    return wordBreak;
  }

  return -1;
}

function findClosestMatch(
  text: string,
  pattern: RegExp,
  target: number,
  minCut: number,
  maxCut: number,
  includeMatch: boolean
): number {
  let bestIndex = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  let match: RegExpExecArray | null;

  pattern.lastIndex = 0;

  while ((match = pattern.exec(text))) {
    const cut = includeMatch ? match.index + match[0].length : match.index;

    if (cut < minCut) {
      continue;
    }

    if (cut > maxCut) {
      break;
    }

    const distance = Math.abs(cut - target);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = cut;
    }
  }

  return bestIndex;
}

function findClosestSentenceBreak(text: string, target: number, minCut: number, maxCut: number): number {
  const pattern = /([.!?…]+["'”’)\]]?)\s+/g;
  let bestIndex = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text))) {
    const cut = match.index + match[1].length;

    if (cut < minCut) {
      continue;
    }

    if (cut > maxCut) {
      break;
    }

    const before = text.slice(Math.max(0, match.index - 24), match.index);
    if (/https?:\/\/\S*$/i.test(before)) {
      continue;
    }

    const distance = Math.abs(cut - target);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = cut;
    }
  }

  return bestIndex;
}

function truncateAtNaturalBoundary(text: string, maxChars: number): string {
  const minBoundary = Math.floor(maxChars * 0.65);
  const slice = text.slice(0, maxChars + 1);

  const sentenceBreak = findLastSentenceEnd(slice, minBoundary, maxChars);
  if (sentenceBreak !== -1) {
    return trimTrailingJoiners(slice.slice(0, sentenceBreak));
  }

  const lastSpace = slice.lastIndexOf(" ", maxChars);
  const lastNewline = slice.lastIndexOf("\n", maxChars);
  const boundary = Math.max(lastSpace, lastNewline);

  if (boundary >= minBoundary) {
    return trimTrailingJoiners(slice.slice(0, boundary));
  }

  return trimTrailingJoiners(text.slice(0, maxChars));
}

function findLastSentenceEnd(text: string, minIndex: number, maxIndex: number): number {
  const pattern = /([.!?…]+["'”’)\]]?)(?:\s|$)/g;
  let best = -1;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text))) {
    const end = match.index + match[1].length;

    if (end > maxIndex) {
      break;
    }

    if (end >= minIndex) {
      best = end;
    }
  }

  return best;
}

function trimTrailingJoiners(value: string): string {
  return value.replace(/[\s,;:(\[{—–-]+$/g, "").trimEnd();
}

function skipLeadingWhitespace(text: string, start: number): number {
  let index = start;

  while (index < text.length && /\s/.test(text[index])) {
    index += 1;
  }

  return index;
}
