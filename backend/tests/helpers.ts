import { readFileSync } from "node:fs";
import type { BackendStore, Game, GradingLevel, InstructorLevel, Leaderboard, Progress, RecordAttempt, RecordedAttempt, SaveLevelDraft, StoredAttempt, Submission, UserRole } from "../supabase/functions/_shared/contracts.ts";

export const USER_A = "11111111-1111-4111-8111-111111111111";
export const USER_B = "22222222-2222-4222-8222-222222222222";
export const REQUEST_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const REVISION = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const seed = readFileSync(new URL("../supabase/seed.sql", import.meta.url), "utf8");
export const config = JSON.parse(seed.match(/\$json\$([\s\S]+?)\$json\$/)![1]!) as Record<string, unknown>;
export const solution = JSON.parse(seed.match(/'(\{"schemaVersion":1,"expected":.+\})'::jsonb/)![1]!) as { schemaVersion: number; expected: { slotId: string; value: string }[] };
export const level: GradingLevel = {
  id: "memory-map-01", version: 1, game_id: "memory-map", title: "Stack, heap and pointers",
  sort_order: 1, revision: REVISION, grader_key: "memory-map", public_config: config, solution,
};
export const games: Game[] = [
  { id: "memory-map", title: "Memory Mapper", description: "Memory puzzles", status: "active", grader_key: "memory-map", sort_order: 1 },
  { id: "treasure-map", title: "Point the Way to Treasure", description: "Pointer puzzles", status: "active", grader_key: "pick-target", sort_order: 2 },
  { id: "game-3", title: "Game 3", description: "Pending", status: "planned", grader_key: null, sort_order: 3 },
];

export function submission(overrides: Partial<Submission> = {}): Submission {
  return { submissionId: REQUEST_ID, gameId: "memory-map", levelId: "memory-map-01", levelVersion: 1,
    answer: { placements: solution.expected.map((entry) => ({ ...entry })) }, ...overrides };
}

export class FakeStore implements BackendStore {
  games = structuredClone(games);
  gradingLevel: GradingLevel | null = structuredClone(level);
  attempts = new Map<string, StoredAttempt>();
  progress = new Map<string, Progress>();
  writes = 0;
  authTokens: string[] = [];
  progressUsers: string[] = [];
  failure: Error | null = null;
  fail() { if (this.failure) throw this.failure; }
  async listGames() { this.fail(); return this.games; }
  async getGame(id: string) { return this.games.find((game) => game.id === id) ?? null; }
  async listLevels(gameId: string) { return gameId === "memory-map" ? [this.publicLevel()] : []; }
  publicLevel() {
    const { revision: _revision, grader_key: _grader, solution: _solution, ...publicLevel } = level;
    return structuredClone(publicLevel);
  }
  async getLevel(id: string, version?: number) { return id === level.id && (version === undefined || version === 1) ? this.publicLevel() : null; }
  async authenticate(token: string) { this.authTokens.push(token); return token === "user-a" ? { id: USER_A } : token === "user-b" ? { id: USER_B } : null; }
  async findAttempt(userId: string, id: string, _token: string) { return this.attempts.get(userId + id) ?? null; }
  async getProgress(userId: string, _token: string, gameId?: string) {
    this.progressUsers.push(userId);
    return [...this.progress.entries()].filter(([key, row]) => key.startsWith(userId) && (gameId === undefined || row.game_id === gameId)).map(([, row]) => row);
  }
  async getGradingLevel(id: string, version: number) { return this.gradingLevel?.id === id && this.gradingLevel.version === version ? this.gradingLevel : null; }
  role: UserRole | null = "student";
  async getRole() { return this.role; }
  async listInstructorLevels(): Promise<InstructorLevel[]> { return []; }
  leaderboard: Leaderboard = { games: [{ id: "memory-map", title: "Memory Mapper" }], entries: [], you: null };
  async getLeaderboard() { return this.leaderboard; }
  private instructorLevel(id: string): InstructorLevel { return { id, version: 1, status: "draft", title: "t", objective: "", lesson: {}, authoring: {}, publishedVersion: null, updatedAt: "" }; }
  async saveLevelDraft(input: SaveLevelDraft) { return this.instructorLevel(input.levelId); }
  async publishLevel(_userId: string, id: string) { return this.instructorLevel(id); }
  async retireLevel(_userId: string, id: string) { return this.instructorLevel(id); }
  async recordAttempt(input: RecordAttempt): Promise<RecordedAttempt> {
    this.fail(); this.writes++;
    const row: StoredAttempt = {
      id: crypto.randomUUID(), submission_id: input.submission.submissionId,
      game_id: input.submission.gameId, level_id: input.submission.levelId,
      level_version: input.submission.levelVersion, request_hash: input.requestHash,
      result: input.result, created_at: new Date().toISOString(),
    };
    const progress: Progress = {
      game_id: row.game_id, level_id: row.level_id, level_version: row.level_version,
      completed: input.result.correct, best_score: input.result.score, last_score: input.result.score,
      attempt_count: 1, first_completed_at: input.result.correct ? row.created_at : null, updated_at: row.created_at,
    };
    this.attempts.set(input.userId + row.submission_id, row);
    this.progress.set(input.userId + row.level_id, progress);
    return { attempt: row, progress, replayed: false };
  }
}

