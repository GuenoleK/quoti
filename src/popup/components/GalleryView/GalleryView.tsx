import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, ExternalLink, FileText, Film, Grid2X2, Image, List, Play, Search, Trash2, X } from "lucide-react";
import type { ExtractedPost, PostMedia } from "../../../shared/types/post.types";
import {
  createGallerySearchText,
  readGalleryLayoutMode,
  writeGalleryLayoutMode,
  type GalleryCard,
  type GalleryLayoutMode
} from "../../gallery-storage";
import "./GalleryView.css";

type GalleryViewProps = {
  cards: GalleryCard[];
  isLoading: boolean;
  notice: string;
  query: string;
  selectedIds: Set<string>;
  undoCount: number;
  onBack: () => void;
  onClearSelection: () => void;
  onDeleteSelected: () => void;
  onOpenCard: (card: GalleryCard) => void;
  onQueryChange: (query: string) => void;
  onSelectAll: (cardIds: string[]) => void;
  onToggleSelection: (cardId: string) => void;
  onUndoDelete: () => void;
};

type GalleryFilter = "all" | "images" | "videos" | "text";

const pageSize = 18;

const galleryFilters: Array<{ label: string; value: GalleryFilter }> = [
  { label: "All", value: "all" },
  { label: "Images", value: "images" },
  { label: "Videos", value: "videos" },
  { label: "Text", value: "text" }
];

