import { type Problem, problemSchema } from "@virallens/shared";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly problem: Problem,
  ) {
    super(problem.detail);
    this.name = "ApiError";
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      ...init,
      credentials: "include",
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        "X-CSRF-Protection": "1",
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, {
      type: "about:blank",
      title: "Connection problem",
      status: 0,
      detail:
        "We couldn't connect to ViralLens. Check your connection and try again.",
      requestId: "",
    });
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const parsed = problemSchema.safeParse(body);
    const problem = parsed.success
      ? parsed.data
      : {
          type: "about:blank",
          title: "Request failed",
          status: response.status,
          detail:
            response.status >= 500
              ? "Something went wrong. Please try again."
              : "We couldn't complete that request. Please try again.",
          requestId: response.headers.get("x-request-id") ?? "",
        };
    throw new ApiError(response.status, problem);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export { API };
