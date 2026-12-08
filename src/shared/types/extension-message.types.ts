import type { ExtractedPost, PostExtractionResult } from "./post.types";

export type ScopedVideoUrls = {
  byPosterIdentity?: Record<string, string[]>;
  byStatusId?: Record<string, string[]>;
};

export type QuotiMessage =
  | {
      type: "QUOTI_GET_SELECTED_POST";
      observedVideoUrls?: string[];
      scopedVideoUrls?: ScopedVideoUrls;
      expectedStatusUrl?: string;
    }
  | {
      type: "QUOTI_GET_CONTEXT_POST";
      observedVideoUrls?: string[];
      scopedVideoUrls?: ScopedVideoUrls;
    }
  | {
      type: "QUOTI_GET_INLINE_POST";
      postId: string;
      observedVideoUrls?: string[];
      scopedVideoUrls?: ScopedVideoUrls;
    }
  | {
      type: "QUOTI_SETTINGS_UPDATED";
    }
  | {
      type: "QUOTI_OPEN_POPUP";
    }
  | {
      type: "QUOTI_READ_OBSERVED_VIDEO_URLS";
      tabId?: number;
    }
  | {
      type: "QUOTI_RESOLVE_POST_VIDEO_MEDIA";
      post: ExtractedPost;
    }
  | {
      type: "QUOTI_HYDRATE_RELATED_POST";
      post: ExtractedPost;
    }
  | {
      type: "QUOTI_FETCH_IMAGE_DATA_URL";
      url: string;
    }
  | {
      type: "QUOTI_INLINE_POST_CAPTURED";
      post?: ExtractedPost;
    }
  | {
      type: "QUOTI_PING";
    };

export type QuotiMessageResponse =
  | PostExtractionResult
  | {
      status: "video-urls";
      observedVideoUrls: string[];
      scopedVideoUrls?: ScopedVideoUrls;
    }
  | {
      status: "image-data-url";
      dataUrl: string;
    }
  | {
      status: "error";
    }
  | {
      status: "ready";
    };
