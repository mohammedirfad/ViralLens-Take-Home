"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  FileText,
  FolderOpen,
  LoaderCircle,
  LogOut,
  MessageSquareText,
  PanelRightClose,
  Plus,
  Quote,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import {
  type DragEvent,
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { ApiError, api } from "@/lib/api";
import { uploadPdf } from "@/lib/upload";

type User = { id: string; email: string };
type Doc = {
  id: string;
  file_name: string;
  byte_size: number;
  status:
    | "uploading"
    | "queued"
    | "processing"
    | "ready"
    | "failed"
    | "deleting";
  version: number;
  is_current: boolean;
  page_count: number | null;
  processing_stage: string | null;
  failure_message: string | null;
  created_at: string;
};
type Citation = {
  documentId: string;
  fileName: string;
  pageNumber: number;
  quote: string;
};
type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
};

function formatSize(size: number) {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / 1024 / 1024).toFixed(1)} MB`;
}
function statusLabel(doc: Doc) {
  if (doc.status === "queued") return "Queued";
  if (doc.status === "processing")
    return doc.processing_stage === "embedding" ? "Indexing" : "Reading pages";
  if (doc.status === "deleting") return "Deleting · retry if needed";
  if (doc.status === "failed") return "Needs attention";
  return doc.status === "ready"
    ? `Ready · ${formatSize(doc.byte_size)} · ${doc.page_count ?? "PDF"} pages`
    : doc.status;
}

export default function WorkspacePage() {
  const queryClient = useQueryClient();
  const userQuery = useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ user: User }>("/api/auth/me"),
    retry: false,
  });
  const docsQuery = useQuery({
    queryKey: ["documents"],
    queryFn: () => api<{ documents: Doc[] }>("/api/documents"),
    enabled: !!userQuery.data,
    refetchInterval: (query) =>
      query.state.data?.documents.some((doc) =>
        ["queued", "processing", "deleting"].includes(doc.status),
      )
        ? 2000
        : false,
  });
  const [uploading, setUploading] = useState<{
    name: string;
    progress: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<string>("all");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [viewer, setViewer] = useState<Citation | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Doc | null>(null);
  const [mobileLibrary, setMobileLibrary] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const readyDocs =
    docsQuery.data?.documents.filter(
      (doc) => doc.status === "ready" && doc.is_current,
    ) ?? [];

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, busy]);

  async function upload(file?: File) {
    if (!file) return;
    setUploading({ name: file.name, progress: 0 });
    try {
      await uploadPdf(file, (progress) =>
        setUploading({ name: file.name, progress }),
      );
      toast.success("Upload complete", {
        description: "We're preparing this PDF for chat.",
      });
      await queryClient.invalidateQueries({ queryKey: ["documents"] });
    } catch (error) {
      toast.error(
        error instanceof ApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : "We couldn't upload this file. Try again.",
      );
    } finally {
      setUploading(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  const signOut = useMutation({
    mutationFn: () =>
      api<void>("/api/auth/signout", { method: "POST", body: "{}" }),
    onSuccess: () => {
      queryClient.clear();
      location.href = "/sign-in";
    },
  });
  const deleteDoc = useMutation({
    mutationFn: (id: string) =>
      api<{ deleted: boolean; message: string }>(`/api/documents/${id}`, {
        method: "DELETE",
      }),
    onSuccess: async (result) => {
      toast.success(result.message);
      await queryClient.invalidateQueries({ queryKey: ["documents"] });
      setConfirmDelete(null);
      if (selectedDoc !== "all") setSelectedDoc("all");
    },
  });

  async function ask(e: FormEvent) {
    e.preventDefault();
    const value = question.trim();
    if (!value || busy || !readyDocs.length) return;
    setMessages((current) => [
      ...current,
      { id: crypto.randomUUID(), role: "user", content: value },
    ]);
    setQuestion("");
    setBusy(true);
    try {
      const result = await api<{
        conversationId: string;
        answer: string;
        citations: Citation[];
        abstained: boolean;
      }>("/api/chat/ask", {
        method: "POST",
        body: JSON.stringify({
          question: value,
          ...(selectedDoc !== "all" ? { documentId: selectedDoc } : {}),
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      setConversationId(result.conversationId);
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: result.answer,
          citations: result.citations,
        },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content:
            error instanceof ApiError
              ? `${error.message}${error.problem.requestId ? `\n\nReference: ${error.problem.requestId}` : ""}`
              : "We couldn't get an answer right now. Your question wasn't lost—please try again.",
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function newChat() {
    setMessages([]);
    setConversationId(undefined);
    setQuestion("");
  }
  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    void upload(e.dataTransfer.files[0]);
  }

  if (userQuery.isLoading)
    return (
      <div className="grid min-h-screen place-items-center">
        <LoaderCircle className="animate-spin text-lime-200" />
      </div>
    );
  if (
    userQuery.isError &&
    !(userQuery.error instanceof ApiError && userQuery.error.status === 401)
  )
    return (
      <main className="grid min-h-screen place-items-center p-6 text-center">
        <div className="max-w-sm">
          <h1 className="text-2xl font-semibold">
            We couldn’t reach your workspace
          </h1>
          <p className="mt-2 text-sm leading-6 text-zinc-500">
            Your files are safe. Check that the API is running, then try again.
          </p>
          <button
            type="button"
            onClick={() => void userQuery.refetch()}
            className="mt-6 rounded-xl bg-lime-200 px-4 py-2.5 text-sm font-semibold text-zinc-950"
          >
            Try again
          </button>
          <p className="mt-4">
            <Link
              href="/sign-in"
              className="text-xs text-zinc-500 hover:text-white"
            >
              Go to sign in
            </Link>
          </p>
        </div>
      </main>
    );
  if (userQuery.isError)
    return (
      <main className="grid min-h-screen place-items-center p-6 text-center">
        <div className="max-w-sm">
          <div className="mx-auto grid size-12 place-items-center rounded-2xl border border-white/10 text-lime-200">
            <LockKeyholeIcon />
          </div>
          <h1 className="mt-5 text-2xl font-semibold">
            Your private workspace
          </h1>
          <p className="mt-2 text-sm leading-6 text-zinc-500">
            Sign in to access your documents, or create an account to start a
            private library.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              href="/sign-in"
              className="rounded-xl border border-white/10 px-4 py-2.5 text-sm"
            >
              Sign in
            </Link>
            <Link
              href="/sign-up"
              className="rounded-xl bg-lime-200 px-4 py-2.5 text-sm font-semibold text-zinc-950"
            >
              Create account
            </Link>
          </div>
        </div>
      </main>
    );

  const docs = docsQuery.data?.documents ?? [];
  const selected =
    selectedDoc === "all"
      ? undefined
      : readyDocs.find((doc) => doc.id === selectedDoc);
  const suggestions = [
    "What are the key dates?",
    "Summarize the main obligations",
    "Where is the cancellation policy?",
  ];

  return (
    <div className="flex h-screen min-h-[640px] flex-col overflow-hidden">
      <header className="flex h-[66px] shrink-0 items-center justify-between border-b border-white/[.08] px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileLibrary(true)}
            className="grid size-9 place-items-center rounded-xl border border-white/10 text-zinc-400 lg:hidden"
            aria-label="Open document library"
          >
            <FolderOpen size={17} />
          </button>
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-[11px] bg-lime-200 text-zinc-950">
              <Sparkles size={16} />
            </span>
            <span className="text-sm font-semibold tracking-tight">
              ViralLens
            </span>
          </Link>
          <span className="hidden h-5 w-px bg-white/10 sm:block" />
          <span className="hidden text-xs text-zinc-500 sm:block">
            Private workspace
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden max-w-[200px] truncate text-xs text-zinc-500 sm:block">
            {userQuery.data?.user.email}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-lime-200/15 bg-lime-200/[.05] px-2.5 py-1.5 text-[10px] text-lime-100">
            <ShieldCheck size={12} /> Your files are private
          </span>
          <button
            type="button"
            onClick={() => signOut.mutate()}
            disabled={signOut.isPending}
            className="grid size-9 place-items-center rounded-xl border border-white/10 text-zinc-500 transition hover:text-white"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={15} />
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside
          className={`${mobileLibrary ? "fixed inset-0 z-40 flex w-full" : "hidden"} flex-col border-r border-white/[.08] bg-[#0d0f0d] lg:relative lg:flex lg:w-[294px] lg:shrink-0`}
        >
          {mobileLibrary && (
            <button
              type="button"
              className="absolute right-4 top-4 z-10 grid size-9 place-items-center rounded-xl bg-white/5 lg:hidden"
              onClick={() => setMobileLibrary(false)}
              aria-label="Close library"
            >
              <X size={17} />
            </button>
          )}
          <div className="flex items-center justify-between px-5 pb-3 pt-6">
            <div>
              <p className="text-[10px] uppercase tracking-[.22em] text-zinc-600">
                Your library
              </p>
              <p className="mt-1 text-sm font-medium">
                Documents{" "}
                <span className="ml-1 text-xs text-zinc-600">
                  {readyDocs.length}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={newChat}
              title="New chat"
              className="grid size-8 place-items-center rounded-lg border border-white/10 text-zinc-400 transition hover:border-lime-200/30 hover:text-lime-100"
            >
              <Plus size={16} />
            </button>
          </div>
          <div className="custom-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2">
            <button
              type="button"
              onClick={() => {
                setSelectedDoc("all");
                setMobileLibrary(false);
              }}
              className={`mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs transition ${selectedDoc === "all" ? "bg-white/[.06] text-white" : "text-zinc-500 hover:bg-white/[.035] hover:text-zinc-200"}`}
            >
              <FolderOpen size={15} className="text-lime-200" /> All documents{" "}
              {selectedDoc === "all" && (
                <ChevronRight size={13} className="ml-auto" />
              )}
            </button>
            {docsQuery.isError && (
              <div className="m-2 rounded-xl border border-rose-300/15 bg-rose-300/[.04] p-3 text-xs text-rose-200">
                We couldn't load your documents.
                <button
                  type="button"
                  className="mt-2 block underline"
                  onClick={() => void docsQuery.refetch()}
                >
                  Try again
                </button>
              </div>
            )}
            <div className="mt-3 space-y-1">
              {docs.map((doc) => (
                <DocumentRow
                  key={doc.id}
                  doc={doc}
                  selected={selectedDoc === doc.id}
                  onSelect={() => {
                    if (doc.status === "ready") setSelectedDoc(doc.id);
                    setMobileLibrary(false);
                  }}
                  onDelete={() => setConfirmDelete(doc)}
                />
              ))}
            </div>
            {!docs.length && !docsQuery.isLoading && (
              <div className="px-3 py-8 text-center">
                <div className="mx-auto grid size-10 place-items-center rounded-xl border border-white/[.08] text-zinc-600">
                  <FileText size={17} />
                </div>
                <p className="mt-3 text-xs text-zinc-500">
                  Your library is waiting.
                </p>
                <p className="mt-1 text-[11px] leading-5 text-zinc-700">
                  Drop a PDF below to start asking.
                </p>
              </div>
            )}
          </div>
          <div className="border-t border-white/[.08] p-4">
            {/* biome-ignore lint/a11y/noStaticElementInteractions: native drag events need a container; keyboard users use the Browse button. */}
            <div
              onDragEnter={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragOver={(e) => e.preventDefault()}
              onDragLeave={(e) => {
                if (
                  !(e.relatedTarget instanceof Node) ||
                  !e.currentTarget.contains(e.relatedTarget)
                )
                  setDragging(false);
              }}
              onDrop={onDrop}
              className={`rounded-2xl border border-dashed p-4 text-center transition ${dragging ? "border-lime-200 bg-lime-200/[.07]" : "border-white/[.13] bg-white/[.018]"}`}
            >
              {!uploading ? (
                <>
                  <span className="mx-auto grid size-9 place-items-center rounded-xl bg-white/[.05] text-lime-200">
                    <UploadCloud size={17} />
                  </span>
                  <p className="mt-3 text-xs font-medium text-zinc-300">
                    Drop your PDF here
                  </p>
                  <p className="mt-1 text-[10px] text-zinc-600">
                    Up to 100 MB · 500 pages
                  </p>
                  <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    className="mt-3 text-[11px] font-medium text-lime-200 hover:text-lime-100"
                  >
                    Browse files
                  </button>
                  <input
                    ref={inputRef}
                    type="file"
                    accept="application/pdf,.pdf"
                    className="hidden"
                    onChange={(e) => void upload(e.target.files?.[0])}
                  />
                </>
              ) : (
                <div aria-live="polite">
                  <div className="flex items-center justify-between gap-3 text-left">
                    <p className="truncate text-xs text-zinc-300">
                      {uploading.name}
                    </p>
                    <span className="shrink-0 text-[10px] tabular-nums text-lime-200">
                      {Math.round(uploading.progress * 100)}%
                    </span>
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[.08]">
                    <motion.div
                      className="h-full rounded-full bg-lime-200"
                      animate={{ width: `${uploading.progress * 100}%` }}
                      transition={{ ease: "easeOut", duration: 0.2 }}
                    />
                  </div>
                  <p className="mt-2 text-left text-[10px] text-zinc-600">
                    {uploading.progress < 0.99
                      ? "Secure 8 MB Cloudinary chunks · automatic retries"
                      : "Preparing document…"}
                  </p>
                </div>
              )}
            </div>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-[10px] text-zinc-700">
              <ShieldCheck size={11} /> Private Cloudinary document storage
            </p>
          </div>
        </aside>
        <main className="relative flex min-w-0 flex-1 flex-col">
          <div className="flex h-[58px] shrink-0 items-center justify-between border-b border-white/[.06] px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <MessageSquareText size={15} className="shrink-0 text-lime-200" />
              <span className="truncate text-xs text-zinc-400">
                {selected ? selected.file_name : "Chat with your documents"}
              </span>
              {selected && (
                <span className="hidden rounded-md border border-white/10 px-1.5 py-1 text-[9px] text-zinc-600 sm:block">
                  v{selected.version}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="scope" className="sr-only">
                Choose document scope
              </label>
              <div className="relative">
                <select
                  id="scope"
                  value={selectedDoc}
                  onChange={(e) => setSelectedDoc(e.target.value)}
                  className="max-w-[155px] appearance-none rounded-lg border border-white/[.08] bg-[#111411] py-2 pl-3 pr-8 text-[11px] text-zinc-400 outline-none focus:border-lime-200/30"
                >
                  <option value="all">All documents</option>
                  {readyDocs.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.file_name}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={13}
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-600"
                />
              </div>
              <button
                type="button"
                onClick={newChat}
                className="hidden rounded-lg border border-white/[.08] px-3 py-2 text-[11px] text-zinc-500 transition hover:text-white sm:inline-flex"
              >
                New chat
              </button>
            </div>
          </div>
          <div
            ref={scrollRef}
            className="custom-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-4 sm:px-6"
          >
            {!messages.length ? (
              <div className="m-auto w-full max-w-2xl py-10">
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="text-center"
                >
                  <div className="mx-auto grid size-12 place-items-center rounded-2xl border border-lime-200/20 bg-lime-200/[.07] text-lime-200">
                    <Sparkles size={20} />
                  </div>
                  <p className="mt-5 text-[10px] uppercase tracking-[.24em] text-lime-200/75">
                    A clearer way through
                  </p>
                  <h1 className="mt-3 text-3xl font-medium tracking-[-.04em] sm:text-4xl">
                    What would you like to know?
                  </h1>
                  <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-zinc-500">
                    Ask something specific. ViralLens will look through your
                    documents and show the page behind each answer.
                  </p>
                  {readyDocs.length ? (
                    <div className="mt-8 flex flex-wrap justify-center gap-2">
                      {suggestions.map((hint) => (
                        <button
                          type="button"
                          key={hint}
                          onClick={() => setQuestion(hint)}
                          className="rounded-full border border-white/[.09] bg-white/[.018] px-3.5 py-2 text-[11px] text-zinc-400 transition hover:border-lime-200/20 hover:text-lime-100"
                        >
                          {hint}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="mx-auto mt-8 max-w-sm rounded-2xl border border-dashed border-white/10 px-5 py-4 text-xs leading-6 text-zinc-500">
                      Upload a PDF in the library to begin. We’ll let you know
                      if it can’t be read, and we won’t invent an answer.
                    </div>
                  )}
                </motion.div>
              </div>
            ) : (
              <div
                className="mx-auto w-full max-w-3xl space-y-7 py-8"
                aria-live="polite"
              >
                <AnimatePresence initial={false}>
                  {messages.map((message) => (
                    <motion.div
                      key={message.id}
                      initial={{ opacity: 0, y: 9 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.23 }}
                      className={
                        message.role === "user"
                          ? "flex justify-end"
                          : "flex justify-start"
                      }
                    >
                      {message.role === "user" ? (
                        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm border border-white/[.08] bg-white/[.045] px-4 py-3 text-sm leading-6 text-zinc-200">
                          {message.content}
                        </div>
                      ) : (
                        <div className="max-w-[95%] rounded-2xl rounded-tl-sm border border-lime-200/[.14] bg-lime-200/[.035] p-4 sm:p-5">
                          <div className="mb-3 flex items-center gap-2 text-[10px] font-medium uppercase tracking-[.15em] text-lime-200">
                            <Sparkles size={13} /> Answer from your documents
                          </div>
                          <p className="whitespace-pre-wrap text-sm leading-7 text-zinc-200">
                            {message.content}
                          </p>
                          {!!message.citations?.length && (
                            <div className="mt-4 flex flex-wrap gap-2">
                              {message.citations.map((citation) => (
                                <button
                                  type="button"
                                  key={`${citation.documentId}-${citation.pageNumber}-${citation.quote.slice(0, 24)}`}
                                  onClick={() =>
                                    void openCitation(citation, setViewer)
                                  }
                                  className="inline-flex max-w-full items-center gap-2 rounded-lg border border-white/[.09] bg-black/20 px-2.5 py-2 text-left text-[10px] text-zinc-300 transition hover:border-lime-200/35 hover:bg-lime-200/[.05]"
                                >
                                  <Quote
                                    size={11}
                                    className="shrink-0 text-lime-200"
                                  />
                                  <span className="truncate">
                                    {citation.fileName}
                                  </span>
                                  <span className="shrink-0 text-zinc-600">
                                    · p. {citation.pageNumber}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </motion.div>
                  ))}
                </AnimatePresence>
                {busy && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="flex items-center gap-3 text-xs text-zinc-500"
                  >
                    <span className="flex gap-1">
                      <i className="size-1.5 animate-bounce rounded-full bg-lime-200 [animation-delay:-.2s]" />
                      <i className="size-1.5 animate-bounce rounded-full bg-lime-200 [animation-delay:-.1s]" />
                      <i className="size-1.5 animate-bounce rounded-full bg-lime-200" />
                    </span>
                    Looking through your documents…
                  </motion.div>
                )}
              </div>
            )}
          </div>
          <div className="shrink-0 px-4 pb-4 pt-3 sm:px-6 sm:pb-5">
            <form onSubmit={ask} className="mx-auto max-w-3xl">
              <div className="relative rounded-2xl border border-white/[.1] bg-[#111411] transition focus-within:border-lime-200/30 focus-within:shadow-[0_0_0_3px_rgba(196,243,107,.04)]">
                <textarea
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void ask(e);
                    }
                  }}
                  disabled={!readyDocs.length || busy}
                  placeholder={
                    readyDocs.length
                      ? "Ask a question about your documents…"
                      : "Upload a PDF to start a conversation"
                  }
                  rows={2}
                  maxLength={4000}
                  className="max-h-40 min-h-[68px] w-full resize-none bg-transparent px-4 pb-11 pt-4 text-sm leading-6 text-white outline-none placeholder:text-zinc-600 disabled:cursor-not-allowed"
                />
                <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between">
                  <span className="text-[10px] text-zinc-700">
                    {question.length}/4000 · Enter to ask · Shift+Enter for a
                    new line
                  </span>
                  <button
                    type="submit"
                    disabled={!question.trim() || !readyDocs.length || busy}
                    aria-label="Send question"
                    className="grid size-8 place-items-center rounded-xl bg-lime-200 text-zinc-950 transition hover:bg-lime-100 disabled:cursor-not-allowed disabled:bg-white/5 disabled:text-zinc-600"
                  >
                    {busy ? (
                      <LoaderCircle size={15} className="animate-spin" />
                    ) : (
                      <ArrowUp size={16} />
                    )}
                  </button>
                </div>
              </div>
            </form>
            <p className="mt-2 flex items-center justify-center gap-1.5 text-[9px] text-zinc-700">
              <CircleHelp size={10} /> ViralLens can make mistakes. Check the
              cited page before making a decision.
            </p>
          </div>
        </main>
        <AnimatePresence>
          {viewer && (
            <motion.aside
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: "min(520px, 45vw)", opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              className="hidden min-h-0 shrink-0 overflow-hidden border-l border-white/[.08] bg-[#0e100e] xl:flex xl:flex-col"
            >
              <div className="flex h-[58px] shrink-0 items-center justify-between border-b border-white/[.06] px-4">
                <div className="min-w-0">
                  <p className="truncate text-xs text-zinc-300">
                    {viewer.fileName}
                  </p>
                  <p className="mt-1 text-[10px] text-zinc-600">
                    Page {viewer.pageNumber} · Source citation
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewer(null)}
                  className="grid size-8 place-items-center rounded-lg text-zinc-500 hover:bg-white/5 hover:text-white"
                  aria-label="Close source viewer"
                >
                  <PanelRightClose size={16} />
                </button>
              </div>
              <div className="flex-1 p-3">
                <SourceViewer citation={viewer} />
              </div>
              <div className="border-t border-white/[.06] p-4">
                <p className="text-[10px] uppercase tracking-[.15em] text-lime-200">
                  Cited passage
                </p>
                <p className="mt-2 text-xs leading-6 text-zinc-300">
                  “{viewer.quote}”
                </p>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {confirmDelete && (
          <motion.div
            className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-5 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#151815] p-6 shadow-2xl"
            >
              <div className="grid size-10 place-items-center rounded-xl bg-rose-300/10 text-rose-200">
                <Trash2 size={17} />
              </div>
              <h2 className="mt-4 text-lg font-semibold">
                Delete this document?
              </h2>
              <p className="mt-2 text-sm leading-6 text-zinc-500">
                <span className="text-zinc-300">{confirmDelete.file_name}</span>{" "}
                and its indexed content will be removed. This can’t be undone.
              </p>
              <div className="mt-6 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="rounded-xl border border-white/10 px-4 py-2.5 text-sm text-zinc-400 hover:text-white"
                >
                  Keep it
                </button>
                <button
                  type="button"
                  disabled={deleteDoc.isPending}
                  onClick={() => deleteDoc.mutate(confirmDelete.id)}
                  className="rounded-xl bg-rose-300 px-4 py-2.5 text-sm font-semibold text-zinc-950 disabled:opacity-50"
                >
                  {deleteDoc.isPending ? "Deleting…" : "Delete document"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => void upload(e.target.files?.[0])}
      />
    </div>
  );
}

function LockKeyholeIcon() {
  return <ShieldCheck size={18} />;
}

function DocumentRow({
  doc,
  selected,
  onSelect,
  onDelete,
}: {
  doc: Doc;
  selected: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const ready = doc.status === "ready";
  const color = ready
    ? "text-lime-200"
    : doc.status === "failed"
      ? "text-rose-300"
      : "text-amber-200";
  return (
    <div
      className={`group flex items-start gap-2 rounded-xl px-2.5 py-2.5 transition ${selected ? "bg-white/[.06]" : "hover:bg-white/[.035]"}`}
    >
      <button
        type="button"
        disabled={!ready}
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-start gap-2.5 text-left disabled:cursor-default"
      >
        <span
          className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-white/[.045] ${color}`}
        >
          {doc.status === "processing" ||
          doc.status === "queued" ||
          doc.status === "deleting" ? (
            <LoaderCircle size={14} className="animate-spin" />
          ) : (
            <FileText size={14} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[11px] text-zinc-300">
            {doc.file_name}
          </span>
          <span className={`mt-1 block text-[10px] ${color}`}>
            {statusLabel(doc)}
            {doc.version > 1 && (
              <span className="ml-1 text-zinc-700">· v{doc.version}</span>
            )}
          </span>
          {doc.status === "failed" && doc.failure_message && (
            <span className="mt-1 block text-[10px] leading-4 text-rose-200/70">
              {doc.failure_message}
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        onClick={onDelete}
        title="Delete document"
        aria-label={`Delete ${doc.file_name}`}
        className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg text-zinc-700 opacity-0 transition hover:bg-rose-300/10 hover:text-rose-200 group-hover:opacity-100 focus:opacity-100"
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}

async function openCitation(
  citation: Citation,
  setViewer: (citation: Citation) => void,
) {
  setViewer(citation);
}

function SourceViewer({ citation }: { citation: Citation }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ url: string }>(`/api/documents/${citation.documentId}/file-url`)
      .then((value) => {
        if (active) setUrl(`${value.url}#page=${citation.pageNumber}`);
      })
      .catch((caught) => {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : "This source page isn't available.",
          );
      });
    return () => {
      active = false;
    };
  }, [citation.documentId, citation.pageNumber]);
  if (error)
    return (
      <div className="grid h-full place-items-center p-5 text-center text-xs text-zinc-500">
        {error}
      </div>
    );
  if (!url)
    return (
      <div className="grid h-full place-items-center">
        <LoaderCircle size={19} className="animate-spin text-lime-200" />
      </div>
    );
  return (
    <iframe
      title={`${citation.fileName}, page ${citation.pageNumber}`}
      src={url}
      className="h-full min-h-[420px] w-full rounded-xl border border-white/[.07] bg-white"
    />
  );
}
