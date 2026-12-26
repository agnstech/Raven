import type { Member } from "./members.ts";

export type WorkspaceSession = {
  member?: Member;
  id: string;
  current: boolean;
  created: number;
  lastActivity: number;
  expires: number;
};
