export interface Game {
  id: string;
  title: string;
  description: string;
  status: "active" | "planned";
  grader_key: string | null;
  sort_order: number;
}

export interface PublicLevel {
  id: string;
  version: number;
  game_id: string;
  title: string;
  sort_order: number;
  public_config: Record<string, unknown>;
}

export interface GradingLevel extends PublicLevel {
  revision: string;
  grader_key: string;
  solution: unknown;
}

export interface Submission {
  submissionId: string;
  gameId: string;
  levelId: string;
  levelVersion: number;
  answer: Record<string, unknown>;
}

export type CellStatus = "correct" | "misplaced" | "wrong_type" | "missing";
export interface CellFeedback {
  slotId: string;
  status: CellStatus;
  message: string;
}

export interface MemoryFeedback extends Record<string, unknown> {
  kind: "memory-map";
  correctCount: number;
  totalCount: number;
  cells: CellFeedback[];
}

export type GuidedStepStatus = "correct" | "wrong_choice" | "wrong_target" | "unknown_choice";
export interface GuidedStepFeedback extends Record<string, unknown> {
  kind: "guided-step";
  stepIndex: number;
  stepCount: number;
  status: GuidedStepStatus;
  message: string;
}

export interface PickTargetFeedback extends Record<string, unknown> {
  kind: "pick-target";
  choice: string;
  status: "correct" | "wrong_target";
  message: string;
}

export interface LeakFixFeedback extends Record<string, unknown> {
  kind: "leak-fix";
  status: "compile_error" | "runtime_error" | "leaked" | "removed_allocation" | "wrong_result" | "correct";
  message: string;
  leaks: { type: string; size: number; line: number | null }[];
}

export interface Grade<TFeedback extends Record<string, unknown> = Record<string, unknown>> {
  correct: boolean;
  score: number;
  feedback: TFeedback;
}

export interface Progress {
  level_id: string;
  level_version: number;
  game_id: string;
  completed: boolean;
  best_score: number;
  last_score: number;
  attempt_count: number;
  first_completed_at: string | null;
  updated_at: string;
}

export interface StoredAttempt {
  id: string;
  submission_id: string;
  game_id: string;
  level_id: string;
  level_version: number;
  request_hash: string;
  result: Grade;
  created_at: string;
}

export interface RecordAttempt {
  userId: string;
  submission: Submission;
  requestHash: string;
  revision: string;
  result: Grade;
}

export interface RecordedAttempt {
  attempt: StoredAttempt;
  progress: Progress;
  replayed: boolean;
}

// Each grader validates its own config, solution, and answer schemas.
export interface GameGrader {
  readonly key: string;
  grade(config: unknown, solution: unknown, answer: unknown): Grade;
}

export type UserRole = "student" | "instructor" | "admin";

export interface InstructorLevel {
  id: string;
  gameId?: string;
  version: number;
  status: "draft" | "published" | "retired";
  title: string;
  objective: string;
  lesson: unknown;
  authoring: unknown;
  publishedVersion: number | null;
  updatedAt: string;
}

export interface SaveLevelDraft {
  userId: string;
  levelId: string;
  create: boolean;
  gameId: string;
  title: string;
  publicConfig: Record<string, unknown>;
  solution: Record<string, unknown>;
  authoring: Record<string, unknown>;
}

export interface LeaderboardEntry {
  rank: number;
  name: string;
  total: number;
  byGame: Record<string, number>;
  isYou: boolean;
}

export interface Leaderboard {
  games: { id: string; title: string }[];
  entries: LeaderboardEntry[];
  you: LeaderboardEntry | null;
}

export interface BackendStore {
  listGames(): Promise<Game[]>;
  getGame(id: string): Promise<Game | null>;
  listLevels(gameId: string): Promise<PublicLevel[]>;
  getLevel(id: string, version?: number): Promise<PublicLevel | null>;
  authenticate(token: string): Promise<{ id: string } | null>;
  findAttempt(userId: string, submissionId: string, token: string): Promise<StoredAttempt | null>;
  getProgress(userId: string, token: string, gameId?: string): Promise<Progress[]>;
  getGradingLevel(id: string, version: number): Promise<GradingLevel | null>;
  recordAttempt(input: RecordAttempt): Promise<RecordedAttempt>;
  getRole(userId: string): Promise<UserRole | null>;
  listInstructorLevels(userId: string): Promise<InstructorLevel[]>;
  saveLevelDraft(input: SaveLevelDraft): Promise<InstructorLevel>;
  publishLevel(userId: string, levelId: string): Promise<InstructorLevel>;
  retireLevel(userId: string, levelId: string): Promise<InstructorLevel>;
  getLeaderboard(userId: string): Promise<Leaderboard>;
}