export function GalleryView({
  cards,
  isLoading,
  notice,
  onBack,
  onClearSelection,
  onDeleteSelected,
  onOpenCard,
  onQueryChange,
  onSelectAll,
  onToggleSelection,
  onUndoDelete,
  query,
  selectedIds,
  undoCount
}: GalleryViewProps) {
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const filtersContainerRef = useRef<HTMLDivElement>(null);
  const filterTabRefs = useRef<Partial<Record<GalleryFilter, HTMLButtonElement | null>>>({});
  const [activeFilter, setActiveFilter] = useState<GalleryFilter>("all");
  const [layoutMode, setLayoutMode] = useState<GalleryLayoutMode>("grid");
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const [isScrolled, setIsScrolled] = useState(false);
  const [indicatorBounds, setIndicatorBounds] = useState<{ left: number; width: number } | null>(null);

  const queryMatchedCards = useMemo(() => filterCardsByQuery(cards, query), [cards, query]);
  const filterCounts = useMemo<Record<GalleryFilter, number>>(
    () => ({
      all: queryMatchedCards.length,
      images: queryMatchedCards.filter((card) => matchesGalleryFilter(card.post, "images")).length,
      videos: queryMatchedCards.filter((card) => matchesGalleryFilter(card.post, "videos")).length,
      text: queryMatchedCards.filter((card) => matchesGalleryFilter(card.post, "text")).length
    }),
    [queryMatchedCards]
  );
  const filteredCards = useMemo(
    () => queryMatchedCards.filter((card) => matchesGalleryFilter(card.post, activeFilter)),
    [activeFilter, queryMatchedCards]
  );
  const visibleCards = filteredCards.slice(0, visibleCount);
  const hasMore = visibleCount < filteredCards.length;
  const selectedCount = selectedIds.size;
  const isSelectionMode = selectedCount > 0;
  const allVisibleSelected = filteredCards.length > 0 && filteredCards.every((card) => selectedIds.has(card.id));

  useEffect(() => {
    let cancelled = false;

    void readGalleryLayoutMode().then((mode) => {
      if (!cancelled) {
        setLayoutMode(mode);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setVisibleCount(pageSize);
  }, [activeFilter, cards, layoutMode, query]);

  const measureIndicator = useCallback(() => {
    const activeTab = filterTabRefs.current[activeFilter];

    if (!activeTab) {
      return;
    }

    setIndicatorBounds({
      left: activeTab.offsetLeft,
      width: activeTab.offsetWidth
    });
  }, [activeFilter]);

  useLayoutEffect(() => {
    measureIndicator();
  }, [measureIndicator, filterCounts]);

  useEffect(() => {
    const container = filtersContainerRef.current;

    if (!container || typeof ResizeObserver === "undefined") {
      return;
    }

    const resizeObserver = new ResizeObserver(() => measureIndicator());
    resizeObserver.observe(container);

    return () => resizeObserver.disconnect();
  }, [measureIndicator]);

  useEffect(() => {
    const loadMoreNode = loadMoreRef.current;
    const scrollRoot = scrollContainerRef.current;

    if (!loadMoreNode || !hasMore) {
      return;
    }

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((count) => Math.min(count + pageSize, filteredCards.length));
        }
      },
      { root: scrollRoot }
    );

    intersectionObserver.observe(loadMoreNode);

    return () => intersectionObserver.disconnect();
  }, [filteredCards.length, hasMore]);

  const updateLayoutMode = (mode: GalleryLayoutMode) => {
    setLayoutMode(mode);
    void writeGalleryLayoutMode(mode);
  };

  const handleScroll = () => {
    const scrollTop = scrollContainerRef.current?.scrollTop ?? 0;
    setIsScrolled(scrollTop > 8);
  };

  return (
    <section className="gallery-view" aria-label="Quoti Library">
      <div className={`gallery-view__top-fade${isScrolled ? " gallery-view__top-fade--visible" : ""}`} aria-hidden="true" />

      <header className="gallery-view__header">
        <button className="gallery-view__circle-button" onClick={onBack} type="button" title="Back" aria-label="Back">
          <ArrowLeft size={18} aria-hidden="true" />
        </button>

        <h1 className="gallery-view__title">Library</h1>

        {isSelectionMode ? (
          <button
            className="gallery-view__selection-cancel"
            onClick={onClearSelection}
            type="button"
            title="Clear selection"
            aria-label="Clear selection"
          >
            <X size={15} aria-hidden="true" />
            <span>{selectedCount}</span>
          </button>
        ) : (
          <button
            className="gallery-view__circle-button"
            onClick={() => updateLayoutMode(layoutMode === "grid" ? "list" : "grid")}
            type="button"
            title={layoutMode === "grid" ? "Show as list" : "Show as grid"}
            aria-label={layoutMode === "grid" ? "Show as list" : "Show as grid"}
          >
            {layoutMode === "grid" ? <List size={18} aria-hidden="true" /> : <Grid2X2 size={18} aria-hidden="true" />}
          </button>
        )}
      </header>

      <div className="gallery-view__scroll" ref={scrollContainerRef} onScroll={handleScroll}>
        <div className="gallery-view__filters" ref={filtersContainerRef} role="tablist" aria-label="Filter library">
          {indicatorBounds ? (
            <span
              className="gallery-view__filter-indicator"
              style={{
                transform: `translateX(${indicatorBounds.left}px)`,
                width: `${indicatorBounds.width}px`
              }}
              aria-hidden="true"
            />
          ) : null}

          {galleryFilters.map((filter) => {
            const isActive = activeFilter === filter.value;

            return (
              <button
                aria-selected={isActive}
                className={`gallery-view__filter${isActive ? " gallery-view__filter--active" : ""}`}
                key={filter.value}
                onClick={() => setActiveFilter(filter.value)}
                ref={(node) => {
                  filterTabRefs.current[filter.value] = node;
                }}
                role="tab"
                type="button"
              >
                <span>{filter.label}</span>
                {isActive ? <span className="gallery-view__filter-count">{filterCounts[filter.value]}</span> : null}
              </button>
            );
          })}
        </div>

        {notice ? <p className="gallery-view__notice">{notice}</p> : null}

        {isLoading ? (
          <GalleryEmptyState title="Loading" message="Reading saved cards from this browser." />
        ) : visibleCards.length > 0 ? (
          <>
            <div className={`gallery-view__cards gallery-view__cards--${layoutMode}`}>
              {visibleCards.map((card) => (
                <GalleryCardItem
                  card={card}
                  key={card.id}
                  layoutMode={layoutMode}
                  onOpen={() => onOpenCard(card)}
                  onToggleSelection={() => onToggleSelection(card.id)}
                  selected={selectedIds.has(card.id)}
                  selectionMode={isSelectionMode}
                />
              ))}
            </div>
            <div className="gallery-view__sentinel" ref={loadMoreRef} aria-hidden="true" />
            {hasMore ? (
              <button
                className="gallery-view__load-more"
                onClick={() => setVisibleCount((count) => Math.min(count + pageSize, filteredCards.length))}
                type="button"
              >
                Load more
              </button>
            ) : null}
          </>
        ) : (
          <GalleryEmptyState
            title={cards.length > 0 ? "No results" : "No cards"}
            message={cards.length > 0 ? "Try another search or filter." : "Captured posts will appear here automatically."}
          />
        )}
      </div>

      <div className="gallery-view__bottom-fade" aria-hidden="true" />

      {undoCount > 0 && !isSelectionMode ? (
        <div className="gallery-view__undo-toast" role="status" aria-live="polite">
          <span className="gallery-view__undo-text">
            {undoCount} {undoCount === 1 ? "card deleted" : "cards deleted"}
          </span>
          <button className="gallery-view__undo-button" onClick={onUndoDelete} type="button">
            Undo
          </button>
        </div>
      ) : null}

      {isSelectionMode ? (
        <div className="gallery-view__selection-sheet" aria-live="polite">
          <span className="gallery-view__selection-count">{selectedCount} selected</span>
          {!allVisibleSelected && filteredCards.length > 0 ? (
            <button className="gallery-view__select-all-button" onClick={() => onSelectAll(filteredCards.map((card) => card.id))} type="button">
              Select all
            </button>
          ) : null}
          <button className="gallery-view__danger-button" onClick={onDeleteSelected} type="button">
            <Trash2 size={16} aria-hidden="true" />
            <span>Delete</span>
          </button>
        </div>
      ) : (
        <div className="gallery-view__search-dock">
          <label className="gallery-view__search">
            <Search size={18} aria-hidden="true" />
            <input
              className="gallery-view__search-input"
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="Search text or URL"
              type="search"
              value={query}
            />
            {query ? (
              <button className="gallery-view__search-clear" onClick={() => onQueryChange("")} type="button" aria-label="Clear search">
                <X size={15} aria-hidden="true" />
              </button>
            ) : null}
          </label>
        </div>
      )}
    </section>
  );
}

