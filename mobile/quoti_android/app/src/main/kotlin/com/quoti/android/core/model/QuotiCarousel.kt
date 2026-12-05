package com.quoti.android.core.model

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

const val RelatedPostMaxChars = 680
const val RelatedPostMaxLines = 12
const val CarouselTriggerMinChars = 560
const val CarouselTriggerMultilineChars = 420
const val CarouselTriggerMultilineLines = 9
const val CarouselTargetChars = 440
const val CarouselMinTailChars = 180
const val CarouselMaxSlides = 6

data class QuotiCarouselSlide(
    val index: Int,
    val total: Int,
    val pageLabel: String?,
    val post: QuotiPost,
)

fun formatRelatedPostContent(content: String): String {
    val normalized = normalizeMultilineText(content)
    if (normalized.isEmpty()) {
        return ""
    }

    val lines = normalized.split("\n")
    val exceedsLines = lines.size > RelatedPostMaxLines
    val exceedsChars = normalized.length > RelatedPostMaxChars

    if (!exceedsChars && !exceedsLines) {
        return normalized
    }

    var candidate =
        if (exceedsLines) {
            lines.take(RelatedPostMaxLines).joinToString("\n")
        } else {
            normalized
        }

    candidate =
        if (candidate.length > RelatedPostMaxChars) {
            truncateAtNaturalBoundary(candidate, RelatedPostMaxChars)
        } else {
            trimTrailingJoiners(candidate)
        }

    return if (candidate.isNotEmpty()) "$candidate…" else ""
}

fun splitTextIntoCarouselChunks(content: String): List<String> {
    val normalized = normalizeMultilineText(content)
    if (normalized.isEmpty()) {
        return emptyList()
    }

    val lineCount = normalized.split("\n").size
    val eligible =
        normalized.length > CarouselTriggerMinChars ||
            (normalized.length >= CarouselTriggerMultilineChars && lineCount >= CarouselTriggerMultilineLines)

    if (!eligible) {
        return listOf(normalized)
    }

    val maxTargetCount =
        min(
            CarouselMaxSlides,
            max(2, ceil(normalized.length.toDouble() / CarouselTargetChars.toDouble()).toInt()),
        )

    for (targetCount in maxTargetCount downTo 2) {
        val chunks = splitBalanced(normalized, targetCount)
        if (chunks.size >= 2 && chunks.last().length >= CarouselMinTailChars) {
            return chunks
        }
    }

    return listOf(normalized)
}

fun buildPostCarouselSlides(
    post: QuotiPost,
    enabled: Boolean = true,
): List<QuotiCarouselSlide> {
    if (!enabled) {
        return listOf(QuotiCarouselSlide(index = 0, total = 1, pageLabel = null, post = post))
    }

    val chunks = splitTextIntoCarouselChunks(post.content)
    if (chunks.size <= 1) {
        return listOf(QuotiCarouselSlide(index = 0, total = 1, pageLabel = null, post = post))
    }

    val total = chunks.size
    return chunks.mapIndexed { index, chunk ->
        val isLast = index == total - 1
        QuotiCarouselSlide(
            index = index,
            total = total,
            pageLabel = "${index + 1} / $total",
            post =
                post.copy(
                    content = chunk,
                    media = if (isLast) post.media else emptyList(),
                    relatedPost = if (isLast) post.relatedPost else null,
                ),
        )
    }
}

fun QuotiPost.isCarouselEligible(): Boolean = splitTextIntoCarouselChunks(content).size > 1

private fun normalizeMultilineText(text: String): String =
    text
        .replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace(Regex("""\n{3,}"""), "\n\n")
        .trim()

