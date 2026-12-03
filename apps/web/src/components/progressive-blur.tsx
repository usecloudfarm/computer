/**
 * A blur that ramps instead of switching on at a line.
 *
 * One `backdrop-filter` has a hard edge: text is sharp, then abruptly frosted,
 * and the edge reads as a border you did not draw. Stacking layers, each
 * blurring more than the last and masked to a band nearer the top, makes the
 * blur build gradually — so the thread fades out under the bar rather than
 * hitting a seam.
 *
 * The tint rides on top of the blur because blurred text is still legible
 * text; the bar needs its own contrast to sit on.
 */
const LAYERS = [
  { blur: 1, stop: "87.5%", fade: "100%" },
  { blur: 2, stop: "75%", fade: "87.5%" },
  { blur: 4, stop: "50%", fade: "75%" },
  { blur: 10, stop: "25%", fade: "50%" },
];

export function ProgressiveBlur({
  className = "",
  /** Which edge the blur is strongest at, and fades away from. */
  from = "top",
}: {
  className?: string;
  from?: "top" | "bottom";
}) {
  const away = from === "top" ? "bottom" : "top";

  return (
    <div aria-hidden className={`pointer-events-none absolute inset-0 ${className}`}>
      {LAYERS.map(({ blur, stop, fade }) => {
        const mask = `linear-gradient(to ${away}, #000 0%, #000 ${stop}, transparent ${fade})`;
        return (
          <div
            key={blur}
            className="absolute inset-0"
            style={{
              backdropFilter: `blur(${blur}px)`,
              WebkitBackdropFilter: `blur(${blur}px)`,
              maskImage: mask,
              WebkitMaskImage: mask,
            }}
          />
        );
      })}
      <div
        className="absolute inset-0"
        style={{
          background: `linear-gradient(to ${away}, color-mix(in srgb, var(--card) 88%, transparent) 0%, color-mix(in srgb, var(--card) 55%, transparent) 55%, transparent 100%)`,
        }}
      />
    </div>
  );
}
