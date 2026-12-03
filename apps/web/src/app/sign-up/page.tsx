import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { getUser } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function SignUp() {
  if (await getUser()) redirect("/");

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">Create an account</h1>
      <AuthForm mode="sign-up" />
      <p className="text-muted text-sm">
        Already have one?{" "}
        <Link href="/sign-in" className="underline underline-offset-4">
          Sign in
        </Link>
        .
      </p>
    </main>
  );
}