export function request(path: string, body?: unknown, token?: string, origin?: string): Request {
  return new Request("http://localhost/functions/v1/game-api" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(origin ? { Origin: origin } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export const guidedSeed = readFileSync(new URL("../supabase/seed-guided.sql", import.meta.url), "utf8");
export interface GuidedSeedLevel { id: string; version: number; config: Record<string, unknown>; solution: { steps: { line: number; choice: string; target: string; errors: Record<string, string>; choices: string[]; hint: string; targetError?: string }[] } }
// Reads the generated levels back out of the committed SQL.
export const guidedLevels: GuidedSeedLevel[] = [...guidedSeed.matchAll(
  /'(guided-[a-z0-9-]+)', (\d+), 'memory-map',[^\n]*\n {2}\$json\$(.+?)\$json\$::jsonb[\s\S]+?\$json\$(.+?)\$json\$::jsonb/g,
)].map((match) => ({ id: match[1]!, version: Number(match[2]), config: JSON.parse(match[3]!), solution: JSON.parse(match[4]!) }));

// Self-contained guided lesson for unit tests, independent of content/puzzles.json.
export const guidedFixture = {
  config: { kind: "guided-step", lessonId: "fixture", title: "Fixture lesson", stepCount: 3 },
  solution: { steps: [
    { line: 2, choice: "int x = 5", target: "frame:main", errors: {}, choices: ["int x = 5", "int x = 6", "delete x"], hint: "x is local." },
    { line: 3, choice: "new int(7)", target: "heap", errors: { 1: "Brackets allocate an array.", 3: "Values are not addresses." },
      choices: ["new int(7)", "new int[7]", "int(7)", "p = 7"], hint: "new allocates.", targetError: "Allocations do not live in a frame." },
    { line: 4, choice: "delete p", target: "heap:0", errors: { 1: "This frees an array." }, choices: ["delete p", "delete[] p"], hint: "" },
  ] },
};
// First seeded step with an authored wrong-choice message, for tests that need real content.
export function seededStepWithError() {
  for (const level of guidedLevels) {
    const stepIndex = level.solution.steps.findIndex((step) => Object.keys(step.errors).length > 0);
    if (stepIndex >= 0) {
      const step = level.solution.steps[stepIndex]!, key = Object.keys(step.errors)[0]!;
      return { level, stepIndex, step, wrongChoice: step.choices[Number(key)]!, wrongMessage: step.errors[key]!,
        score: Math.round(100 * (stepIndex + 1) / level.solution.steps.length) };
    }
  }
  throw new Error("No seeded guided step has an authored error message.");
}
