"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="grid min-h-screen place-items-center bg-[#0b0d0b] p-6 text-white">
        <div className="max-w-md text-center">
          <h1 className="text-2xl font-semibold">ViralLens hit a problem</h1>
          <p className="mt-3 text-zinc-400">
            Your documents are safe. Reload this part of the app to continue.
          </p>
          <button
            type="button"
            className="mt-6 rounded-xl bg-lime-200 px-4 py-2.5 font-semibold text-zinc-950"
            onClick={reset}
          >
            Reload app
          </button>
        </div>
      </body>
    </html>
  );
}
