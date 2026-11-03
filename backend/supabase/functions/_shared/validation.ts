import type { Submission } from "./contracts.ts";
import { ApiError } from "./errors.ts";

export const MAX_REQUEST_BYTES = 16_384;
export const ID_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

export function parseSubmission(value: unknown): Submission {
  const keys = ["submissionId", "gameId", "levelId", "levelVersion", "answer"];
  if (!isRecord(value) || !hasOnlyKeys(value, keys) || Object.keys(value).length !== keys.length ||
      typeof value.submissionId !== "string" || !UUID_PATTERN.test(value.submissionId) ||
      typeof value.gameId !== "string" || !ID_PATTERN.test(value.gameId) ||
      typeof value.levelId !== "string" || !ID_PATTERN.test(value.levelId) ||
      !Number.isSafeInteger(value.levelVersion) || Number(value.levelVersion) < 1 ||
      Number(value.levelVersion) > 2_147_483_647 || !isRecord(value.answer)) {
    throw new ApiError(400, "INVALID_SUBMISSION", "Provide submissionId, gameId, levelId, levelVersion, and answer; extra fields are not accepted.");
  }
  return {
    submissionId: value.submissionId.toLowerCase(), gameId: value.gameId,
    levelId: value.levelId, levelVersion: value.levelVersion as number, answer: value.answer,
  };
}

export async function readJson(request: Request, maxBytes = MAX_REQUEST_BYTES): Promise<unknown> {
  const tooLarge = () => new ApiError(413, "REQUEST_TOO_LARGE", `Request exceeds ${Math.round(maxBytes / 1024)} KiB.`);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "JSON_REQUIRED", "Use Content-Type: application/json.");
  }
  const length = request.headers.get("content-length");
  if (length !== null && Number(length) > maxBytes) throw tooLarge();
  if (!request.body) throw new ApiError(400, "INVALID_JSON", "A JSON request body is required.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "INVALID_JSON", "The request body could not be read.");
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const pending = [{ value: parsed, depth: 0 }];
    while (pending.length) {
      const item = pending.pop()!;
      if (item.depth > 32) throw new Error("JSON nesting limit exceeded.");
      if (item.value !== null && typeof item.value === "object") {
        for (const value of Object.values(item.value)) pending.push({ value, depth: item.depth + 1 });
      }
    }
    return parsed;
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body must be valid UTF-8 JSON.");
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value) as string;
}

export async function submissionHash(submission: Submission): Promise<string> {
  const { submissionId: _ignored, ...payload } = submission;
  const bytes = new TextEncoder().encode(canonical(payload));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
