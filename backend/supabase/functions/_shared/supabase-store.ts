import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BackendStore, Game, GradingLevel, InstructorLevel, Leaderboard, Progress, PublicLevel, RecordAttempt, RecordedAttempt, StoredAttempt, UserRole } from "./contracts.ts";
import { ApiError } from "./errors.ts";

const PUBLIC_LEVEL_FIELDS = "id,version,game_id,title,sort_order,public_config";
const PROGRESS_FIELDS = "level_id,level_version,game_id,completed,best_score,last_score,attempt_count,first_completed_at,updated_at";
const ATTEMPT_FIELDS = "id,submission_id,game_id,level_id,level_version,request_hash,result,created_at";
const GAME_FIELDS = "id,title,description,status,grader_key,sort_order";

interface Settings {
  url: string;
  publishableKey: string;
  secretKey: string;
  fetch?: typeof fetch;
}

// Maps known RPC exceptions to safe API errors; anything else is a generic database failure.
export function databaseFailure(error: { message?: string } | null): void {
  if (!error) return;
  const known: Record<string, [number, string, string]> = {
    IDEMPOTENCY_CONFLICT: [409, "IDEMPOTENCY_CONFLICT", "This submissionId was already used with different answers."],
    LEVEL_CHANGED: [409, "LEVEL_CHANGED", "The exercise changed while grading. Reload it and submit with a new submissionId."],
    LEVEL_NOT_AVAILABLE: [409, "LEVEL_NOT_AVAILABLE", "This exercise version is no longer available."],
    SUBMISSION_RATE_LIMIT: [429, "SUBMISSION_RATE_LIMIT", "Wait before submitting more answers."],
    PROFILE_NOT_FOUND: [401, "ACCOUNT_NOT_AVAILABLE", "This account is no longer available."],
    NOT_INSTRUCTOR: [403, "NOT_INSTRUCTOR", "Only instructor accounts can manage levels."],
    LEVEL_NOT_OWNED: [404, "LEVEL_NOT_FOUND", "That level does not exist in your account."],
    LEVEL_ID_TAKEN: [409, "LEVEL_ID_TAKEN", "Please try saving again."],
    LEVEL_LIMIT: [409, "LEVEL_LIMIT", "This account has reached its limit of 200 levels."],
  };
  const mapped = known[error.message ?? ""];
  if (mapped) throw new ApiError(...mapped);
  throw new ApiError(503, "DATABASE_UNAVAILABLE", "The database could not complete this request.");
}

export function createSupabaseStore(settings: Settings): BackendStore {
  if (!settings.url || !settings.publishableKey || !settings.secretKey) throw new Error("Supabase URL and server/public keys are required.");
  const client = (key: string, token?: string): SupabaseClient => createClient(settings.url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      ...(settings.fetch ? { fetch: settings.fetch } : {}),
      ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
    },
  });
  const publicClient = client(settings.publishableKey);
  const admin = client(settings.secretKey);
  const caller = (token: string) => client(settings.publishableKey, token);

  return {
    async listGames() {
      const { data, error } = await publicClient.from("games").select(GAME_FIELDS).order("sort_order").order("id");
      databaseFailure(error); return data as Game[];
    },
    async getGame(id) {
      const { data, error } = await publicClient.from("games").select(GAME_FIELDS).eq("id", id).maybeSingle();
      databaseFailure(error); return data as Game | null;
    },
    async listLevels(gameId) {
      const { data, error } = await publicClient.from("levels").select(PUBLIC_LEVEL_FIELDS)
        .eq("game_id", gameId).eq("status", "published").order("sort_order").order("id");
      databaseFailure(error); return data as PublicLevel[];
    },
    async getLevel(id, version) {
      let query = publicClient.from("levels").select(PUBLIC_LEVEL_FIELDS).eq("id", id).eq("status", "published");
      if (version !== undefined) query = query.eq("version", version);
      const { data, error } = await query.maybeSingle();
      databaseFailure(error); return data as PublicLevel | null;
    },
    async authenticate(token) {
      const { data, error } = await publicClient.auth.getUser(token);
      if (error && error.status !== undefined && error.status >= 500) throw new ApiError(503, "AUTH_UNAVAILABLE", "Authentication is temporarily unavailable.");
      if (error || !data.user) return null;
      return { id: data.user.id };
    },
    async findAttempt(userId, submissionId, token) {
      const { data, error } = await caller(token).from("attempts").select(ATTEMPT_FIELDS)
        .eq("user_id", userId).eq("submission_id", submissionId).maybeSingle();
      databaseFailure(error); return data as StoredAttempt | null;
    },
    async getProgress(userId, token, gameId) {
      let query = caller(token).from("progress").select(PROGRESS_FIELDS).eq("user_id", userId);
      if (gameId !== undefined) query = query.eq("game_id", gameId);
      const { data, error } = await query.order("level_id").order("level_version");
      databaseFailure(error); return data as Progress[];
    },
    async getGradingLevel(id, version) {
      const { data, error } = await admin.rpc("get_grading_level", { p_level_id: id, p_version: version });
      databaseFailure(error); return data as GradingLevel | null;
    },
    async recordAttempt(input: RecordAttempt) {
      const { submission } = input;
      const { data, error } = await admin.rpc("record_attempt", {
        p_user_id: input.userId, p_submission_id: submission.submissionId,
        p_game_id: submission.gameId, p_level_id: submission.levelId,
        p_level_version: submission.levelVersion, p_revision: input.revision,
        p_request_hash: input.requestHash, p_answer: submission.answer, p_result: input.result,
      });
      databaseFailure(error); return data as RecordedAttempt;
    },
    async getRole(userId) {
      const { data, error } = await admin.from("profiles").select("role").eq("id", userId).maybeSingle();
      databaseFailure(error); return (data as { role: UserRole } | null)?.role ?? null;
    },
    async listInstructorLevels(userId) {
      const { data, error } = await admin.rpc("list_instructor_levels", { p_user_id: userId });
      databaseFailure(error); return data as InstructorLevel[];
    },
    async saveLevelDraft(input) {
      const { data, error } = await admin.rpc("save_level_draft", {
        p_user_id: input.userId, p_level_id: input.levelId, p_create: input.create, p_game_id: input.gameId, p_title: input.title,
        p_public_config: input.publicConfig, p_solution: input.solution, p_authoring: input.authoring,
      });
      databaseFailure(error); return data as InstructorLevel;
    },
    async publishLevel(userId, levelId) {
      const { data, error } = await admin.rpc("publish_level", { p_user_id: userId, p_level_id: levelId });
      databaseFailure(error); return data as InstructorLevel;
    },
    async retireLevel(userId, levelId) {
      const { data, error } = await admin.rpc("retire_level", { p_user_id: userId, p_level_id: levelId });
      databaseFailure(error); return data as InstructorLevel;
    },
    async getLeaderboard(userId) {
      const { data, error } = await admin.rpc("get_leaderboard", { p_user_id: userId });
      databaseFailure(error); return data as Leaderboard;
    },
  };
}
