import type { Language } from "./i18n.js";
import type { CustomPermissionsMap, PermissionKey } from "../shared/permissions.js";

export type Role = "management" | "kids_cashier" | "cafe_cashier";
export type NetworkState = "connecting" | "reconnecting" | "syncing" | "online" | "offline" | "error";
export type NoticeType = "success" | "error" | "info" | "warning";

export interface User {
  id: string;
  email: string | null;
  username?: string | null;
  name: string;
  role: Role;
  isOwner?: boolean;
  permissions?: PermissionKey[];
  customPermissions?: CustomPermissionsMap | null;
  hasLocalPassword?: boolean;
  authMethod?: "local" | "email" | "supabase";
  createdAt?: string;
}

export interface OnlineMember {
  userId: string;
  name: string;
  role: Role;
  username?: string | null;
  page?: string;
  onlineAt: string;
}

export interface Notice {
  id: string;
  message: string;
  type: NoticeType;
}

export interface AppData {
  bootstrap?: any;
  tickets: any[];
  menu: { categories: any[]; items: any[] };
  orders: any[];
  tables?: any[];
  memberships: { enabled: boolean; plans: any[]; memberships: any[] };
  customers: any[];
  shifts: any[];
  inventory: any[];
  wasteReport?: any;
  users: any[];
  invites: any[];
  messages: any[];
  report?: any;
  imports: any[];
  audit: any[];
}

export interface RefreshOutcome {
  complete: boolean;
  failed: Array<keyof AppData>;
}

export interface ViewProps {
  user: User;
  data: AppData;
  lang: Language;
  text: (key: string) => string;
  network: NetworkState;
  refresh: () => Promise<RefreshOutcome>;
  notify: (message: string, type?: NoticeType) => void;
  onlineStaff?: OnlineMember[];
  currentPage?: string;
  globalSearch?: string;
  onClearGlobalSearch?: () => void;
  onNavigate?: (page: string) => void;
}
