import { describe, expect, it } from "vitest";
import { looksLikeImage } from "./media.js";

/**
 * The check that keeps a bad file from ending a conversation.
 *
 * An image block stays in the transcript and the provider revalidates it on
 * every later request, so an unreadable one does not fail a turn — it fails
 * every turn after it, with `400 Could not process image`.
 */
describe("looksLikeImage", () => {
  it("accepts a PNG", () => {
    expect(
      looksLikeImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])),
    ).toBe(true);
  });

  it("accepts a JPEG", () => {
    expect(looksLikeImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe(true);
  });

  it("accepts a GIF", () => {
    expect(looksLikeImage(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe(true);
  });

  it("accepts a WEBP, which needs the tag after the RIFF header", () => {
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    expect(looksLikeImage(webp)).toBe(true);
  });

  it("rejects a RIFF that is not a WEBP", () => {
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
    expect(looksLikeImage(wav)).toBe(false);
  });

  it("rejects the mangled PNG a text-decoded download produces", () => {
    // U+FFFD where the 0x89 should be: exactly what came back through a
    // transport that read the body as text.
    expect(looksLikeImage(new Uint8Array([0xef, 0xbf, 0xbd, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe(
      false,
    );
  });

  it("rejects HTML, which is what a failed download usually saves", () => {
    expect(looksLikeImage(new TextEncoder().encode("<!doctype html><html>"))).toBe(false);
  });

  it("rejects an empty file without reading past the end", () => {
    expect(looksLikeImage(new Uint8Array())).toBe(false);
    expect(looksLikeImage(new Uint8Array([0x89]))).toBe(false);
  });
});
