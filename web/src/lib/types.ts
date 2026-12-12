export type ChairStatus =
  | 'IDLE'
  | 'MAYBE_ACTIVE'
  | 'ACTIVE'
  | 'MAYBE_FINISHED'
  | 'OFFLINE'
  | 'ERROR'
  | 'MAINTENANCE';

export interface ChairCardData {
  id: string;
  name: string;
  displayName: string | null;
  status: ChairStatus;
  powerWatts: number;
  isOnline: boolean;
  sessionStartedAt: string | null;
  elapsedSeconds: number;
  warning: string | null;
}

export interface TodayStats {
  expectedRevenue: number;
  sessionsCount: number;
  activeChairs: number;
  offlineChairs: number;
}

export interface OpenShift {
  id: string;
  staffMemberName: string;
  startedAt: string;
  endedAt?: string | null;
  scheduledEndAt?: string | null;
}

export interface AutoShiftCheckResult {
  opened: boolean;
  closed: boolean;
  closedIds: string[];
  openFound: boolean;
  activeShiftId: string | null;
  message: string;
  checkedAt: string;
  openedCount?: number;
  closedCount?: number;
}

export interface ShiftAutomationStatus {
  autoShiftEnabled: boolean;
  intervalMs: number;
  shopOpenTime: string;
  shopCloseTime: string;
  timezone: string;
  allowMultipleOpenShifts: boolean;
  lastRunAt: string | null;
  lastResult: AutoShiftCheckResult | null;
  lastError: string | null;
}

export interface DashboardState {
  serverTime: string;
  connection: 'mock' | 'live';
  todayStats: TodayStats;
  openShift: OpenShift | null;
  chairs: ChairCardData[];
}

// ── Chair detail ───────────────────────────────────────────────────────────────

export interface ChairCurrentSession {
  id: string;
  startedAt: string;
  elapsedSeconds: number;
  startedAtLabel: string;
}

export interface ChairDetailStats {
  sessionsCount: number;
  completedSessionsCount: number;
  activeSessionsCount: number;
  expectedRevenue: number;
  correctedRevenue: number;
  finalRevenue: number;
  totalDurationSeconds: number;
  averageDurationSeconds: number;
}

export interface ChairRecentSession {
  id: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  expectedAmount: number | null;
  correctedAmount: number | null;
  finalAmount: number | null;
  billingStatus: string;
  matchedPlanName: string | null;
  shiftId: string | null;
  anomalyType: string | null;
}

export interface ChairEvent {
  id: string;
  eventType: string;
  powerWatts: number | null;
  message: string | null;
  createdAt: string;
}

export interface ChairOverview {
  chair: {
    id: string;
    name: string;
    displayName: string | null;
    status: ChairStatus;
    powerWatts: number;
    isOnline: boolean;
    relayIsOn: boolean | null;
    lastSyncedAt: string | null;
    currentSession: ChairCurrentSession | null;
  };
  today: ChairDetailStats;
  month: ChairDetailStats;
  recentSessions: ChairRecentSession[];
  events: ChairEvent[];
}

export interface ChairSessionsResponse {
  items: ChairRecentSession[];
  total: number;
  page: number;
  limit: number;
}

// ── Settings ───────────────────────────────────────────────────────────────────

export interface ChairDetectionConfig {
  id: string;
  startThresholdWatts: number;
  stopThresholdWatts: number;
  startConfirmSeconds: number;
  stopConfirmSeconds: number;
  activationDelaySeconds: number;
  baselinePowerWatts: number | null;
  version: number;
}

export interface SettingsChair {
  id: string;
  name: string;
  displayName: string | null;
  shellyDeviceIdMasked: string | null;
  shellyChannel: number | null;
  status: ChairStatus;
  isEnabled: boolean;
  isOnline: boolean;
  currentPowerWatts: number;
  lastSyncedAt: string | null;
  detectionConfig: ChairDetectionConfig | null;
}

