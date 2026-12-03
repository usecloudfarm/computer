"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useState } from "react";
import { signIn, signUp } from "@/lib/auth-client";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);

    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? "");
    const password = String(data.get("password") ?? "");

    const result =
      mode === "sign-up"
        ? await signUp.email({ email, password, name: String(data.get("name") ?? "") })
        : await signIn.email({ email, password });

    setPending(false);

    if (result.error) {
      // Better Auth returns the failure in the result rather than throwing,
      // so there is nothing to catch — read it off the response.
      setError(result.error.message ?? "That did not work.");
      return;
    }

    router.push("/");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {mode === "sign-up" ? (
        <input
          name="name"
          required
          autoComplete="name"
          placeholder="Name"
          className="border-border focus:border-foreground rounded-md border bg-transparent px-3 py-2 text-sm outline-none"
        />
      ) : null}

      <input
        name="email"
        type="email"
        required
        autoComplete="email"
        placeholder="Email"
        className="border-border focus:border-foreground rounded-md border bg-transparent px-3 py-2 text-sm outline-none"
      />

      <input
        name="password"
        type="password"
        required
        minLength={8}
        autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
        placeholder="Password"
        className="border-border focus:border-foreground rounded-md border bg-transparent px-3 py-2 text-sm outline-none"
      />

      {error ? <p className="text-sm text-red-500">{error}</p> : null}

      <button
        type="submit"
        disabled={pending}
        className="border-border hover:bg-foreground hover:text-background rounded-md border px-3 py-2 text-sm transition-colors disabled:opacity-50"
      >
        {mode === "sign-up" ? "Create account" : "Sign in"}
      </button>
    </form>
  );
}
