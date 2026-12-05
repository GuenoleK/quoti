import "./CardCarouselToggle.css";

type CardCarouselToggleProps = {
  slideCount: number;
  value: boolean;
  onChange: (enabled: boolean) => void;
};

export function CardCarouselToggle({ slideCount, value, onChange }: CardCarouselToggleProps) {
  return (
    <div
      className="card-carousel-toggle"
      data-card-carousel-value={value ? "carousel" : "single"}
      aria-label="Long post layout"
    >
      <span className="card-carousel-toggle__indicator" aria-hidden="true" />
      <button
        aria-pressed={!value}
        className={`card-carousel-toggle__button${!value ? " card-carousel-toggle__button--active" : ""}`}
        onClick={() => onChange(false)}
        type="button"
      >
        Single card
      </button>
      <button
        aria-pressed={value}
        className={`card-carousel-toggle__button${value ? " card-carousel-toggle__button--active" : ""}`}
        onClick={() => onChange(true)}
        type="button"
      >
        Carousel ({slideCount})
      </button>
    </div>
  );
}
