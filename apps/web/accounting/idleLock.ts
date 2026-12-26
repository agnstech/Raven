export const idleMinutes = [0, 5, 10, 15, 30, 60];

export type AccessStatus = {
  member?: import("./members.ts").Member;
  enabled: boolean;
  locked: boolean;
  service?: boolean;
  idleMinutes: number;
  remainingMs: number;
  canExtend: boolean;
};
