import type { CSSProperties, ReactNode } from "react";

/**
 * Bot avatars: a solid shape with two eyes, and nothing behind it. No disc,
 * no ring, no shadow — the shape is the avatar, so its silhouette is what
 * tells two bots apart at 36px, with colour as the second signal.
 *
 * Shape and colour are hashed from the name independently, so a bot keeps the
 * same face everywhere and two bots rarely collide on both at once.
 */

const EYE = "rgb(22 22 31 / 0.85)";

type Variation = {
  /** Drawn on a 32×32 canvas. */
  body: ReactNode;
  /** Where the eyes sit on that canvas, since every silhouette differs. */
  eyes: { y: number; dx: number; r: number };
};

export const SHAPE_COUNT = 8;

const VARIATIONS: Variation[] = [
  // Planet and its moon.
  {
    body: (
      <>
        <circle cx="14.5" cy="17.5" r="11.5" />
        <circle cx="28" cy="7.5" r="3.2" />
      </>
    ),
    eyes: { y: 16, dx: 3.4, r: 1.9 },
  },
  // Upright pill.
  {
    body: <rect x="6.5" y="2.5" width="19" height="27" rx="9.5" />,
    eyes: { y: 12, dx: 3.3, r: 1.9 },
  },
  // Triangle, rounded by stroking the path in its own colour.
  {
    body: (
      <path
        d="M16 8.5 L25.5 24.5 L6.5 24.5 Z"
        stroke="currentColor"
        strokeWidth="5.5"
        strokeLinejoin="round"
      />
    ),
    eyes: { y: 19, dx: 3.1, r: 1.8 },
  },
  // Arch: domed head, flat feet.
  {
    body: (
      <path d="M4 25.5V16a12 12 0 0 1 24 0v9.5a3.5 3.5 0 0 1-3.5 3.5h-17A3.5 3.5 0 0 1 4 25.5Z" />
    ),
    eyes: { y: 15, dx: 3.4, r: 1.9 },
  },
  // Scalloped bloom: one core with petals around it. The petal centres are
  // written out rather than computed — `Math.sin` is not required to agree to
  // the last bit between Node and the browser, and two renders of the same
  // flower that differ at the 15th decimal are a hydration mismatch.
  {
    body: (
      <>
        <circle cx="16" cy="16" r="8" />
        <circle cx="23.4" cy="16" r="5.4" />
        <circle cx="19.7" cy="22.41" r="5.4" />
        <circle cx="12.3" cy="22.41" r="5.4" />
        <circle cx="8.6" cy="16" r="5.4" />
        <circle cx="12.3" cy="9.59" r="5.4" />
        <circle cx="19.7" cy="9.59" r="5.4" />
      </>
    ),
    eyes: { y: 15, dx: 3.3, r: 1.9 },
  },
  // Rounded diamond — a squircle stood on its corner.
  {
    body: <rect x="6.5" y="6.5" width="19" height="19" rx="5.5" transform="rotate(45 16 16)" />,
    eyes: { y: 16, dx: 3.2, r: 1.8 },
  },
  // Squircle.
  {
    body: <rect x="3.5" y="3.5" width="25" height="25" rx="9" />,
    eyes: { y: 15, dx: 3.5, r: 1.9 },
  },
  // Hexagon. This slot used to hold an egg — an oval narrower at the crown,
  // which with two eyes under it reads as a human head rather than a device.
  // Every other silhouette here is flatly geometric, and this one now is too.
  {
    body: (
      <path
        d="M26.5 16 L21.25 25.09 L10.75 25.09 L5.5 16 L10.75 6.91 L21.25 6.91 Z"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinejoin="round"
      />
    ),
    eyes: { y: 15.5, dx: 3.4, r: 1.9 },
  },
];

export const COLOUR_COUNT = 8;

