"use client";

import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { useState } from "react";
import { Toaster, toast } from "sonner";
import { ApiError } from "@/lib/api";

function notify(error: unknown) {
  if (error instanceof ApiError && error.status === 401) return;
  if (error instanceof ApiError)
    toast.error(error.message, {
      description: error.problem.requestId
        ? `Reference ${error.problem.requestId.slice(0, 8)}`
        : undefined,
    });
  else toast.error("Something went wrong. Please try again.");
}

export function Providers({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const [client] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({ onError: (error) => notify(error) }),
        mutationCache: new MutationCache({ onError: (error) => notify(error) }),
        defaultOptions: {
          queries: {
            retry: (count, error) =>
              count < 2 &&
              (!(error instanceof ApiError) ||
                error.status === 0 ||
                error.status >= 500),
            refetchOnWindowFocus: false,
          },
          mutations: { retry: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster position="top-right" richColors closeButton />
    </QueryClientProvider>
  );
}
