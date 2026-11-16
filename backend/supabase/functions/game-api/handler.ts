import type { BackendStore, GameGrader, Progress, RecordedAttempt } from "../_shared/contracts.ts";
import { ApiError } from "../_shared/errors.ts";
import { AUTHORED_GAMES, buildStoredLevel, MAX_LEVEL_REQUEST_BYTES, newLevelId, parseLevelDefinition } from "../_shared/level-content.ts";
import { createGraderRegistry } from "../_shared/registry.ts";
import { ID_PATTERN, parseSubmission, readJson, submissionHash } from "../_shared/validation.ts";

interface Options {
  store: BackendStore;
  allowedOrigins: readonly string[];
  graders?: ReadonlyMap<string, GameGrader>;
  logError?: (error: { requestId: string; code: string }) => void;
}

function progressDto(row: Progress) {
  return {
    gameId: row.game_id, levelId: row.level_id, levelVersion: row.level_version,
    completed: row.completed, bestScore: row.best_score, lastScore: row.last_score,
    attemptCount: row.attempt_count, firstCompletedAt: row.first_completed_at, updatedAt: row.updated_at,
  };
}

function resultDto(record: RecordedAttempt) {
  const { attempt, progress, replayed } = record;
  return {
    attemptId: attempt.id, submissionId: attempt.submission_id, gameId: attempt.game_id,
    levelId: attempt.level_id, levelVersion: attempt.level_version, createdAt: attempt.created_at,
    correct: attempt.result.correct, score: attempt.result.score, feedback: attempt.result.feedback,
    progress: progressDto(progress), replayed,
  };
}

function routePath(pathname: string): string {
  // Supabase gateway and local functions runner use these two forms.
  const stripped = pathname.replace(/^\/functions\/v1\/game-api(?=\/|$)/, "").replace(/^\/game-api(?=\/|$)/, "");
  return stripped.replace(/\/$/, "") || "/";
}

function onlyParameters(url: URL, permitted: readonly string[]): void {
  for (const key of url.searchParams.keys()) {
    if (!permitted.includes(key) || url.searchParams.getAll(key).length !== 1) throw new ApiError(400, "INVALID_QUERY", "Unexpected or repeated query parameter.");
  }
}

