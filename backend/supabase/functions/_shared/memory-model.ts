// Snapshot contract for a future Lobster adapter.
export type Address = `0x${string}`;
export type MemoryValue =
  | { kind: "integer"; value: string }
  | { kind: "pointer"; address: Address; targetId: string | null; byteOffset: number }
  | { kind: "null_pointer" }
  | { kind: "uninitialized" };

export interface MemoryObject {
  id: string;
  label: string;
  cppType: string;
  region: "stack" | "heap";
  address: Address;
  byteSize: number;
  lifetime: "live" | "destroyed";
  value: MemoryValue;
}

export interface MemoryAllocation {
  id: string;
  baseAddress: Address;
  byteSize: number;
  state: "live" | "freed";
  elementIds: string[];
}

export interface MemorySnapshot {
  checkpointId: string;
  engine: { name: string; version: string };
  sourceLine: number;
  objects: MemoryObject[];
  allocations: MemoryAllocation[];
}

export interface SnapshotProvider {
  snapshot(checkpointId: string): MemorySnapshot;
}
