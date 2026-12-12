"use client";

import {
  ArrowRight,
  ArrowUpRight,
  Check,
  FileSearch,
  LockKeyhole,
  MessageSquareText,
  Quote,
  Sparkles,
  Upload,
} from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";

export default function LandingPage() {
  return (
    <main className="min-h-screen overflow-hidden">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-6 py-6 lg:px-10">
        <Link href="/" className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-xl bg-lime-200 text-zinc-950">
            <Sparkles size={18} />
          </span>
          <span className="font-semibold tracking-tight">ViralLens</span>
        </Link>
        <nav className="flex items-center gap-3">
          <Link
            href="/sign-in"
            className="rounded-xl px-4 py-2.5 text-sm text-zinc-400 transition hover:text-white"
          >
            Sign in
          </Link>
          <Link
            href="/sign-up"
            className="flex items-center gap-2 rounded-xl bg-lime-200 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-lime-100"
          >
            Get started <ArrowUpRight size={15} />
          </Link>
        </nav>
      </header>
      <section className="relative mx-auto max-w-7xl px-6 pb-20 pt-16 lg:px-10 lg:pb-28 lg:pt-24">
        <div className="absolute right-[-4rem] top-12 size-[32rem] rounded-full bg-lime-200/[.055] blur-[100px]" />
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55 }}
          className="relative max-w-4xl"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-lime-200/20 bg-lime-200/[.06] px-3 py-1.5 text-xs text-lime-100">
            <span className="size-1.5 animate-pulse rounded-full bg-lime-200" />{" "}
            Answers grounded in your documents
          </div>
          <h1 className="mt-8 max-w-4xl text-5xl font-medium leading-[1.02] tracking-[-.055em] sm:text-6xl lg:text-8xl">
            The answer was
            <br />
            already <span className="text-lime-200">in there.</span>
          </h1>
          <p className="mt-7 max-w-xl text-base leading-7 text-zinc-400 sm:text-lg sm:leading-8">
            Ask plain questions about your PDFs. Get a clear answer, with the
            exact page that backs it up.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link
              href="/sign-up"
              className="group flex items-center gap-2 rounded-xl bg-lime-200 px-5 py-3.5 text-sm font-semibold text-zinc-950 transition hover:bg-lime-100"
            >
              Bring your first document{" "}
              <ArrowRight
                size={16}
                className="transition group-hover:translate-x-1"
              />
            </Link>
            <span className="inline-flex items-center gap-2 px-2 text-xs text-zinc-500">
              <LockKeyhole size={14} />
              Private to your account
            </span>
          </div>
        </motion.div>
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15, duration: 0.65 }}
          className="relative mt-16 overflow-hidden rounded-[28px] border border-white/[.09] bg-[#111411] shadow-2xl shadow-black/40 lg:mt-20"
        >
          <div className="grid min-h-[350px] md:grid-cols-[.74fr_1fr]">
            <div className="border-b border-white/[.08] p-6 md:border-b-0 md:border-r md:p-8">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] uppercase tracking-[.22em] text-zinc-500">
                    Your library
                  </p>
                  <h3 className="mt-1 text-lg font-medium">
                    A few things, organized.
                  </h3>
                </div>
                <span className="grid size-9 place-items-center rounded-xl border border-white/10 text-zinc-400">
                  <Upload size={16} />
                </span>
              </div>
              <div className="mt-8 space-y-3">
                <div className="flex items-center gap-3 rounded-2xl border border-white/[.07] bg-white/[.025] p-3">
                  <div className="grid size-10 place-items-center rounded-xl bg-rose-400/10 text-rose-300">
                    <FileSearch size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">Employee Handbook.pdf</p>
                    <p className="mt-1 text-xs text-zinc-600">
                      24 pages · Ready
                    </p>
                  </div>
                  <Check size={15} className="text-lime-200" />
                </div>
                <div className="flex items-center gap-3 rounded-2xl border border-white/[.07] bg-white/[.025] p-3">
                  <div className="grid size-10 place-items-center rounded-xl bg-sky-300/10 text-sky-200">
                    <FileSearch size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">Travel Policy 2025.pdf</p>
                    <p className="mt-1 text-xs text-zinc-600">
                      11 pages · Ready
                    </p>
                  </div>
                  <Check size={15} className="text-lime-200" />
                </div>
              </div>
              <div className="mt-5 rounded-2xl border border-dashed border-white/10 px-4 py-4 text-center text-xs text-zinc-600">
                Drop a PDF here when you’re ready
              </div>
            </div>
            <div className="p-6 md:p-8">
              <div className="flex items-center gap-2 text-xs text-zinc-500">
                <MessageSquareText size={15} /> New question
              </div>
              <div className="mt-6 max-w-md rounded-2xl rounded-tl-sm bg-white/[.06] p-4 text-sm leading-6 text-zinc-200">
                How many vacation days can I carry over to next year?
              </div>
              <div className="ml-auto mt-5 max-w-lg rounded-2xl rounded-tr-sm border border-lime-200/15 bg-lime-200/[.045] p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-lime-200">
                  <Sparkles size={14} /> From your documents
                </div>
                <p className="mt-3 text-sm leading-6 text-zinc-300">
                  You can carry over up to{" "}
                  <strong className="font-medium text-white">
                    5 unused vacation days
                  </strong>{" "}
                  into the next calendar year.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/20 px-2.5 py-1.5 text-[11px] text-zinc-300">
                    <Quote size={11} className="text-lime-200" /> Employee
                    Handbook · p. 12
                  </span>
                </div>
              </div>
              <p className="mt-6 text-center text-xs text-zinc-600">
                Sources you can open. Answers you can check.
              </p>
            </div>
          </div>
        </motion.div>
      </section>
      <section className="mx-auto grid max-w-7xl gap-8 border-t border-white/[.07] px-6 py-12 sm:grid-cols-3 lg:px-10">
        <Feature
          icon={<FileSearch size={18} />}
          title="Find the page"
          detail="Every answer points back to a page and a quote you can verify."
        />
        <Feature
          icon={<LockKeyhole size={18} />}
          title="Keep it private"
          detail="Your files and their extracted contents belong to your account."
        />
        <Feature
          icon={<MessageSquareText size={18} />}
          title="No guesswork"
          detail="When the documents don’t have the answer, ViralLens says so."
        />
      </section>
      <footer className="mx-auto flex max-w-7xl flex-col gap-4 border-t border-white/[.07] px-6 py-7 text-xs text-zinc-600 sm:flex-row sm:items-center sm:justify-between lg:px-10">
        <span>ViralLens · Read less. Know more.</span>
        <span>Private documents · Source-backed answers</span>
      </footer>
    </main>
  );
}

function Feature({
  icon,
  title,
  detail,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
}) {
  return (
    <div className="flex gap-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[.025] text-lime-200">
        {icon}
      </span>
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="mt-1.5 text-sm leading-6 text-zinc-500">{detail}</p>
      </div>
    </div>
  );
}
