export type Status = 'call' | 'demo' | 'given' | 'changes' | 'redemo' | 'closed' | 'rejected';
export type Temperature = '' | 'hot' | 'warm' | 'cold';
export type ActivityKind = 'created' | 'note' | 'call' | 'status' | 'followup';

export interface Activity {
  k: ActivityKind;
  x: string;
  t: number;
  /** Name of the teammate who did it. */
  by?: string;
}

export type Role = 'owner' | 'admin' | 'sales' | 'demo' | 'support' | 'partner' | 'viewer';

export interface AppUser {
  uid: string;
  name: string;
  loginId: string;
  role: Role;
  active: boolean;
  /** For referral partners: the reference-giver name their leads carry. */
  refName?: string | null;
  createdAt?: number;
  createdBy?: string;
  /** Custom role, when one is given; `role` is then that role's base. */
  roleId?: string | null;
  /** Module levels copied from the custom role (0 none to 3 full). */
  mods?: Partial<Record<string, 0 | 1 | 2 | 3>> | null;
}

export interface CustomRole {
  id: string;
  name: string;
  /** Built-in role whose lead access this role works like. */
  base: Role;
  mods: Partial<Record<string, 0 | 1 | 2 | 3>>;
  createdAt?: number;
}

export interface Lead {
  id: string;
  name: string;
  ph: string;
  co?: string;
  city?: string;
  email?: string;
  /** Software the lead is interested in buying. */
  sw?: string;
  src?: string;
  /** Reference giver (who passed us the lead). */
  ref?: string;
  temp?: Temperature;
  val?: number | null;
  st: Status;
  dd?: string | null;
  dt?: string | null;
  dtype?: 'offline' | 'online' | null;
  loc?: string | null;
  pay?: 'cheque' | 'cash' | 'upi' | null;
  amt?: number | null;
  cd?: string | null;
  fu?: string | null;
  createdAt?: number;
  touchedAt?: number;
  demoAt?: number;
  givenAt?: number;
  lostAt?: number;
  wonAt?: number;
  lastCall?: number;
  rejectReason?: string | null;
  rejectNotes?: string | null;
  /** Texora firm code of this lead's demo or live account. */
  texoraFirm?: string | null;
  texoraAt?: number;
  accountant?: string;
  /** Software the lead uses today, e.g. "Equal + Chandni". */
  curSw?: string;
  biz?: string;
  act?: Activity[];
  /** User who owns the lead (sales executive, or owner/admin). */
  assignedTo?: string | null;
  /** User who gives the demo. */
  demoBy?: string | null;
  createdBy?: string | null;
  /** Referral partner's user id, when the lead came through one. */
  refUid?: string | null;
}

export type LeadData = Omit<Lead, 'id'>;

export type MasterType = 'acc' | 'ref' | 'sw' | 'biz';

export interface Master {
  id?: string;
  t: MasterType;
  name: string;
  phone?: string;
  createdAt?: number;
  pending?: boolean;
}
