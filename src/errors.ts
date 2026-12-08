/** Every failure the SDK raises. `status` is 0 when no HTTP answer came back. */
export class FlatlyticsError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "FlatlyticsError";
    this.status = status;
    this.code = code;
  }
}

/** Build the error for a non-2xx answer. Reads `{ error: { code, message } }`, or `{ error: "text" }` from the ingest worker. */
export async function errorFromResponse(response: Response): Promise<FlatlyticsError> {
  let code = "http_error";
  let message = `Flatlytics answered ${response.status}`;
  try {
    const body: unknown = JSON.parse(await response.text());
    const error = body !== null && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
    if (typeof error === "string") {
      code = error.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || code;
      message = error;
    } else if (error !== null && typeof error === "object") {
      const e = error as { code?: unknown; message?: unknown };
      if (typeof e.code === "string") code = e.code;
      if (typeof e.message === "string") message = e.message;
    }
  } catch {
    // not JSON: keep the plain status message
  }
  return new FlatlyticsError(response.status, code, message);
}
