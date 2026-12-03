/**
 * Brand marks, drawn rather than fetched.
 *
 * Inline SVG, not an image URL: a logo pulled from a provider's CDN tells
 * them which of their users is looking at this page, costs a request before
 * the row can paint, and leaves a broken square when it fails. These are a
 * few hundred bytes each and render with the rest of the list.
 *
 * Shown on a white tile, which is how both of these are specified and how
 * every app catalog presents them — Gmail's envelope has white interior
 * strokes and Calendar's body is white, so neither reads on a dark surface.
 */

export function GmailMark({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} role="img" aria-label="Gmail">
      <path fill="#4caf50" d="M45,16.2l-5,2.75l-5,4.75L35,40h7c1.657,0,3-1.343,3-3V16.2z" />
      <path fill="#1e88e5" d="M3,16.2l3.614,1.71L13,23.7V40H6c-1.657,0-3-1.343-3-3V16.2z" />
      <polygon
        fill="#e53935"
        points="35,11.2 24,19.45 13,11.2 12,17 13,23.7 24,31.95 35,23.7 36,17"
      />
      <path
        fill="#c62828"
        d="M3,12.298V16.2l10,7.5V11.2l-3.124-2.341C9.132,8.301,8.228,8,7.298,8h0C4.924,8,3,9.924,3,12.298z"
      />
      <path
        fill="#fbc02d"
        d="M45,12.298V16.2l-10,7.5V11.2l3.124-2.341C38.868,8.301,39.772,8,40.702,8h0C43.076,8,45,9.924,45,12.298z"
      />
    </svg>
  );
}

export function GoogleCalendarMark({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} role="img" aria-label="Google Calendar">
      <rect width="22" height="22" x="13" y="13" fill="#fff" />
      <polygon
        fill="#1e88e5"
        points="25.68,20.92 26.688,22.36 28.272,21.208 28.272,29.56 30,29.56 30,18.616 28.56,18.616"
      />
      <path
        fill="#1e88e5"
        d="M22.943,23.745c0.625-0.574,1.013-1.37,1.013-2.249c0-1.747-1.533-3.168-3.417-3.168c-1.602,0-2.972,1.009-3.33,2.453l1.657,0.421c0.165-0.664,0.868-1.146,1.673-1.146c0.942,0.001,1.709,0.646,1.709,1.44c0,0.794-0.767,1.44-1.709,1.44h-0.997v1.728h0.997c1.09,0,1.993,0.751,1.993,1.64c0,0.904-0.894,1.64-1.993,1.64c-0.981,0-1.819-0.597-1.971-1.395l-1.6,0.401c0.237,1.593,1.75,2.797,3.571,2.797c2.05,0,3.72-1.511,3.72-3.368C24.26,25.315,23.744,24.371,22.943,23.745z"
      />
      <polygon fill="#fbc02d" points="34,42 14,42 13,38 14,34 34,34 35,38" />
      <polygon fill="#4caf50" points="38,35 42,34 42,14 38,13 34,14 34,34" />
      <path fill="#1e88e5" d="M34,14l1-4l-1-4H9c-1.657,0-3,1.343-3,3v25l4,1l4-1V14H34z" />
      <polygon fill="#e53935" points="34,34 34,42 42,34" />
      <path fill="#1565c0" d="M39,6h-5v8h8V9C42,7.343,40.657,6,39,6z" />
      <path fill="#1565c0" d="M9,42h5v-8H6v5C6,40.657,7.343,42,9,42z" />
    </svg>
  );
}

/** Firecrawl's mark is a flame; theirs is orange on black. */
export function FirecrawlMark({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Firecrawl">
      <path
        fill="#FF6B35"
        d="M12 1.5s1.2 3.2-.9 6c-1.6 2.1-3.6 2.8-4.8 5.1-1.5 2.9-.3 6.6 2.6 8.2-.9-1.7-.6-3.7.8-5 1-1 1.6-1.7 1.9-2.8.6 1 .5 2 .2 3 .9-.6 1.6-1.6 1.8-2.7 1.2 1.2 1.8 2.9 1.5 4.6-.2 1-.7 1.9-1.4 2.6 3.4-1 5.5-4.6 4.6-8-.5-2-1.9-3.3-3-4.9C13.8 5.5 13.4 3 12 1.5z"
      />
    </svg>
  );
}
