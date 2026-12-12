import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center p-6 text-center">
      <div>
        <p className="text-sm uppercase tracking-[.25em] text-lime-200">
          404 · page not found
        </p>
        <h1 className="mt-3 text-3xl font-semibold">
          This page isn’t in the file.
        </h1>
        <Link
          href="/"
          className="mt-6 inline-flex rounded-xl bg-lime-200 px-4 py-2.5 font-semibold text-zinc-950"
        >
          Go home
        </Link>
      </div>
    </main>
  );
}