private fun splitBalanced(
    text: String,
    targetCount: Int,
): List<String> {
    val chunks = mutableListOf<String>()
    var cursor = 0

    for (slideIndex in 0 until targetCount - 1) {
        val remainingSlides = targetCount - slideIndex
        val remainingLength = text.length - cursor
        if (remainingLength <= CarouselMinTailChars) {
            break
        }

        val idealLength = ceil(remainingLength.toDouble() / remainingSlides.toDouble()).toInt()
        val minCut = cursor + max(120, floor(idealLength * 0.55).toInt())
        val maxCut = min(cursor + ceil(idealLength * 1.3).toInt(), text.length - CarouselMinTailChars)
        if (minCut >= maxCut) {
            break
        }

        val cutIndex = findBestBreakPoint(text, cursor + idealLength, minCut, maxCut) ?: break
        if (cutIndex <= cursor || cutIndex >= text.length) {
            break
        }

        val slice = text.substring(cursor, cutIndex).trim()
        if (slice.isNotEmpty()) {
            chunks += slice
        }

        cursor = skipLeadingWhitespace(text, cutIndex)
    }

    val tail = text.substring(cursor).trim()
    if (tail.isNotEmpty()) {
        chunks += tail
    }

    return chunks
}

private fun findBestBreakPoint(
    text: String,
    target: Int,
    minCut: Int,
    maxCut: Int,
): Int? {
    findClosestMatch(text, Regex("""\n\n+"""), target, minCut, maxCut)?.let { return it }
    findClosestMatch(text, Regex("""\n"""), target, minCut, maxCut)?.let { return it }
    findClosestSentenceBreak(text, target, minCut, maxCut)?.let { return it }
    findClosestMatch(text, Regex("""\s+"""), target, minCut, maxCut)?.let { return it }
    return null
}

private fun findClosestMatch(
    text: String,
    pattern: Regex,
    target: Int,
    minCut: Int,
    maxCut: Int,
): Int? {
    var bestIndex: Int? = null
    var bestDistance = Int.MAX_VALUE

    for (match in pattern.findAll(text)) {
        val cut = match.range.first
        if (cut < minCut) continue
        if (cut > maxCut) break
        val distance = abs(cut - target)
        if (distance < bestDistance) {
            bestDistance = distance
            bestIndex = cut
        }
    }

    return bestIndex
}

private fun findClosestSentenceBreak(
    text: String,
    target: Int,
    minCut: Int,
    maxCut: Int,
): Int? {
    val pattern = Regex("""([.!?…]+["'”’)\]]?)\s+""")
    var bestIndex: Int? = null
    var bestDistance = Int.MAX_VALUE

    for (match in pattern.findAll(text)) {
        val cut = match.range.first + match.groupValues[1].length
        if (cut < minCut) continue
        if (cut > maxCut) break

        val before = text.substring(max(0, match.range.first - 24), match.range.first)
        if (Regex("""https?://\S*$""", RegexOption.IGNORE_CASE).containsMatchIn(before)) {
            continue
        }

        val distance = abs(cut - target)
        if (distance < bestDistance) {
            bestDistance = distance
            bestIndex = cut
        }
    }

    return bestIndex
}

private fun truncateAtNaturalBoundary(
    text: String,
    maxChars: Int,
): String {
    val minBoundary = floor(maxChars * 0.65).toInt()
    val slice = text.substring(0, min(text.length, maxChars + 1))

    findLastSentenceEnd(slice, minBoundary, maxChars)?.let { end ->
        return trimTrailingJoiners(slice.substring(0, end))
    }

    val lastSpace = slice.lastIndexOf(' ', maxChars)
    val lastNewline = slice.lastIndexOf('\n', maxChars)
    val boundary = max(lastSpace, lastNewline)

    if (boundary >= minBoundary) {
        return trimTrailingJoiners(slice.substring(0, boundary))
    }

    return trimTrailingJoiners(text.substring(0, maxChars))
}

private fun findLastSentenceEnd(
    text: String,
    minIndex: Int,
    maxIndex: Int,
): Int? {
    val pattern = Regex("""([.!?…]+["'”’)\]]?)(?:\s|$)""")
    var best: Int? = null

    for (match in pattern.findAll(text)) {
        val end = match.range.first + match.groupValues[1].length
        if (end > maxIndex) break
        if (end >= minIndex) {
            best = end
        }
    }

    return best
}

private fun trimTrailingJoiners(value: String): String =
    value.replace(Regex("""[\s,;:(\[{—–-]+$"""), "").trimEnd()

private fun skipLeadingWhitespace(
    text: String,
    start: Int,
): Int {
    var index = start
    while (index < text.length && text[index].isWhitespace()) {
        index += 1
    }
    return index
}
