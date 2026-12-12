"use client";

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="max-w-md rounded-3xl border border-white/10 bg-[#121412] p-8 text-center">
        <div className="mx-auto mb-5 grid size-12 place-items-center rounded-2xl bg-rose-400/10 text-rose-300">
          !
        </div>
        <h1 className="text-xl font-semibold">That didn’t load properly</h1>
        <p className="mt-2 text-sm text-zinc-400">
          Your documents are safe. Try again, or refresh the page if the problem
          continues.
        </p>
        <button
          type="button"
          className="mt-6 rounded-xl bg-lime-200 px-4 py-2.5 text-sm font-semibold text-zinc-950"
          onClick={reset}
        >
          Try again
        </button>
      </div>
    </main>
  );
}
