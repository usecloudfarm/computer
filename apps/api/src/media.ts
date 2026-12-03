import { extractText, getDocumentProxy } from "unpdf";
import { extensionOf, typeFor } from "./drive-mime.js";
import type { AgentConfig } from "./agent.js";

/**
 * Reading files that are not text.
 *
 * Three kinds, and the right answer differs for each:
 *
 *   - **Text** is just text.
 *   - **An image** is handed to the agent as an image. Pi lets a tool return
 *     image content, and the model on the other end has eyes — so describing
 *     a picture to it in words would be throwing away the thing it is best
 *     at. No second model, no summary, no loss.
 *   - **A PDF** cannot be returned that way: a tool result carries text and
 *     images only. So it is extracted to text — by a library first, and by
 *     a model only when the library finds nothing.
 *
 * That order matters. Most PDFs are text with a wrapper around it, and
 * pulling it out locally is free, instant and gives the same answer twice.
 * A scan has no text layer at all, and no extractor on earth will find one
 * — that is the case worth paying a model for, and the only one. Deciding
 * by what came back rather than by the file's name or metadata is what lets
 * one path serve both.
 *
 * The fallback talks to Anthropic directly rather than through Pi, because
 * Pi's message content has no document type — the capability exists at the
 * provider, below the abstraction.
 */

/** Anthropic takes PDFs up to 32MB; well under that is kinder to everyone. */
const MAX_PDF_BYTES = 10 * 1024 * 1024;
/** Images are re-encoded as base64, which costs a third more again. */
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** What a browser and Claude both call these. */
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export type MediaKind = "text" | "image" | "pdf" | "other";

export function kindOf(name: string): MediaKind {
  const type = typeFor(name);
  if (IMAGE_TYPES.has(type)) return "image";
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("text/") || type.startsWith("application/json")) return "text";
  if (type === "application/xml") return "text";
  // No extension at all is usually a README or a config file.
  return extensionOf(name) === "" ? "text" : "other";
}

/** Base64, in chunks: a 4MB file in one `String.fromCharCode` blows the stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let index = 0; index < bytes.length; index += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + CHUNK));
  }
  return btoa(binary);
}

/**
 * Whether these bytes really are the image the filename claims.
 *
 * This is not pedantry. An image block goes into the transcript and stays
 * there, and the provider validates it on *every* later request — so one
 * unreadable picture does not fail one turn, it fails the conversation,
 * permanently, with `400 Could not process image`. The chat accepts
 * messages and never answers again, and nothing in the transcript says
 * why.
 *
 * Magic numbers, because that is what the decoder on the other end will
 * look at too. Cheap, and it only has to catch the file that is not what
 * it says it is.
 */
export function looksLikeImage(bytes: Uint8Array): boolean {
  const starts = (...signature: number[]) =>
    signature.length <= bytes.length && signature.every((byte, index) => bytes[index] === byte);

  return (
    // PNG
    starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) ||
    // JPEG
    starts(0xff, 0xd8, 0xff) ||
    // GIF87a / GIF89a
    starts(0x47, 0x49, 0x46, 0x38) ||
    // RIFF….WEBP
    (starts(0x52, 0x49, 0x46, 0x46) &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50)
  );
}

export type MediaLimit = { error: string };

export function checkSize(kind: MediaKind, bytes: number): MediaLimit | null {
  if (kind === "image" && bytes > MAX_IMAGE_BYTES) {
    return { error: `That image is ${Math.round(bytes / 1024 / 1024)}MB; the limit is 4MB.` };
  }
  if (kind === "pdf" && bytes > MAX_PDF_BYTES) {
    return { error: `That PDF is ${Math.round(bytes / 1024 / 1024)}MB; the limit is 10MB.` };
  }
  return null;
}

/**
 * How much text per page counts as "this PDF has a text layer".
 *
 * A scanned page usually extracts to nothing, or to a few stray characters
 * from a header stamped in afterwards. A real page of prose is hundreds.
 * Eighty is comfortably between the two, and the cost of guessing wrong is
 * only that a nearly-empty PDF takes the slow path.
 */
const TEXT_PER_PAGE = 80;

export type Extracted = { text: string; pages: number } | { empty: true } | { error: string };

/**
 * Pull the text out of a PDF locally.
 *
 * `unpdf` is Mozilla's PDF.js built for environments without a filesystem
 * or a canvas, which is exactly what a Worker is. PDF.js takes ownership of
 * the bytes it is given, so the document proxy is made once and used once.
 */
export async function extractPdf(bytes: Uint8Array): Promise<Extracted> {
  try {
    const pdf = await getDocumentProxy(bytes, {
      // A single declared image should not be able to claim gigabytes.
      maxImageSize: 16_777_216,
    });
    // `mergePages` makes `text` one string rather than one per page.
    const { totalPages, text } = await extractText(pdf, { mergePages: true });
    const trimmed = text.replaceAll(/\s+/g, " ").trim();

    return trimmed.length >= Math.max(totalPages, 1) * TEXT_PER_PAGE
      ? { text: text.trim(), pages: totalPages }
      : { empty: true };
  } catch (error) {
    // A malformed or encrypted PDF is a reason to try the model, not to fail.
    return { error: error instanceof Error ? error.message : "The PDF could not be parsed." };
  }
}

type AnthropicContent =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } };

/**
 * Ask a model about a document or an image, and get prose back.
 *
 * Used for PDFs on every read, and for either kind when the agent wants an
 * answer rather than the whole file — a 60-page contract costs far less to
 * ask one question of than to read end to end.
 */
export async function askModel(
  config: AgentConfig,
  file: { name: string; kind: MediaKind; data: string },
  question: string,
): Promise<{ text: string } | { error: string }> {
  const media: AnthropicContent =
    file.kind === "pdf"
      ? {
          type: "document",
          source: { type: "base64", media_type: "application/pdf", data: file.data },
        }
      : {
          type: "image",
          source: { type: "base64", media_type: typeFor(file.name), data: file.data },
        };

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 8192,
        messages: [{ role: "user", content: [media, { type: "text", text: question }] }],
      }),
    });

    const payload = (await response.json().catch(() => null)) as {
      content?: { type?: string; text?: string }[];
      error?: { message?: string };
    } | null;

    if (!response.ok) {
      return { error: payload?.error?.message ?? `The model answered ${response.status}.` };
    }

    const text = (payload?.content ?? [])
      .filter((part) => part.type === "text")
      .map((part) => part.text ?? "")
      .join("")
      .trim();

    return text ? { text } : { error: "The model returned nothing for that file." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not reach the model." };
  }
}

/** What a PDF read asks for: the document, as faithfully as prose allows. */
export const TRANSCRIBE = [
  "Transcribe this document to Markdown, in reading order and in full.",
  "",
  "Keep headings as headings, tables as Markdown tables, and lists as lists.",
  "Where a page is a scan or a photograph, read the text in it. Describe a",
  "figure or chart in one line, in square brackets, rather than skipping it.",
  "Do not summarise, do not comment, and do not add anything that is not in",
  "the document.",
].join("\n");
