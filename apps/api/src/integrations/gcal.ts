import { googleApi, schema, str, truncate, type NativeTool } from "./native.js";
import type { ConnectedServer } from "./store.js";

/**
 * Google Calendar, spoken directly to the REST API.
 *
 * Same reasoning as Gmail (see gmail.ts): Google's hosted Calendar MCP
 * server needs a second service enabled, rejects OAuth clients that are not
 * flagged as AI agents, and puts anything destructive behind a form
 * elicitation an unattended agent cannot answer. The v3 REST API is already
 * enabled for anyone who finished consent, and the `calendar` scope we hold
 * covers everything below.
 *
 * One deliberate omission and one deliberate default:
 *
 *   - There is no delete tool. An agent removing something from somebody's
 *     calendar is a silent, outward-facing act — other attendees see it —
 *     and nothing here needs it.
 *   - Creating or changing an event sends no invitations (`sendUpdates:
 *     none`). Writing to your own calendar should not quietly email five
 *     other people; the person can send invitations from Calendar once they
 *     have looked at it.
 */

const API = "https://www.googleapis.com/calendar/v3";

export const GCAL_TOOLS: NativeTool[] = [
  {
    name: "gcal_list_calendars",
    description:
      "List the calendars on this account, with their ids. `primary` is the person's own. Use this when a request names a calendar other than their main one.",
    input: schema({}),
  },
  {
    name: "gcal_list_events",
    description:
      "List events in a time range, soonest first. Defaults to the primary calendar and the next seven days. `query` does a free-text search over titles, descriptions, locations and attendees. This is the tool for 'what's on today', 'am I free', and 'when did I meet X'.",
    input: schema({
      calendarId: str("Calendar id. Default `primary`."),
      timeMin: str("ISO 8601 start, e.g. 2026-11-29T00:00:00Z. Default now."),
      timeMax: str("ISO 8601 end. Default seven days after timeMin."),
      query: str("Optional free-text search."),
      limit: { type: "number", description: "How many events, 1–50. Default 20." },
    }),
  },
  {
    name: "gcal_get_event",
    description:
      "Read one event in full: description, location, attendees and their responses, and conferencing links. Take `eventId` from gcal_list_events.",
    input: schema(
      {
        eventId: str("The event id from a listing."),
        calendarId: str("Calendar id. Default `primary`."),
      },
      ["eventId"],
    ),
  },
  {
    name: "gcal_find_free_time",
    description:
      "Find when the person is busy in a range, so you can propose a time that is not. Returns busy blocks, not free ones — anything outside them is free. Check this before suggesting a meeting slot.",
    input: schema(
      {
        timeMin: str("ISO 8601 start of the range to examine."),
        timeMax: str("ISO 8601 end of the range."),
        calendarId: str("Calendar id. Default `primary`."),
      },
      ["timeMin", "timeMax"],
    ),
  },
  {
    name: "gcal_create_event",
    description:
      "Put an event on the calendar. Times are ISO 8601 and must include an offset or Z. Attendees are recorded but NOT invited — no email goes out — so tell the person to send invitations themselves if they want them. Check gcal_find_free_time first rather than booking over something.",
    input: schema(
      {
        summary: str("The title."),
        start: str("ISO 8601 start, e.g. 2026-12-01T15:00:00Z."),
        end: str("ISO 8601 end."),
        description: str("Optional longer description."),
        location: str("Optional location."),
        attendees: str("Optional email addresses, comma separated. They are not emailed."),
        calendarId: str("Calendar id. Default `primary`."),
      },
      ["summary", "start", "end"],
    ),
  },
  {
    name: "gcal_update_event",
    description:
      "Change an existing event. Only the fields you pass are touched; everything else is left alone. As with creating, nobody is emailed about the change.",
    input: schema(
      {
        eventId: str("The event to change."),
        summary: str("New title."),
        start: str("New ISO 8601 start."),
        end: str("New ISO 8601 end."),
        description: str("New description."),
        location: str("New location."),
        calendarId: str("Calendar id. Default `primary`."),
      },
      ["eventId"],
    ),
  },
];

type When = { dateTime?: string; date?: string; timeZone?: string };
type Attendee = { email?: string; responseStatus?: string; organizer?: boolean };
type Event = {
  id?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: When;
  end?: When;
  attendees?: Attendee[];
  hangoutLink?: string;
  htmlLink?: string;
  status?: string;
};

/** An all-day event has `date`; a timed one has `dateTime`. */
function when(value: When | undefined): string {
  if (!value) return "unknown";
  if (value.date) return `${value.date} (all day)`;
  return value.dateTime ?? "unknown";
}

