"use client";

import { createAuthClient } from "better-auth/react";

/**
 * No baseURL: the client is served from the same origin it calls, and /api
 * is proxied to the Worker, so the default (/api/auth on this origin) is
 * already right in development and in production.
 */
export const authClient = createAuthClient();

export const { signIn, signUp, signOut, useSession } = authClient;
