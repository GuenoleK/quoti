import assert from "node:assert/strict";
import test from "node:test";
import { loadFunctions } from "./source-functions.mjs";

const resolver = loadFunctions(
  "src/extension/background/x-video-resolver.ts",
  [
    "computeSyndicationToken",
    "extractXStatusIdFromUrl",
    "getTwitterImageIdentity",
    "extractTwitterVideoMediaId",
    "extractTwitterVideoSourceId",
    "isTwitterDashInitUrl",
    "isTwitterHlsInitUrl",
    "isVideoSegmentUrl",
    "isLikelyAudioOnlySourceUrl",
    "isHlsMasterPlaylistPath",
    "isLikelyPlayableMp4",
    "scoreVideoSourceUrl",
    "normalizeTwitterVideoUrl",
    "normalizeTwitterPosterUrl",
    "finalizeResolvedVideo",
    "deduplicateResolvedVideos",
    "parseSyndicationTweetVideos",
    "parseFxTwitterTweetVideos",
    "fetchXStatusVideoMedia",
    "fetchJsonWithTimeout",
    "hasPlayableVideoSource",
    "findMatchingResolvedVideo",
    "mergeResolvedVideosIntoMedia",
    "hasMissingVideoInMedia",
    "hydratePostMissingXVideoMedia",
    "isRecord"
  ],
  {
    exports: {},
    requestTimeoutMs: 5000,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch
  }
);

test("computeSyndicationToken matches known X embed tokens", () => {
  assert.equal(resolver.computeSyndicationToken("20"), "6dq1a2xwd93");
  assert.equal(resolver.computeSyndicationToken("1900000000000000000"), "4ltxr9b3f");
  assert.equal(resolver.computeSyndicationToken("2067553849628405831"), "5fetxkf3qa");
  assert.equal(resolver.computeSyndicationToken("2089754425812275488"), "52d5no2wsi");
});

test("parseSyndicationTweetVideos parses Arsenal custom /media/ poster video and ranks master HLS > MP4 > variant HLS", () => {
  const payload = {
    id_str: "2130241083040747603",
    mediaDetails: [
      {
        type: "video",
        media_url_https: "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg",
        video_info: {
          duration_millis: 78840,
          variants: [
            {
              content_type: "video/mp4",
              url: "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/540x540/p0nan1EHQunGKBDO.mp4"
            },
            {
              content_type: "application/x-mpegURL",
              url: "https://video.twimg.com/amplify_video/2130239183557894145/pl/avc1/1080x1080/hSwdafLJ_ZWeRPHI.m3u8"
            },
            {
              content_type: "application/x-mpegURL",
              url: "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8"
            },
            {
              content_type: "video/mp4",
              url: "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/XTc_icj41rklLjQ1.mp4"
            }
          ]
        }
      }
    ]
  };

  const videos = resolver.parseSyndicationTweetVideos(payload);
  assert.equal(videos.length, 1);
  assert.equal(videos[0].posterUrl, "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg");
  assert.equal(videos[0].duration, 78.84);
  assert.equal(videos[0].url, "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8");
  assert.deepEqual([...videos[0].variants], [
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8",
    "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/XTc_icj41rklLjQ1.mp4",
    "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/540x540/p0nan1EHQunGKBDO.mp4",
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/avc1/1080x1080/hSwdafLJ_ZWeRPHI.m3u8"
  ]);
});

test("parseFxTwitterTweetVideos parses Arsenal video payload and deduplicates all vs videos", () => {
  const payload = {
    tweet: {
      media: {
        all: [
          {
            type: "video",
            url: "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/XTc_icj41rklLjQ1.mp4?tag=29",
            thumbnail_url: "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg",
            duration: 78.84
          }
        ],
        videos: [
          {
            type: "video",
            url: "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/XTc_icj41rklLjQ1.mp4?tag=29",
            thumbnail_url: "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg",
            duration: 78.84,
            variants: [
              {
                url: "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29",
                content_type: "application/x-mpegURL"
              },
              {
                url: "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/XTc_icj41rklLjQ1.mp4?tag=29",
                content_type: "video/mp4"
              }
            ]
          }
        ]
      }
    }
  };

  const videos = resolver.parseFxTwitterTweetVideos(payload);
  assert.equal(videos.length, 1);
  assert.equal(videos[0].url, "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29");
});

test("extractTwitterVideoMediaId and extractTwitterVideoSourceId handle GIF tweet_video URLs", () => {
  assert.equal(
    resolver.extractTwitterVideoMediaId("https://pbs.twimg.com/tweet_video_thumb/GS234abc.jpg"),
    "GS234abc"
  );
  assert.equal(
    resolver.extractTwitterVideoSourceId("https://video.twimg.com/tweet_video/GS234abc.mp4"),
    "GS234abc"
  );
});