export function createHandler(options: Options): (request: Request) => Promise<Response> {
  const { store } = options;
  const graders = options.graders ?? createGraderRegistry();
  const origins = new Set(options.allowedOrigins);
  if (!origins.size || [...origins].some((origin) => {
    try { const parsed = new URL(origin); return parsed.origin !== origin || !["http:", "https:"].includes(parsed.protocol); }
    catch { return true; }
  })) throw new Error("Configure exact http(s) ALLOWED_ORIGINS; wildcards are not accepted.");

  return async (request) => {
    const requestId = crypto.randomUUID();
    const headers = new Headers({
      "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
      "Vary": "Origin", "X-Content-Type-Options": "nosniff", "X-Request-Id": requestId,
    });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
    try {
      const origin = request.headers.get("origin");
      if (origin) {
        if (!origins.has(origin)) throw new ApiError(403, "ORIGIN_NOT_ALLOWED", "This browser origin is not allowed.");
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
        headers.set("Access-Control-Expose-Headers", "x-request-id");
      }
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
      const url = new URL(request.url), path = routePath(url.pathname);
      if (!["GET", "POST"].includes(request.method)) {
        headers.set("Allow", "GET, POST, OPTIONS");
        throw new ApiError(405, "METHOD_NOT_ALLOWED", "Use GET or POST.");
      }

      if (request.method === "GET" && path === "/health") {
        onlyParameters(url, []); return json({ status: "ok", apiVersion: 1 });
      }
      if (request.method === "GET" && path === "/games") {
        onlyParameters(url, []);
        const games = await store.listGames();
        return json({ games: games.map((game) => ({
          id: game.id, title: game.title, description: game.description, status: game.status,
          submissionSupported: game.status === "active" && game.grader_key !== null && graders.has(game.grader_key),
        })) });
      }
      const catalog = /^\/games\/([a-z][a-z0-9-]{1,63})\/levels$/.exec(path);
      if (request.method === "GET" && catalog) {
        onlyParameters(url, []);
        const game = await store.getGame(catalog[1]!);
        if (!game) throw new ApiError(404, "GAME_NOT_FOUND", "Game not found.");
        return json({ levels: game.status === "active" ? await store.listLevels(game.id) : [] });
      }
      const detail = /^\/levels\/([a-z][a-z0-9-]{1,63})$/.exec(path);
      if (request.method === "GET" && detail) {
        onlyParameters(url, ["version"]);
        const rawVersion = url.searchParams.get("version");
        if (rawVersion !== null && (!/^[1-9]\d{0,9}$/.test(rawVersion) || Number(rawVersion) > 2_147_483_647)) throw new ApiError(400, "INVALID_QUERY", "Version must be a positive integer.");
        const level = await store.getLevel(detail[1]!, rawVersion === null ? undefined : Number(rawVersion));
        if (!level) throw new ApiError(404, "LEVEL_NOT_FOUND", "Published exercise version not found.");
        return json({ level });
      }

      const instructorLevel = /^\/instructor\/levels\/([a-z][a-z0-9-]{1,63})\/(draft|publish|retire)$/.exec(path);
      const instructorRoute = path === "/instructor/levels" || (request.method === "POST" && instructorLevel !== null);
      const protectedRoute = (request.method === "GET" && (path === "/progress" || path === "/me" || path === "/leaderboard")) ||
        (request.method === "POST" && path === "/submissions") || instructorRoute;
      if (!protectedRoute) throw new ApiError(404, "ROUTE_NOT_FOUND", "API route not found.");
      const authorization = request.headers.get("authorization");
      const token = authorization && /^Bearer ([^\s]{1,8192})$/i.exec(authorization)?.[1];
      if (!token) throw new ApiError(401, "UNAUTHENTICATED", "A signed-in user's bearer token is required.");
      const user = await store.authenticate(token);
      if (!user) throw new ApiError(401, "UNAUTHENTICATED", "The user session is invalid or expired.");

      if (path === "/me") {
        onlyParameters(url, []);
        const role = await store.getRole(user.id);
        if (!role) throw new ApiError(401, "ACCOUNT_NOT_AVAILABLE", "This account is no longer available.");
        return json({ id: user.id, role });
      }

      if (path === "/leaderboard") {
        onlyParameters(url, []);
        const { games, entries, you } = await store.getLeaderboard(user.id);
        return json({ games, entries, you });
      }

      if (instructorRoute) {
        onlyParameters(url, []);
        const role = await store.getRole(user.id);
        if (role !== "instructor" && role !== "admin") throw new ApiError(403, "NOT_INSTRUCTOR", "Only instructor accounts can manage levels.");
        if (request.method === "GET") return json({ levels: await store.listInstructorLevels(user.id) });
        if (instructorLevel?.[2] === "publish") return json({ level: await store.publishLevel(user.id, instructorLevel[1]!) });
        if (instructorLevel?.[2] === "retire") return json({ level: await store.retireLevel(user.id, instructorLevel[1]!) });

        const definition = parseLevelDefinition(await readJson(request, MAX_LEVEL_REQUEST_BYTES));
        const game = await store.getGame(definition.gameId);
        // Only games listed in AUTHORED_GAMES take instructor levels.
        if (!game || game.status !== "active" || !AUTHORED_GAMES.has(game.id) || !graders.has(AUTHORED_GAMES.get(game.id)!)) throw new ApiError(404, "GAME_NOT_FOUND", "Game not found.");
        const create = !instructorLevel;
        const levelId = instructorLevel?.[1] ?? newLevelId(definition.title, crypto.randomUUID().slice(0, 8), definition.gameId);
        const stored = buildStoredLevel(levelId, definition);
        const level = await store.saveLevelDraft({ userId: user.id, levelId, create, gameId: definition.gameId, title: definition.title, ...stored });
        return json({ level }, create ? 201 : 200);
      }

      if (request.method === "GET") {
        onlyParameters(url, ["gameId"]);
        const gameId = url.searchParams.get("gameId");
        if (gameId !== null && !ID_PATTERN.test(gameId)) throw new ApiError(400, "INVALID_QUERY", "Invalid gameId.");
        const progress = await store.getProgress(user.id, token, gameId ?? undefined);
        return json({ progress: progress.map(progressDto) });
      }

      onlyParameters(url, []);
      const submission = parseSubmission(await readJson(request));
      const requestHash = await submissionHash(submission);
      // Replays work even if the level was subsequently retired or updated.
      const existing = await store.findAttempt(user.id, submission.submissionId, token);
      if (existing) {
        if (existing.request_hash !== requestHash) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This submissionId was already used with different answers.");
        const rows = await store.getProgress(user.id, token, existing.game_id);
        const progress = rows.find((row) => row.level_id === existing.level_id && row.level_version === existing.level_version);
        if (!progress) throw new ApiError(503, "PROGRESS_UNAVAILABLE", "Saved progress is temporarily unavailable.");
        return json(resultDto({ attempt: existing, progress, replayed: true }));
      }
      const game = await store.getGame(submission.gameId);
      if (!game) throw new ApiError(404, "GAME_NOT_FOUND", "Game not found.");
      const notReady = () => new ApiError(409, "GAME_NOT_READY", "This game's answer rules have not been configured yet.");
      if (game.status !== "active" || game.grader_key === null || !graders.has(game.grader_key)) throw notReady();
      const level = await store.getGradingLevel(submission.levelId, submission.levelVersion);
      if (!level) throw new ApiError(404, "LEVEL_NOT_FOUND", "Published exercise version not found.");
      if (level.game_id !== game.id) throw new ApiError(400, "LEVEL_GAME_MISMATCH", "The level does not belong to this game.");
      // A level may override its game's default grader (for example, guided-step lessons in memory-map).
      const grader = graders.get(level.grader_key);
      if (!grader) throw notReady();
      const result = grader.grade(level.public_config, level.solution, submission.answer);
      const recorded = await store.recordAttempt({ userId: user.id, submission, requestHash, revision: level.revision, result });
      return json(resultDto(recorded), recorded.replayed ? 200 : 201);
    } catch (error) {
      const safe = error instanceof ApiError ? error : new ApiError(500, "INTERNAL_ERROR", "The request could not be completed.");
      if (safe.status >= 500) options.logError?.({ requestId, code: safe.code });
      if (safe.status === 429) headers.set("Retry-After", "60");
      return json({ error: { code: safe.code, message: safe.message, requestId } }, safe.status);
    }
  };
}
