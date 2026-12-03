import { createMiddleware } from "hono/factory";
import { getAuth } from "./auth.js";
import type { Env, Session } from "./env.js";

export type SessionUser = Session["user"];

/** Routes behind `requireSession` can read `user` without checking for null. */
export type AuthedEnv = Env & {
  Variables: { user: SessionUser };
};

/**
 * Reads the session cookie and refuses the request without one. Doing the
 * check in middleware rather than in each handler is what lets `c.get("user")`
 * be non-nullable downstream.
 */
export const requireSession = createMiddleware<AuthedEnv>(async (c, next) => {
  const session = await getAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Sign in first." }, 401);

  c.set("user", session.user);
  await next();
});
