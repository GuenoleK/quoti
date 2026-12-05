import type { CSSProperties } from "react";
import { Copy, Download, ExternalLink, ImageDown, RefreshCw, Video } from "lucide-react";
import "./PostCardActions.css";

type PostCardActionsProps = {
  actionFeedback: {
    action: string;
    status: "success" | "error";
  } | null;
  busyAction: string | null;
  canOpenSource: boolean;
  downloadProgress?: number;
  downloadProgressLabel?: string;
  downloadMode: "image" | "video";
  isBusy: boolean;
  slideLabel?: string;
  totalSlides?: number;
  onCopyImage: () => void;
  onCopySource: () => void;
  onCopyText: () => void;
  onDownload: () => void;
  onDownloadAll?: () => void;
  onOpenSource: () => void;
  onRefresh: () => void;
};

export function PostCardActions({
  actionFeedback,
  busyAction,
  canOpenSource,
  downloadProgress,
  downloadProgressLabel,
  downloadMode,
  isBusy,
  slideLabel,
  totalSlides = 1,
  onCopyImage,
  onCopySource,
  onCopyText,
  onDownload,
  onDownloadAll,
  onOpenSource,
  onRefresh
}: PostCardActionsProps) {
  const defaultCopyLabel = slideLabel ? `Copy card ${slideLabel}` : "Copy image";
  const defaultDownloadLabel =
    downloadMode === "video" ? "Download video" : slideLabel ? `Download ${slideLabel}` : "Download PNG";
  const copyImageLabel = getActionLabel("copy-image", busyAction, actionFeedback, defaultCopyLabel);
  const copySourceLabel = getActionLabel("copy-source", busyAction, actionFeedback, "Copy source");
  const downloadLabel = getActionLabel(
    "download",
    busyAction,
    actionFeedback,
    defaultDownloadLabel,
    downloadMode,
    downloadProgressLabel
  );
  const downloadAllLabel = getActionLabel("download-all", busyAction, actionFeedback, `Download all (${totalSlides})`);
  const copyTextLabel = getActionLabel("copy-text", busyAction, actionFeedback, "Copy text");
  const isVideoDownload = downloadMode === "video";
  const downloadProgressStyle = getDownloadProgressStyle(isVideoDownload, busyAction, downloadProgress);
  const downloadProgressClassName = downloadProgressStyle ? " post-card-actions__button--progress" : "";

  return (
    <div className="post-card-actions" aria-label="Context card actions">
      {isVideoDownload ? (
        <button
          className={`post-card-actions__button post-card-actions__button--primary${downloadProgressClassName}${getActionClassName("download", actionFeedback)}`}
          disabled={isBusy}
          onClick={onDownload}
          style={downloadProgressStyle}
          type="button"
          title="Download video"
        >
          <Video size={16} aria-hidden="true" />
          <span>{downloadLabel}</span>
        </button>
      ) : (
        <button
          className={`post-card-actions__button post-card-actions__button--primary${getActionClassName("copy-image", actionFeedback)}`}
          disabled={isBusy}
          onClick={onCopyImage}
          type="button"
          title={defaultCopyLabel}
        >
          <ImageDown size={16} aria-hidden="true" />
          <span>{copyImageLabel}</span>
        </button>
      )}

      {isVideoDownload ? (
        <button
          className={`post-card-actions__button post-card-actions__button--split${getActionClassName("copy-image", actionFeedback)}`}
          disabled={isBusy}
          onClick={onCopyImage}
          type="button"
          title={defaultCopyLabel}
        >
          <ImageDown size={16} aria-hidden="true" />
          <span>{copyImageLabel}</span>
        </button>
      ) : (
        <button
          className="post-card-actions__button post-card-actions__button--split"
          disabled={isBusy}
          onClick={onDownload}
          type="button"
        >
          <Download size={16} aria-hidden="true" />
          <span>{downloadLabel}</span>
        </button>
      )}

      <button
        className="post-card-actions__button post-card-actions__button--split"
        disabled={isBusy}
        onClick={onCopyText}
        type="button"
        title="Copy text"
      >
        <Copy size={16} aria-hidden="true" />
        <span>{copyTextLabel}</span>
      </button>

      {totalSlides > 1 && onDownloadAll ? (
        <button
          className={`post-card-actions__button${getActionClassName("download-all", actionFeedback)}`}
          disabled={isBusy}
          onClick={onDownloadAll}
          type="button"
          title={`Download all ${totalSlides} cards`}
        >
          <Download size={16} aria-hidden="true" />
          <span>{downloadAllLabel}</span>
        </button>
      ) : null}

      <div className="post-card-actions__source-row">
        <button
          className={`post-card-actions__button post-card-actions__button--source${getActionClassName("copy-source", actionFeedback)}`}
          disabled={isBusy || !canOpenSource}
          onClick={onCopySource}
          type="button"
          title="Copy source link"
        >
          <Copy size={16} aria-hidden="true" />
          <span>{copySourceLabel}</span>
        </button>

        <button
          className="post-card-actions__icon-button"
          disabled={isBusy || !canOpenSource}
          onClick={onOpenSource}
          type="button"
          title="Open source"
          aria-label="Open source"
        >
          <ExternalLink size={16} aria-hidden="true" />
        </button>

        <button
          className="post-card-actions__icon-button"
          disabled={isBusy}
          onClick={onRefresh}
          type="button"
          title="Capture visible post again"
          aria-label="Refresh capture"
        >
          <RefreshCw size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function getActionLabel(
  action: string,
  busyAction: string | null,
  feedback: PostCardActionsProps["actionFeedback"],
  fallback: string,
  downloadMode: PostCardActionsProps["downloadMode"] = "image",
  progressLabel?: string
): string {
  if (busyAction === action) {
    if (action === "download-all") {
      return "Exporting cards...";
    }

    return action === "download" ? progressLabel ?? "Preparing..." : "Copying...";
  }

  if (feedback?.action === action && feedback.status === "success") {
    if (action === "copy-image") {
      return "Image copied";
    }

    if (action === "copy-source") {
      return "Source copied";
    }

    if (action === "download-all") {
      return "All PNGs ready";
    }

    return action === "download" ? (downloadMode === "video" ? "Video ready" : "PNG ready") : "Text copied";
  }

  if (feedback?.action === action && feedback.status === "error") {
    return action === "copy-image" ? "Copy failed" : action === "download" || action === "download-all" ? "Export failed" : "Copy failed";
  }

  return fallback;
}

function getDownloadProgressStyle(isVideoDownload: boolean, busyAction: string | null, progress: number | undefined): CSSProperties | undefined {
  if (!isVideoDownload || busyAction !== "download" || typeof progress !== "number") {
    return undefined;
  }

  const percent = Math.max(0, Math.min(100, Math.round(progress * 100)));

  return {
    "--download-progress": `${percent}%`
  } as CSSProperties;
}

function getActionClassName(action: string, feedback: PostCardActionsProps["actionFeedback"]): string {
  if (feedback?.action !== action) {
    return "";
  }

  return feedback.status === "success" ? " post-card-actions__button--success" : " post-card-actions__button--error";
}
