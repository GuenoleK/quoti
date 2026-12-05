import "./CardRelatedToggle.css";

type CardRelatedToggleProps = {
  value: boolean;
  onChange: (showQuote: boolean) => void;
};

export function CardRelatedToggle({ value, onChange }: CardRelatedToggleProps) {
  return (
    <div className="card-related-toggle" data-card-related-value={value ? "with-quote" : "main-only"} aria-label="Quoted post visibility">
      <span className="card-related-toggle__indicator" aria-hidden="true" />
      <button
        aria-pressed={!value}
        className={`card-related-toggle__button${!value ? " card-related-toggle__button--active" : ""}`}
        onClick={() => onChange(false)}
        type="button"
      >
        Main only
      </button>
      <button
        aria-pressed={value}
        className={`card-related-toggle__button${value ? " card-related-toggle__button--active" : ""}`}
        onClick={() => onChange(true)}
        type="button"
      >
        With quote
      </button>
    </div>
  );
}
