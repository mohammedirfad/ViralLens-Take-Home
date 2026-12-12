"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { signInSchema, signUpSchema } from "@virallens/shared";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Sparkles,
} from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ApiError, api } from "@/lib/api";

type Mode = "signin" | "signup";
const schema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
});

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(mode === "signup" ? signUpSchema : signInSchema),
    defaultValues: { email: "", password: "" },
  });
  const signup = mode === "signup";
  async function submit(value: z.infer<typeof schema>) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/auth/${signup ? "signup" : "signin"}`, {
        method: "POST",
        body: JSON.stringify(value),
      });
      toast.success(
        signup ? "Your private workspace is ready." : "Welcome back.",
      );
      router.replace("/app");
      router.refresh();
    } catch (caught) {
      const message =
        caught instanceof ApiError
          ? caught.message
          : "We couldn't sign you in. Try again.";
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-[1fr_.9fr]">
      <section className="relative hidden overflow-hidden border-r border-white/[.07] bg-[#10130e] p-12 lg:flex lg:flex-col lg:justify-between xl:p-16">
        <Link href="/" className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-xl bg-lime-200 text-zinc-950">
            <Sparkles size={18} />
          </span>
          <span className="font-semibold tracking-tight">ViralLens</span>
        </Link>
        <div className="relative z-10 max-w-xl">
          <p className="text-xs uppercase tracking-[.32em] text-lime-200">
            Answers with receipts
          </p>
          <h1 className="mt-6 text-5xl font-medium leading-[1.06] tracking-[-.045em] xl:text-6xl">
            Your documents.
            <br />A little less daunting.
          </h1>
          <p className="mt-6 max-w-md text-base leading-7 text-zinc-400">
            Ask the question. See the page. Make the call with the source right
            beside you.
          </p>
          <div className="mt-12 flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[.035] p-4">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-lime-200/10 text-lime-200">
              <LockKeyhole size={18} />
            </div>
            <p className="text-sm leading-6 text-zinc-300">
              Your private workspace. Your documents stay yours.
            </p>
          </div>
        </div>
        <div className="pointer-events-none absolute -bottom-32 -right-20 size-[26rem] rounded-full border border-lime-100/10">
          <div className="absolute inset-12 rounded-full border border-lime-100/[.07]" />
          <div className="absolute inset-28 rounded-full border border-lime-100/[.06]" />
        </div>
        <p className="text-xs text-zinc-600">ViralLens · Private by design</p>
      </section>
      <section className="flex items-center justify-center px-6 py-12 sm:px-10">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="w-full max-w-[400px]"
        >
          <Link
            href="/"
            className="mb-12 inline-flex items-center gap-2 text-sm text-zinc-400 transition hover:text-white lg:hidden"
          >
            <ArrowLeft size={16} /> ViralLens
          </Link>
          <p className="text-xs uppercase tracking-[.25em] text-lime-200">
            {signup ? "Start a private workspace" : "Good to see you again"}
          </p>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight">
            {signup ? "Create your account" : "Sign in to ViralLens"}
          </h2>
          <p className="mt-2 text-sm text-zinc-400">
            {signup
              ? "Your documents are private to your account."
              : "Your documents will be right where you left them."}
          </p>
          <form
            className="mt-9 space-y-5"
            onSubmit={handleSubmit(submit)}
            noValidate
          >
            <label className="block">
              <span className="mb-2 block text-sm text-zinc-300">
                Email address
              </span>
              <input
                autoComplete="email"
                type="email"
                placeholder="you@example.com"
                {...register("email")}
                aria-invalid={!!errors.email}
                className="h-12 w-full rounded-xl border border-white/10 bg-white/[.035] px-4 text-sm outline-none transition placeholder:text-zinc-600 focus:border-lime-200/60 focus:ring-2 focus:ring-lime-200/10"
              />
              {errors.email && (
                <span
                  role="alert"
                  className="mt-1.5 block text-xs text-rose-300"
                >
                  {errors.email.message}
                </span>
              )}
            </label>
            <label className="block">
              <span className="mb-2 block text-sm text-zinc-300">Password</span>
              <span className="relative block">
                <input
                  autoComplete={signup ? "new-password" : "current-password"}
                  type={show ? "text" : "password"}
                  placeholder={
                    signup ? "At least 12 characters" : "Enter your password"
                  }
                  {...register("password")}
                  aria-invalid={!!errors.password}
                  className="h-12 w-full rounded-xl border border-white/10 bg-white/[.035] px-4 pr-12 text-sm outline-none transition placeholder:text-zinc-600 focus:border-lime-200/60 focus:ring-2 focus:ring-lime-200/10"
                />
                <button
                  type="button"
                  onClick={() => setShow(!show)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-zinc-500 hover:text-white"
                  aria-label={show ? "Hide password" : "Show password"}
                >
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
              {errors.password && (
                <span
                  role="alert"
                  className="mt-1.5 block text-xs text-rose-300"
                >
                  {errors.password.message}
                </span>
              )}
              {signup && (
                <span className="mt-1.5 block text-xs text-zinc-600">
                  Use 12 or more characters for a stronger password.
                </span>
              )}
            </label>
            {error && (
              <p
                role="alert"
                className="rounded-xl border border-rose-300/20 bg-rose-300/[.07] px-4 py-3 text-sm text-rose-200"
              >
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="group flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-lime-200 font-semibold text-zinc-950 transition hover:bg-lime-100 disabled:cursor-wait disabled:opacity-60"
            >
              {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}
              {!busy && (
                <ArrowRight
                  size={16}
                  className="transition group-hover:translate-x-1"
                />
              )}
            </button>
          </form>
          <p className="mt-7 text-center text-sm text-zinc-500">
            {signup ? "Already have an account? " : "New to ViralLens? "}
            <Link
              className="font-medium text-lime-200 hover:text-lime-100"
              href={signup ? "/sign-in" : "/sign-up"}
            >
              {signup ? "Sign in" : "Create account"}
            </Link>
          </p>
          <div className="mt-10 border-t border-white/[.07] pt-5 text-center text-xs leading-5 text-zinc-600">
            By continuing, you agree to use ViralLens responsibly.
            <br />
            Keep sensitive documents in your private workspace.
          </div>
        </motion.div>
      </section>
    </main>
  );
}