/*
 * Eight hues, each rendered two ways.
 *
 * One colour could not do both jobs. A face carries a glyph, where WCAG asks
 * only 3:1 and the gamut allows real chroma; a bubble carries body text in
 * white, where 4.5:1 is the floor and that floor is what drags a colour
 * towards grey. Making one value serve both meant every agent wore the
 * bubble's constraint on its face, which is why the set looked dull.
 *
 * So the hue is the agent's identity and the lightness follows the job:
 * `FACE` is the hue as bright as sRGB allows at L≈0.66, and `BUBBLE` is the
 * same hue at L≈0.53, where white text clears 4.5:1. Same index, same hue,
 * two renderings — computed in OKLCH so the eight read as evenly spaced
 * rather than evenly spaced in hex.
 */
const FACE = [
  "#6D86FF",
  "#069CE4",
  "#12A7A8",
  "#10AE65",
  "#73A40A",
  "#D37812",
  "#FC4447",
  "#D852D0",
];

/** The same hues, dark enough for white body text. Verified 4.96–5.89:1. */
const BUBBLE = [
  "#4654E8",
  "#0573AA",
  "#027C7D",
  "#048149",
  "#557909",
  "#9D580C",
  "#C90D23",
  "#AC20A6",
];

const COLOURS = FACE;

export function BotFace({
  name,
  className = "",
  shape,
  colour,
}: {
  name: string;
  className?: string;
  /** A face the person picked. Without one, the name decides. */
  shape?: number | null | undefined;
  colour?: number | null | undefined;
}) {
  /*
   * Two hashes of the same name, not one hash used twice. Both lists are
   * eight long, so deriving the second index from the first — `seed * k` —
   * maps each shape onto exactly one colour: 8 faces instead of 64, and two
   * bots that collide collide completely. Different FNV offsets keep them
   * independent.
   */
  const variation = VARIATIONS[(shape ?? hash(name, 0x811c9dc5)) % VARIATIONS.length]!;
  const fill = COLOURS[(colour ?? hash(name, 0x1000193)) % COLOURS.length]!;
  const { y, dx, r } = variation.eyes;

  /*
   * Negative delays, so each bot starts part-way into its own cycle rather
   * than at the top of it: a row of faces that all blink on the same frame
   * looks like a rendering fault, not a room full of robots. Derived from the
   * name so a bot's rhythm is its own and survives a re-render.
   */
  const timing = hash(name, 0x27d4eb2f);
  const style = {
    color: fill,
    "--blink-delay": `-${(timing % 600) / 100}s`,
    "--glance-delay": `-${(timing % 1100) / 100}s`,
  } as CSSProperties;

  return (
    <svg
      viewBox="0 0 32 32"
      role="img"
      aria-hidden
      className={`bot-face ${className}`}
      style={style}
      fill="currentColor"
    >
      {variation.body}
      {/* The pair moves together — eyes that glance independently look
          broken rather than curious. */}
      <g className="bot-eyes">
        <circle className="bot-eye" cx={16 - dx} cy={y} r={r} fill={EYE} />
        <circle className="bot-eye" cx={16 + dx} cy={y} r={r} fill={EYE} />
      </g>
    </svg>
  );
}

/** FNV-1a. Same name, same face, on the server and in the browser alike. */
function hash(name: string, offset: number) {
  let value = offset >>> 0;
  for (const character of name) {
    value = (Math.imul(value ^ character.codePointAt(0)!, 16777619) >>> 0) >>> 0;
  }
  return value;
}

/** Which of the eight an agent wears. Shared by both renderings. */
function indexFor(name: string, colour?: number | null) {
  return (colour ?? hash(name, 0x1000193)) % FACE.length;
}

/**
 * The same agent, dark enough to put white text on.
 *
 * Used for your own messages, which are drawn in the agent's colour: the
 * face's brightness is what makes a list of agents legible, and the very
 * thing that would make a bubble unreadable.
 */
export function botBubbleColour(name: string, colour?: number | null) {
  return BUBBLE[indexFor(name, colour)]!;
}

/**
 * The colour of a chat's face, for anything that should match it — the
 * bubbles in its thread, for one. Same inputs as the face itself, so the two
 * cannot disagree.
 */
export function botColour(name: string, colour?: number | null) {
  return FACE[indexFor(name, colour)]!;
}
