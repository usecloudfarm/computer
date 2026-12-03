import { BotFace } from "@/components/bot-face";

export type AvatarProps = {
  name: string;
  kind: "person" | "bot";
  image: string | null;
  /** Tailwind size class, e.g. `size-9`. */
  size?: string;
  /** Initials scale with the disc, so they move together. */
  text?: string;
  /** A bot face the person picked, rather than one hashed from the name. */
  shape?: number | null | undefined;
  colour?: number | null | undefined;
};

/**
 * Whoever a chat is with. Most chats have no picture, so the fallback is the
 * real case rather than the edge one — and the two kinds fall back
 * differently: a person gets initials on a tinted disc, a bot gets a shape of
 * its own with nothing behind it.
 */
export function Avatar({
  name,
  kind,
  image,
  size = "size-9",
  text = "text-xs",
  shape,
  colour,
}: AvatarProps) {
  // A bot's shape is its avatar: no disc behind it, and no `raised` shadow,
  // which would draw a rectangle around a transparent SVG.
  if (kind === "bot" && !image) {
    return <BotFace name={name} className={`${size} shrink-0`} shape={shape} colour={colour} />;
  }

  if (image) {
    return (
      // Plain <img>: these are arbitrary remote URLs, and next/image would
      // need every host declared in next.config.ts up front.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={image}
        alt=""
        className={`raised ${size} shrink-0 rounded-full object-cover`}
        loading="lazy"
      />
    );
  }

  return (
    <span
      aria-hidden
      style={{ backgroundColor: tint(name) }}
      className={`raised ${size} ${text} flex shrink-0 items-center justify-center rounded-full font-medium text-white`}
    >
      {initials(name)}
    </span>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? "").join("") || "?";
}

/**
 * Same name, same colour, every render and on both the server and the
 * client — so this is a hash of the name rather than anything random.
 * Fixed saturation and lightness keep white text legible on all of them.
 */
function tint(name: string) {
  let hash = 0;
  for (const character of name) {
    hash = (hash * 31 + character.codePointAt(0)!) % 360;
  }
  return `hsl(${hash} 42% 42%)`;
}