export interface PricingPlan {
  id: string;
  name: string;
  durationSeconds: number;
  priceAmount: number;
  currency: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface PricingRule {
  id: string;
  roundingMode: 'NEAREST_PLAN' | 'NEXT_PLAN' | 'EXACT_MINUTES';
  graceSeconds: number;
  minimumBillableSeconds: number;
  minimumPlanId: string | null;
  overtimePolicy: 'NEXT_PLAN' | 'EXTRA_MINUTE' | 'ANOMALY';
  extraMinutePrice: number | null;
  isActive: boolean;
  minimumPlan: { id: string; name: string; durationSeconds: number; priceAmount: number } | null;
  createdAt: string;
}

export interface StaffMember {
  id: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  notes: string | null;
  createdAt: string;
  archivedAt?: string | null;
  archiveReason?: string | null;
  isArchived?: boolean;
  canHardDelete?: boolean;
  hardDeleteBlockers?: string[];
}

export type SettingsUserRole = 'OWNER' | 'ADMIN' | 'ASSISTANT';

export interface SettingsUser {
  id: string;
  name: string;
  email: string;
  role: SettingsUserRole;
  staffMemberId: string | null;
  staffMember: { id: string; name: string; isActive: boolean } | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface ShellyDevice {
  chairName: string;
  deviceIdConfigured: boolean;
  deviceIdMasked: string | null;
}

export interface SystemSettings {
  appTimezone: string;
  syncIntervalMs: number;
  simulationEnabled: boolean;
  shelly: {
    serverUrlConfigured: boolean;
    authKeyConfigured: boolean;
    devices: ShellyDevice[];
  };
  database: { connected: boolean };
}

export interface RevenueStats {
  period: string;
  labels: string[];
  revenue: number[];
  sessions: number[];
  totalRevenue: number;
  totalSessions: number;
}

// ── Prime & Bonus ──────────────────────────────────────────────────────────────

export type CommissionType = 'PERCENTAGE' | 'FIXED_AMOUNT';

export interface ShiftTypeSetting {
  id: string;
  name: string;
  label: string | null;
  startTime: string;
  endTime: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  archivedAt?: string | null;
  archiveReason?: string | null;
  isArchived?: boolean;
  canHardDelete?: boolean;
  hardDeleteBlockers?: string[];
}

export interface CommissionRuleSetting {
  id: string;
  pricingPlanId: string;
  pricingPlanName: string;
  pricingPlanPrice: number;
  type: CommissionType;
  value: number;
  isActive: boolean;
  validFrom: string;
  validTo: string | null;
  createdAt: string;
}

export interface TargetBonusRuleSetting {
  id: string;
  shiftTypeId: string;
  shiftTypeLabel: string;
  targetAmount: number;
  bonusAmount: number;
  isActive: boolean;
  validFrom: string;
  validTo: string | null;
  createdAt: string;
}

export interface PrimeSettingsSummary {
  shiftTypes: ShiftTypeSetting[];
  pricingPlans: PricingPlan[];
  commissionRules: CommissionRuleSetting[];
  targetBonusRules: TargetBonusRuleSetting[];
}

// ── Shift Planning ─────────────────────────────────────────────────────────────

export interface StaffScheduleItem {
  id: string;
  staffMemberId: string;
  staffMemberName: string;
  shiftTypeId: string | null;
  shiftTypeName?: string | null;
  shiftTypeLabel: string | null;
  startTime: string | null;
  endTime: string | null;
  isOff: boolean;
  isActive: boolean;
  notes: string | null;
  cashAccountId?: string | null;
  cashAccountCode?: string | null;
  cashAccountName?: string | null;
  createdAt?: string;
  archivedAt?: string | null;
  archiveReason?: string | null;
  isArchived?: boolean;
  canHardDelete?: boolean;
  hardDeleteBlockers?: string[];
}

export interface WeeklyScheduleDay {
  dayOfWeek: number;
  label: string;
  items: StaffScheduleItem[];
}

export type TodayShiftStatus = 'upcoming' | 'active' | 'completed' | 'rest';

export interface TodayShiftSuggestion {
  scheduleId: string;
  staffMemberId: string;
  staffMemberName: string;
  shiftTypeId: string | null;
  shiftTypeLabel: string | null;
  startTime: string | null;
  endTime: string | null;
  status: TodayShiftStatus;
  shiftId: string | null;
}

// ── Home Dashboard ─────────────────────────────────────────────────────────────

export interface HomeDashboardFilters {
  preset:        string;   // today | yesterday | week | month | year | custom
  from:          string;
  to:            string;
  period:       'all' | 'matin' | 'soir' | 'custom';
  periodStart?:  string;
  periodEnd?:    string;
  chair:         string;
  staffMemberId: string;
  shiftTypeId:   string;
  shiftId:       string;
  status:        string;   // all | ACTIVE | COMPLETED | PENDING | CORRECTED | ANOMALY
  chartPeriod:  'day' | 'week' | 'month' | 'year';
}

export interface DashboardFilterOptions {
  chairs:       Array<{ id: string; name: string; displayName: string | null }>;
  staffMembers: Array<{ id: string; name: string }>;
  shiftTypes:   Array<{ id: string; label: string }>;
  shifts:       Array<{
    id: string; label: string; staffMemberName: string | null;
    shiftTypeLabel: string | null; status: string;
  }>;
}

export interface DashboardCurrentShift {
  id:              string;
  staffMemberName: string | null;
  shiftTypeLabel:  string | null;
  startedAt:       string;
  scheduledEndAt:  string | null;
  grossRevenue:    number;
  totalPrime:      number;
  netRevenue:      number;
}

export interface HomeSummary {
  grossRevenue:           number;
  netRevenue:             number;
  sessionsCount:          number;
  completedSessionsCount: number;
  activeSessionsCount:    number;
  pendingSessionsCount:   number;
  correctedSessionsCount: number;
  outOfRuleSessionsCount: number;
  activeChairs:           number;
  offlineChairs:          number;
  totalPrime:             number;
}

export interface HomeLiveChair {
  id: string;
  name: string;
  displayName: string | null;
  status: ChairStatus;
  powerWatts: number;
  isOnline: boolean;
  warning: string | null;
}

export interface HomeTotalsByChair {
  chairId: string;
  chairName: string;
  displayName: string | null;
  sessionsCount: number;
  completedSessionsCount: number;
  activeSessionsCount: number;
  outOfRuleSessionsCount: number;
  revenue: number;
  durationTotalSeconds: number;
  plans: Array<{ label: string; count: number; revenue: number }>;
}

export interface HomePrimeRevenue {
  grossRevenue:                    number;
  planCommission:                  number;
  targetBonus:                     number;
  manualBonus:                     number;
  totalPrime:                      number;
  netRevenue:                      number;
  isEstimated:                     boolean;
  eligibleCommissionSessionsCount: number;
  excludedCommissionSessionsCount: number;
  pendingSessionsCount:            number;
}

export interface HomeRevenueChart {
  period: string;
  labels: string[];
  revenue: number[];
  sessions: number[];
  totalRevenue: number;
  totalSessions: number;
}

export interface HomeRecentSession {
  id:               string;
  chairName:        string;
  staffMemberName:  string | null;
  shiftTypeLabel:   string | null;
  startedAt:        string;
  endedAt:          string | null;
  durationSeconds:  number | null;
  status:           string;
  matchedPlanId:    string | null;
  matchedPlanName:  string | null;
  amount:           number;   // finalAmount for backward compat
  finalAmount:      number;
  expectedAmount:   number | null;
  correctedAmount:  number | null;
  correctionReason: string | null;
  anomalyType:      string | null;
  billingStatus:    string;
  isOutOfRule:      boolean;
}

// ── Session detail (from GET /api/sessions/:id) ────────────────────────────────

export interface SessionDetail {
  id: string;
  chairId: string;
  chairName: string;
  chairDisplayName: string | null;
  status: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  matchedPlanName: string | null;
  matchedPlanId: string | null;
  expectedAmount: number | null;
  correctedAmount: number | null;
  finalAmount: number;
  billingStatus: string;
  anomalyType: string | null;
  correctionReason: string | null;
  correctedAt: string | null;
  notes: string | null;
}

// ── Session settings (from GET /api/settings/session) ─────────────────────────

export interface SessionSettings {
  minimumBillableSeconds: number;
  graceSeconds: number;
  roundingMode: 'NEAREST_PLAN' | 'NEXT_PLAN' | 'EXACT_MINUTES';
  overtimePolicy: 'NEXT_PLAN' | 'EXTRA_MINUTE' | 'ANOMALY';
  extraMinutePrice: number | null;
  minimumPlanId: string | null;
  minimumPlan: { id: string; name: string; durationSeconds: number; priceAmount: number } | null;
  allowManualSessionCorrection: boolean;
  correctionReasonRequired: boolean;
}

export interface SessionCorrectionPayload {
  correctedAmount?: number;
  correctionReason?: string;
  notes?: string;
  clearCorrection?: boolean;
}

export interface HomeSessionsTable {
  items: HomeRecentSession[];
  total: number;
}

export interface HomeDashboardResponse {
  filters:        HomeDashboardFilters;
  filterOptions:  DashboardFilterOptions;
  currentShift:   DashboardCurrentShift | null;
  summary:        HomeSummary;
  liveChairs:     HomeLiveChair[];
  totalsByChair:  HomeTotalsByChair[];
  primeRevenue:   HomePrimeRevenue;
  revenueChart:   HomeRevenueChart;
  sessionsTable:  HomeSessionsTable;
}

// ── Assistant (read-only) ──────────────────────────────────────────────────────

export interface AssistantStaffInfo {
  id: string;
  name: string;
}

export interface AssistantMeResponse {
  user: {
    id: string;
    name: string;
    email: string;
    role: 'ASSISTANT';
  };
  staffMember: AssistantStaffInfo;
}

export interface AssistantCurrentShift {
  id: string;
  shiftTypeLabel: string | null;
  status: string;
  startedAt: string;
  scheduledEndAt: string | null;
}

export interface AssistantSummary {
  grossRevenue: number;
  planCommission: number;
  targetBonus: number;
  manualBonus: number;
  totalPrime: number;
  netRevenue: number;
  sessionsCount: number;
  completedSessionsCount: number;
  pendingSessionsCount: number;
  correctedSessionsCount: number;
  outOfRuleSessionsCount: number;
}

export interface AssistantSessionRow {
  id: string;
  chairName: string;
  status?: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  matchedPlanId?: string | null;
  matchedPlanName: string | null;
  expectedAmount: number;
  correctedAmount: number | null;
  finalAmount: number;
  billingStatus: string;
  anomalyType: string | null;
  correctionReason: string | null;
}

export interface AssistantAlert {
  type: string;
  message: string;
  sessionId?: string;
}

export interface AssistantDashboardResponse {
  date: string;
  staffMember: AssistantStaffInfo;
  currentShift: AssistantCurrentShift | null;
  shopOpenShift?: AssistantShopOpenShift | null;
  selfStartShiftEnabled?: boolean;
  availableShiftTypes?: AssistantShiftTypeOption[];
  summary: AssistantSummary;
  sessions: AssistantSessionRow[];
  alerts: AssistantAlert[];
}

export interface AssistantShopOpenShift {
  id: string;
  staffMember: AssistantStaffInfo;
  shiftTypeLabel: string | null;
  status: string;
  startedAt: string;
  isOwn: boolean;
}

export interface AssistantShiftTypeOption {
  id: string;
  name: string;
  label: string | null;
  startTime: string;
  endTime: string;
}

export interface AssistantShiftTypesResponse {
  ok: boolean;
  items: AssistantShiftTypeOption[];
}

export interface AssistantStartShiftResponse {
  ok: true;
  shift: {
    id: string;
    status: string;
    startedAt: string;
    businessDate: string | null;
    scheduledEndAt: string | null;
    staffMember: AssistantStaffInfo;
    shiftType: { id: string; label: string | null; name: string };
  };
}

export interface AssistantCloseShiftResponse {
  ok: true;
  shift: {
    id: string;
    status: string;
    endedAt: string | null;
  };
}

export interface AssistantSessionsListResponse {
  date: string;
  staffMember: AssistantStaffInfo;
  sessions: AssistantSessionRow[];
  page: number;
  limit: number;
  total: number;
}

// ── Session modification requests (plan and/or paid amount) ───────────────────

export type SessionPlanChangeRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface SessionPlanChangeRequest {
  id: string;
  status: SessionPlanChangeRequestStatus;
  reason: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** True when the request includes a plan change. */
  hasPlanChange: boolean;
  /** True when the request includes a paid-amount change (incl. 0 DH). */
  hasPaidChange: boolean;
  originalPlanId: string | null;
  originalPlanName: string | null;
  originalDurationSeconds: number | null;
  originalDurationMinutes: number | null;
  originalExpectedAmount: number | null;
  requestedPlanId: string | null;
  requestedPlanName: string | null;
  requestedDurationSeconds: number | null;
  requestedDurationMinutes: number | null;
  requestedExpectedAmount: number | null;
  /** Snapshot of session.correctedAmount (= paidAmount) at request time. */
  originalPaidAmount: number | null;
  /**
   * Requested paid amount. null = no paid change.
   * 0 is a valid requested paid amount (séance offerte).
   */
  requestedPaidAmount: number | null;
  requestedBy: {
    id: string;
    name: string;
    email: string;
    role: string;
  } | null;
  reviewedBy: {
    id: string;
    name: string;
    email: string;
    role: string;
  } | null;
  session: {
    id: string;
    status: string;
    startedAt: string;
    endedAt: string | null;
    durationSeconds: number | null;
    matchedPlanId: string | null;
    expectedAmount: number | null;
    correctedAmount: number | null;
    /** Alias of correctedAmount — montant réellement encaissé. */
    paidAmount: number | null;
    finalAmount: number;
    remainingAmount: number;
    chairId: string;
    chairName: string;
    chairDisplayName: string | null;
    staffMember: { id: string; name: string } | null;
  };
}

export interface SessionPlanChangeResult {
  ok: boolean;
  session: SessionDetail & { remainingAmount?: number; paidAmount?: number | null };
  request: SessionPlanChangeRequest;
}

export interface CreateSessionModificationPayload {
  requestedPlanId?: string;
  /** 0 DH is valid. Omit the field to leave paid amount unchanged. */
  requestedPaidAmount?: number;
  reason: string;
}

// ── Cash balance correction requests ──────────────────────────────────────────

export type CashChangeRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface CashChangeRequest {
  id: string;
  cashAccountId: string;
  requestedByUserId: string | null;
  reviewedByUserId: string | null;
  originalBalance: number;
  desiredBalance: number;
  reason: string;
  status: CashChangeRequestStatus;
  reviewNote: string | null;
  reviewedAt: string | null;
  cashAccountUpdatedAtAtRequest: string;
  appliedMovementId: string | null;
  createdAt: string;
  updatedAt: string;
  cashAccount: {
    id: string;
    code: string;
    name: string;
    currentBalance: number;
    staffMemberId: string | null;
    staffMemberName: string | null;
  };
  requestedBy: { id: string; name: string; role: string } | null;
  reviewedBy: { id: string; name: string; role: string } | null;
  appliedMovement: {
    id: string;
    type: string;
    amount: number;
    balanceBefore: number;
    balanceAfter: number;
    createdAt: string;
  } | null;
}

// ── Cash accounts (physical tills — Caisse 1 / Caisse 2) ───────────────────────

export type CashMovementType =
  | 'INITIAL_BALANCE'
  | 'SESSION_PAYMENT'
  | 'MANUAL_INCOME'
  | 'WITHDRAWAL'
  | 'ADMIN_ADJUSTMENT'
  | 'CORRECTION'
  | 'REVERSAL'
  | 'PRIME_DEDUCTION';

/** Physical till row from GET /api/cash/accounts */
export interface CashAccountRow {
  cashAccountId: string;
  code: string;
  name: string;
  isActive: boolean;
  /** Real cash in the till — never filtered by staff */
  physicalBalance: number;
  /** Current staff assignment on this till (nullable) */
  staffMemberId: string | null;
  staffMemberName: string | null;
  openingBalance: number;
  /** Net session payments today (SESSION_PAYMENT + corrections) */
  sessionIncome?: number;
  /** Sum of PRIME_DEDUCTION today (negative in ledger) */
  primeDeductions?: number;
  incomes: number;
  withdrawals: number;
  adjustments: number;
  /** Net till balance (after session income and prime deductions) */
  currentBalance: number;
}

export interface CashAccountsListResponse {
  ok: boolean;
  businessDate: string;
  /** Caisse 1 + Caisse 2 physical balances */
  storeTotal: number;
  accounts: CashAccountRow[];
}

export interface CashAccountDetailResponse {
  ok: boolean;
  cashAccountId: string;
  code: string;
  name: string;
  isActive: boolean;
  staffMemberId: string | null;
  staffMemberName: string | null;
  businessDate: string;
  physicalBalance: number;
  currentBalance: number;
  today: {
    openingBalance: number;
    sessionIncome?: number;
    primeDeductions?: number;
    incomes: number;
    withdrawals: number;
    adjustments: number;
    currentBalance: number;
  };
}

export interface CashMovementItem {
  id: string;
  cashAccountId?: string;
  type: CashMovementType;
  label: string;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  referenceType: string | null;
  referenceId: string | null;
  reason: string | null;
  createdById: string | null;
  createdByName: string | null;
  /** Attribution fille (optional — till-level moves may be null) */
  staffMemberId?: string | null;
  staffMemberName?: string | null;
  createdAt: string;
}

export interface CashMovementsResponse {
  ok: boolean;
  items: CashMovementItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** Owner-only plain-French operations timeline. */
export type OpsIconKind =
  | 'ok'
  | 'wifi'
  | 'server'
  | 'power'
  | 'no_shift'
  | 'review'
  | 'shift'
  | 'edit';

export type OpsSeverity = 'info' | 'warning' | 'problem';

export interface OperationsHistoryItem {
  id: string;
  at: string;
  atMs: number;
  chairName: string | null;
  text: string;
  icon: OpsIconKind;
  severity: OpsSeverity;
}

export interface OperationsHistoryResponse {
  ok: boolean;
  from: string;
  to: string;
  chairs: Array<{ id: string; name: string }>;
  items: OperationsHistoryItem[];
}

export interface DiagnosticChairLive {
  id: string;
  name: string;
  displayName: string | null;
  status: string;
  isOnline: boolean;
  lastSeenAt: string | null;
  currentPowerWatts: number | null;
  relayIsOn: boolean | null;
  offlineSince: string | null;
  activeSession: {
    id: string;
    startedAt: string;
    anomalyType: string | null;
  } | null;
}

export interface DiagnosticTimelineEvent {
  id: string;
  at: string;
  chairId: string;
  chairName: string;
  eventType: string;
  labelFr: string;
  powerWatts: number | null;
  message: string | null;
  sessionId: string | null;
}

export interface DiagnosticNetworkChair {
  chairId: string;
  chairName: string;
  offlineCount: number;
  totalOfflineMs: number;
  totalOfflineLabel: string;
  longestOfflineMs: number;
  longestOfflineLabel: string;
}

export interface DiagnosticAnomaly {
  id: string;
  chairId: string;
  chairName: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  anomalyType: string | null;
  billingStatus: string;
  status: string;
  causeProbable: string;
  causeKind: string;
}

export interface DiagnosticResponse {
  ok: boolean;
  generatedAt: string;
  from: string;
  to: string;
  networkDays: number;
  chairs: DiagnosticChairLive[];
  timeline: DiagnosticTimelineEvent[];
  network: {
    days: number;
    from: string;
    chairs: DiagnosticNetworkChair[];
  };
  poller: {
    lastPollAt: string | null;
    processStartedAt: string;
    uptimeSeconds: number;
    gaps: Array<{
      id: string;
      at: string;
      gapMs: number | null;
      gapLabel: string | null;
      message: string | null;
    }>;
    heartbeats: Array<{ id: string; at: string; message: string | null }>;
  };
  anomalies: DiagnosticAnomaly[];
}