function GalleryCardItem({
  card,
  layoutMode,
  onOpen,
  onToggleSelection,
  selected,
  selectionMode
}: {
  card: GalleryCard;
  layoutMode: GalleryLayoutMode;
  onOpen: () => void;
  onToggleSelection: () => void;
  selected: boolean;
  selectionMode: boolean;
}) {
  const post = card.post;
  const media = getPrimaryMedia(post);
  const mediaPreviewUrl = getMediaPreviewUrl(media);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [mediaPreviewUrl]);

  const hasImage = hasImageMedia(post);
  const hasVideo = hasVideoMedia(post);
  const showImage = Boolean(mediaPreviewUrl) && !imageFailed;
  const sourceHost = getSourceHost(post.sourceUrl);
  const cardClassName = [
    "gallery-card",
    `gallery-card--${layoutMode}`,
    selected ? "gallery-card--selected" : "",
    selectionMode ? "gallery-card--selection-mode" : ""
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article className={cardClassName}>
      {layoutMode === "grid" ? (
        <button
          className="gallery-card__selector"
          onClick={onToggleSelection}
          type="button"
          title={selected ? "Remove from selection" : "Select card"}
          aria-label={selected ? "Remove from selection" : "Select card"}
          aria-pressed={selected}
        >
          <span className="gallery-card__check" aria-hidden="true">
            {selected ? <Check size={13} strokeWidth={2.5} aria-hidden="true" /> : null}
          </span>
        </button>
      ) : null}

      <button className="gallery-card__open" onClick={selectionMode ? onToggleSelection : onOpen} type="button">
        <span className="gallery-card__media" data-media-state={hasVideo ? "video" : hasImage ? "image" : "text"}>
          {showImage ? (
            <img
              className="gallery-card__image"
              crossOrigin="anonymous"
              decoding="async"
              loading="lazy"
              referrerPolicy="no-referrer"
              src={mediaPreviewUrl}
              alt=""
              onError={() => setImageFailed(true)}
            />
          ) : (
            <span className="gallery-card__fallback">
              <span className="gallery-card__fallback-icon" aria-hidden="true">
                {hasVideo ? <Film size={layoutMode === "grid" ? 24 : 22} /> : hasImage ? <Image size={layoutMode === "grid" ? 24 : 22} /> : <FileText size={layoutMode === "grid" ? 24 : 22} />}
              </span>
              <span className="gallery-card__fallback-copy">
                <span className="gallery-card__fallback-author">{getAuthorLabel(post)}</span>
                <span className="gallery-card__fallback-text">{getPostExcerpt(post)}</span>
              </span>
            </span>
          )}
          {hasVideo ? (
            <span className="gallery-card__video-badge" aria-label="Video card">
              <Play size={11} fill="currentColor" aria-hidden="true" />
            </span>
          ) : null}
        </span>

        {layoutMode === "list" ? (
          <>
            <span className="gallery-card__body">
              <span className="gallery-card__meta">
                <span className="gallery-card__author">{getAuthorLabel(post)}</span>
                <span className="gallery-card__date">{formatGalleryDate(card.updatedAt)}</span>
              </span>
              <span className="gallery-card__excerpt">{getPostExcerpt(post)}</span>
              <span className="gallery-card__source">
                {sourceHost ? <ExternalLink size={11} aria-hidden="true" /> : null}
                <span>{sourceHost ?? "Local capture"}</span>
              </span>
            </span>

            <span
              className={`gallery-card__list-selector${selected ? " gallery-card__list-selector--selected" : ""}`}
              onClick={(event) => {
                event.stopPropagation();
                onToggleSelection();
              }}
              role="checkbox"
              aria-checked={selected}
              aria-label={selected ? "Remove from selection" : "Select card"}
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  event.stopPropagation();
                  onToggleSelection();
                }
              }}
            >
              {selected ? <Check size={13} strokeWidth={2.5} aria-hidden="true" /> : null}
            </span>
          </>
        ) : null}
      </button>
    </article>
  );
}

