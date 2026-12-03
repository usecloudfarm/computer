import { ChatGptIcon, ClaudeIcon, Moon02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { IconSvgElement } from "@hugeicons/react";
import type { ProviderId } from "@/lib/api";

/**
 * The provider's mark on its own tint.
 *
 * Hugeicons carries marks for ChatGPT and Claude but not Moonshot, so
 * Moonshot gets a crescent — apt for the name, and honest about being a
 * stand-in rather than their logo. Swap it for the real mark when there is
 * one to use.
 */
const MARKS: Record<ProviderId, { icon: IconSvgElement; colour: string; label: string }> = {
  openai: { icon: ChatGptIcon, colour: "#0DA37F", label: "OpenAI" },
  anthropic: { icon: ClaudeIcon, colour: "#D97757", label: "Anthropic" },
  moonshot: { icon: Moon02Icon, colour: "#7C7CF0", label: "Moonshot" },
};

/** The provider's name, kept beside its mark so the two cannot drift. */
export function providerLabel(provider: ProviderId) {
  return MARKS[provider].label;
}

export function ProviderIcon({
  provider,
  className = "size-10",
  glyph = 22,
}: {
  provider: ProviderId;
  className?: string;
  /** Pixel size of the mark inside the tile. */
  glyph?: number;
}) {
  const { icon, colour } = MARKS[provider];

  return (
    <span
      aria-hidden
      // The tint is mixed from the mark's own colour, so one value per
      // provider sets both and they cannot drift apart.
      style={{
        color: colour,
        backgroundColor: `color-mix(in srgb, ${colour} 16%, transparent)`,
      }}
      className={`${className} flex shrink-0 items-center justify-center rounded-xl`}
    >
      <HugeiconsIcon icon={icon} size={glyph} strokeWidth={1.8} />
    </span>
  );
}
