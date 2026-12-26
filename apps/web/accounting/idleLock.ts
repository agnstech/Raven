export const idleMinutes = [0, 5, 10, 15, 30, 60];

export type AccessStatus = {
  enabled: boolean;
  locked: boolean;
  service?: boolean;
  idleMinutes: number;
  remainingMs: number;
  canExtend: boolean;
};