function GalleryEmptyState({ message, title }: { message: string; title: string }) {
  return (
    <div className="gallery-view__empty">
      <h2 className="gallery-view__empty-title">{title}</h2>
      <p className="gallery-view__empty-message">{message}</p>
    </div>
  );
}

function filterCardsByQuery(cards: GalleryCard[], query: string): GalleryCard[] {
  const tokens = query
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return cards;
  }

  return cards.filter((card) => {
    const searchText = card.searchText || createGallerySearchText(card.post);

    return tokens.every((token) => searchText.includes(token));
  });
}

function matchesGalleryFilter(post: ExtractedPost, filter: GalleryFilter): boolean {
  if (filter === "images") {
    return hasImageMedia(post);
  }

  if (filter === "videos") {
    return hasVideoMedia(post);
  }

  if (filter === "text") {
    return !hasAnyMedia(post);
  }

  return true;
}

function getAuthorLabel(post: ExtractedPost): string {
  return post.authorName.trim() || post.authorHandle.trim() || "Unknown author";
}

function getPostExcerpt(post: ExtractedPost): string {
  return post.content.trim() || post.relatedPost?.content.trim() || "Media post";
}

function getSourceHost(sourceUrl: string | undefined): string | undefined {
  if (!sourceUrl) {
    return undefined;
  }

  try {
    const url = new URL(sourceUrl);

    return url.hostname.replace(/^www\./, "");
  } catch {
    return sourceUrl;
  }
}

function getPrimaryMedia(post: ExtractedPost): PostMedia | undefined {
  const media = getAllPostMedia(post);

  return media.find((item) => item.type === "video") ?? media.find((item) => item.type === "image");
}

function getAllPostMedia(post: ExtractedPost): PostMedia[] {
  return [...post.media, ...(post.relatedPost?.media ?? [])];
}

function hasAnyMedia(post: ExtractedPost): boolean {
  return getAllPostMedia(post).length > 0;
}

function hasImageMedia(post: ExtractedPost): boolean {
  return getAllPostMedia(post).some((item) => item.type === "image");
}

function hasVideoMedia(post: ExtractedPost): boolean {
  return getAllPostMedia(post).some((item) => item.type === "video");
}

function getMediaPreviewUrl(media: PostMedia | undefined): string | undefined {
  if (!media) {
    return undefined;
  }

  return media.type === "image" ? media.url : media.posterUrl;
}

function formatGalleryDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short"
  }).format(date);
}