function line(event: Event): string {
  return [
    `${event.summary ?? "(no title)"}`,
    `  ${when(event.start)} → ${when(event.end)}`,
    event.location ? `  at ${event.location}` : "",
    event.attendees?.length ? `  ${event.attendees.length} attendees` : "",
    `  eventId: ${event.id ?? "?"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

const calendarOf = (args: Record<string, unknown>) =>
  encodeURIComponent(String(args.calendarId ?? "primary"));

export async function callGcal(
  server: ConnectedServer,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  switch (name) {
    case "gcal_list_calendars": {
      const found = (await googleApi(server, `${API}/users/me/calendarList`)) as {
        items?: { id?: string; summary?: string; primary?: boolean }[];
      };
      const items = found.items ?? [];
      if (items.length === 0) return "No calendars.";
      return items
        .map((one) => `${one.summary ?? one.id}  (${one.id}${one.primary ? ", primary" : ""})`)
        .join("\n");
    }

    case "gcal_list_events": {
      const timeMin = String(args.timeMin ?? new Date().toISOString());
      const timeMax = String(
        args.timeMax ?? new Date(Date.parse(timeMin) + 7 * 86_400_000).toISOString(),
      );
      const limit = Math.min(Math.max(Number(args.limit ?? 20) || 20, 1), 50);

      const url = new URL(`${API}/calendars/${calendarOf(args)}/events`);
      url.searchParams.set("timeMin", timeMin);
      url.searchParams.set("timeMax", timeMax);
      url.searchParams.set("maxResults", String(limit));
      // Expand recurring events into their occurrences, which is what
      // "what's on this week" means; ordering needs it too.
      url.searchParams.set("singleEvents", "true");
      url.searchParams.set("orderBy", "startTime");
      if (args.query) url.searchParams.set("q", String(args.query));

      const found = (await googleApi(server, url.toString())) as { items?: Event[] };
      const items = (found.items ?? []).filter((one) => one.status !== "cancelled");
      if (items.length === 0) return `Nothing between ${timeMin} and ${timeMax}.`;
      return items.map(line).join("\n\n");
    }

    case "gcal_get_event": {
      const eventId = String(args.eventId ?? "").trim();
      if (!eventId) throw new Error("An `eventId` is required.");

      const event = (await googleApi(
        server,
        `${API}/calendars/${calendarOf(args)}/events/${encodeURIComponent(eventId)}`,
      )) as Event;

      return [
        event.summary ?? "(no title)",
        `${when(event.start)} → ${when(event.end)}`,
        event.location ? `Location: ${event.location}` : "",
        event.hangoutLink ? `Call: ${event.hangoutLink}` : "",
        event.attendees?.length
          ? `Attendees:\n${event.attendees
              .map(
                (one) =>
                  `  ${one.email ?? "?"} — ${one.responseStatus ?? "no reply"}${one.organizer ? " (organiser)" : ""}`,
              )
              .join("\n")}`
          : "",
        event.description ? `\n${truncate(event.description)}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    }

    case "gcal_find_free_time": {
      const timeMin = String(args.timeMin ?? "").trim();
      const timeMax = String(args.timeMax ?? "").trim();
      if (!timeMin || !timeMax) throw new Error("`timeMin` and `timeMax` are required.");

      const id = String(args.calendarId ?? "primary");
      const found = (await googleApi(server, `${API}/freeBusy`, {
        method: "POST",
        body: { timeMin, timeMax, items: [{ id }] },
      })) as { calendars?: Record<string, { busy?: { start: string; end: string }[] }> };

      const busy = found.calendars?.[id]?.busy ?? [];
      if (busy.length === 0) return `Free for the whole of ${timeMin} → ${timeMax}.`;
      return [
        `Busy between ${timeMin} and ${timeMax}:`,
        ...busy.map((block) => `  ${block.start} → ${block.end}`),
        "Anything outside those blocks is free.",
      ].join("\n");
    }

    case "gcal_create_event": {
      const summary = String(args.summary ?? "").trim();
      const start = String(args.start ?? "").trim();
      const end = String(args.end ?? "").trim();
      if (!summary || !start || !end) throw new Error("`summary`, `start` and `end` are required.");

      const attendees = String(args.attendees ?? "")
        .split(",")
        .map((one) => one.trim())
        .filter(Boolean)
        .map((email) => ({ email }));

      const created = (await googleApi(
        server,
        // No invitations: see the note at the top of this file.
        `${API}/calendars/${calendarOf(args)}/events?sendUpdates=none`,
        {
          method: "POST",
          body: {
            summary,
            start: { dateTime: start },
            end: { dateTime: end },
            ...(args.description ? { description: String(args.description) } : {}),
            ...(args.location ? { location: String(args.location) } : {}),
            ...(attendees.length > 0 ? { attendees } : {}),
          },
        },
      )) as Event;

      return [
        `Created "${created.summary}" for ${when(created.start)} → ${when(created.end)}.`,
        `eventId: ${created.id}`,
        attendees.length > 0
          ? `${attendees.length} attendees were added but not emailed — the person can send invitations from Calendar.`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
    }

    case "gcal_update_event": {
      const eventId = String(args.eventId ?? "").trim();
      if (!eventId) throw new Error("An `eventId` is required.");

      const patch: Record<string, unknown> = {};
      if (args.summary) patch.summary = String(args.summary);
      if (args.description) patch.description = String(args.description);
      if (args.location) patch.location = String(args.location);
      if (args.start) patch.start = { dateTime: String(args.start) };
      if (args.end) patch.end = { dateTime: String(args.end) };
      if (Object.keys(patch).length === 0) throw new Error("Nothing to change.");

      const updated = (await googleApi(
        server,
        `${API}/calendars/${calendarOf(args)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`,
        { method: "PATCH", body: patch },
      )) as Event;

      return `Updated "${updated.summary}" — now ${when(updated.start)} → ${when(updated.end)}. Nobody was emailed about the change.`;
    }

    default:
      throw new Error(`${name} is not a Calendar tool.`);
  }
}
