// Types for the backend's TypeScript checks; the implementation is plain JavaScript shared with the browser.
export type LeakStatus = "compile_error" | "runtime_error" | "leaked" | "wrong_result" | "correct";
export interface Leak { id: string; type: string; size: number; line: number | null }
export interface ProgramResult { returned: number | null; returnedValid: boolean; output: string }
export interface LeakCheck {
  passed: boolean;
  unverified?: boolean;
  status: LeakStatus;
  message: string;
  line?: number | null;
  leaks: Leak[];
  heapAddresses?: number[];
  result: ProgramResult | null;
  state: unknown;
}
export function referenceResult(reference: string): ProgramResult;
export function checkLeakFix(source: string, reference: string | ProgramResult | null): LeakCheck;
export function checkLeakLevel(starter: string, solution: string): { ok: boolean; problems: string[]; starter: LeakCheck | null; solution: LeakCheck | null };