test("scoreVideoSourceUrl ranks master HLS > playable MP4 > variant HLS > audio-only", () => {
  const master = resolver.scoreVideoSourceUrl(
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29"
  );
  const mp4 = resolver.scoreVideoSourceUrl(
    "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/XTc_icj41rklLjQ1.mp4?tag=29"
  );
  const variantHls = resolver.scoreVideoSourceUrl(
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/avc1/1080x1080/hSwdafLJ_ZWeRPHI.m3u8"
  );
  const audio = resolver.scoreVideoSourceUrl(
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/mp4a/128000/85YC7C95QokO5NT0.m3u8"
  );

  assert.ok(master > mp4);
  assert.ok(mp4 > variantHls);
  assert.ok(variantHls > audio);
  assert.equal(audio, -1);
});

test("hydratePostMissingXVideoMedia hydrates main and quoted tweet videos independently by statusId", async () => {
  const post = {
    id: "https://x.com/Arsenal/status/2130241083040747603",
    platform: "x",
    authorName: "Arsenal",
    authorHandle: "@Arsenal",
    content: "Ready to leave a legacy.",
    sourceUrl: "https://x.com/Arsenal/status/2130241083040747603",
    media: [
      {
        type: "video",
        posterUrl: "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg?name=large"
      }
    ],
    relatedPost: {
      authorName: "Quoted",
      authorHandle: "@quoted",
      content: "Quoted clip",
      sourceUrl: "https://x.com/quoted/status/1900000000000000000",
      media: [
        {
          type: "video",
          posterUrl: "https://pbs.twimg.com/ext_tw_video_thumb/555666/pu/img/frame.jpg"
        }
      ]
    },
    capturedAt: "2026-12-08T10:00:00Z"
  };

  const calls = [];
  const hydrated = await resolver.hydratePostMissingXVideoMedia(post, async (statusId) => {
    calls.push(statusId);
    if (statusId === "2130241083040747603") {
      return [
        {
          posterUrl: "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg",
          url: "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29",
          variants: [
            "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29",
            "https://video.twimg.com/amplify_video/2130239183557894145/vid/avc1/1080x1080/XTc_icj41rklLjQ1.mp4?tag=29"
          ],
          duration: 78.84
        }
      ];
    }

    if (statusId === "1900000000000000000") {
      return [
        {
          posterUrl: "https://pbs.twimg.com/ext_tw_video_thumb/555666/pu/img/frame.jpg",
          url: "https://video.twimg.com/ext_tw_video/555666/pu/vid/avc1/720x720/quoted.mp4",
          variants: ["https://video.twimg.com/ext_tw_video/555666/pu/vid/avc1/720x720/quoted.mp4"]
        }
      ];
    }

    return [];
  });

  assert.deepEqual(calls, ["2130241083040747603", "1900000000000000000"]);
  assert.equal(
    hydrated.media[0].url,
    "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29"
  );
  assert.equal(hydrated.media[0].posterUrl, "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg?name=large");
  assert.equal(hydrated.media[0].duration, 78.84);
  assert.equal(
    hydrated.relatedPost.media[0].url,
    "https://video.twimg.com/ext_tw_video/555666/pu/vid/avc1/720x720/quoted.mp4"
  );
});

test("fetchXStatusVideoMedia falls back from syndication to fxtwitter when syndication fails or lacks playable video", async () => {
  const requestedUrls = [];
  const fakeFetch = async (url) => {
    requestedUrls.push(url);
    if (url.startsWith("https://cdn.syndication.twimg.com/")) {
      return { ok: false, status: 404 };
    }

    return {
      ok: true,
      json: async () => ({
        tweet: {
          media: {
            videos: [
              {
                type: "video",
                thumbnail_url: "https://pbs.twimg.com/media/HZAh0mLW4AAoS8L.jpg",
                variants: [
                  {
                    url: "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29"
                  }
                ]
              }
            ]
          }
        }
      })
    };
  };

  const videos = await resolver.fetchXStatusVideoMedia("2130241083040747603", fakeFetch);
  assert.equal(requestedUrls.length, 2);
  assert.ok(requestedUrls[0].startsWith("https://cdn.syndication.twimg.com/tweet-result?id=2130241083040747603"));
  assert.equal(requestedUrls[1], "https://api.fxtwitter.com/status/2130241083040747603");
  assert.equal(videos.length, 1);
  assert.equal(videos[0].url, "https://video.twimg.com/amplify_video/2130239183557894145/pl/SSkFI36oyBdSPyI4.m3u8?tag=29");
});
