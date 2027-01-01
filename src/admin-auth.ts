import {
  authFetch as firebaseAuthFetch,
  createAccountWithEmail,
  detectExistingFirebaseDbSession,
  ensureFirebaseReady,
  getLoadedFirebaseUser,
  hasFirebaseSessionHint,
  logOut,
  signInWithEmail,
  signInWithFacebook,
  signInWithGoogle,
  subscribeFirebaseAuthState,
} from './lib/firebase.ts';
import {
  getSupabaseAccessToken,
  hasSupabaseSessionHint,
  isSupabaseAuthEnabled,
  signInWithFacebookSupabase,
  signOutSupabase,
  subscribeSupabaseAuthChange,
} from './lib/supabase.ts';

async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (getLoadedFirebaseUser() || hasFirebaseSessionHint()) {
    const rt = await ensureFirebaseReady();
    await rt.auth.authStateReady();
    if (rt.auth.currentUser) {
      return firebaseAuthFetch(input, init);
    }
  }
  const sbToken = await getSupabaseAccessToken();
  if (sbToken) {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${sbToken}`);
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(input, { ...init, headers });
  }
  if (await detectExistingFirebaseDbSession()) {
    const rt = await ensureFirebaseReady();
    await rt.auth.authStateReady();
    if (rt.auth.currentUser) {
      return firebaseAuthFetch(input, init);
    }
  }
  throw new Error('User must be signed in.');
}

interface ParsedApiResponse<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  isJson: boolean;
  isHtml: boolean;
  data: T | null;
  errorMessage: string;
}

async function readJsonResponse<T = Record<string, unknown>>(
  res: Response,
  endpoint: string,
): Promise<ParsedApiResponse<T>> {
  const status = res.status;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();
  const looksHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<HTML') ||
    trimmed.startsWith('<');
  const declaresJson = contentType.includes('application/json') || contentType.includes('+json');
  const canTryParse =
    !looksHtml && trimmed.length > 0 && (declaresJson || trimmed.startsWith('{') || trimmed.startsWith('['));

  if (canTryParse) {
    try {
      const data = JSON.parse(trimmed) as T;
      const rec = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
      const errMsg =
        typeof rec?.['error'] === 'string' && rec['error'].trim()
          ? rec['error'].trim()
          : `Request failed (HTTP ${status || 'unknown'}) on ${endpoint}.`;
      return { ok: res.ok, status, isJson: true, isHtml: false, data, errorMessage: errMsg };
    } catch {
      /* fall through to non-JSON error handling */
    }
  }

  if (looksHtml) {
    return {
      ok: false,
      status,
      isJson: false,
      isHtml: true,
      data: null,
      errorMessage: `Unexpected HTML response (HTTP ${status || 'unknown'}) from ${endpoint}. Please ensure the API server is running and try again.`,
    };
  }

  return {
    ok: false,
    status,
    isJson: false,
    isHtml: false,
    data: null,
    errorMessage: `Unexpected non-JSON response (HTTP ${status || 'unknown'}) from ${endpoint}.`,
  };
}

async function parseJsonOrThrow<T = Record<string, unknown>>(
  res: Response,
  endpoint: string,
  fallbackError: string,
): Promise<T> {
  const parsed = await readJsonResponse<T & { error?: string }>(res, endpoint);
  if (!parsed.ok || !parsed.isJson || !parsed.data) {
    if (parsed.isHtml) {
      throw new Error(
        `Server temporarily unavailable on ${endpoint} (HTTP ${parsed.status || 'gateway'}). Please click Refresh or try again in a moment.`,
      );
    }
    throw new Error(parsed.errorMessage || fallbackError);
  }
  return parsed.data as T;
}

async function authGetJsonWithRetry<T = Record<string, unknown>>(
  endpoint: string,
  fallbackError: string,
): Promise<T> {
  const attempt = async () => {
    const res = await authFetch(endpoint, { cache: 'no-store' });
    return readJsonResponse<T & { error?: string }>(res, endpoint);
  };
  let parsed = await attempt();
  if (!parsed.isJson && (parsed.isHtml || parsed.status === 0 || parsed.status >= 502)) {
    await new Promise((r) => setTimeout(r, 650));
    parsed = await attempt();
  }
  if (!parsed.ok || !parsed.isJson || !parsed.data) {
    if (parsed.isHtml) {
      throw new Error(
        `Temporary server connection issue while loading ${endpoint} (HTTP ${parsed.status || 'gateway'}). Please click Refresh in a moment.`,
      );
    }
    throw new Error(parsed.errorMessage || fallbackError);
  }
  return parsed.data as T;
}

export interface AccessRequestInfo {
  id: number;
  status: 'pending' | 'approved' | 'denied';
  note: string;
  updatedAt: string;
}

export interface AccessRequestRow {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  note: string;
  status: 'pending' | 'approved' | 'denied';
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccessUser {
  id: number;
  email: string;
  displayName: string;
  role: 'super_admin' | 'sub_admin' | 'viewer';
  active: boolean;
  signInProvider?: string;
  isGoogleSignIn?: boolean;
  canAccessCa?: boolean;
  allowedPages: string[];
  grantedBy?: string;
  pending?: boolean;
  updatedAt?: string;
  accessRequest?: AccessRequestInfo | null;
}

export interface AuditLogEntry {
  id: number;
  actorEmail: string;
  action: string;
  target: string;
  details: string;
  createdAt: string;
}

export interface GateCodePairRow {
  id: number;
  label: string;
  code1Hint: string;
  code2Hint: string;
  status: 'active' | 'expired' | 'revoked';
  activeSessions: number;
  expiresAt: string | null;
  createdBy: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedGateCodePair {
  id: number;
  label: string;
  code1: string;
  code2: string;
  code1Hint: string;
  code2Hint: string;
  status: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface GateSessionRow {
  id: number;
  sessionIdPreview: string;
  codePairId: number;
  pairLabel: string;
  volunteerName: string;
  status: 'active' | 'closed' | 'expired' | 'revoked';
  lastSeenAt: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface ParticipantRow {
  id: number;
  ticket_id: string;
  reg_id: string;
  participant_name: string;
  institution_name: string;
  class_batch?: string;
  segments: string[];
  status: 'pending' | 'verified' | 'checked_in' | 'cancelled';
  scanned_at: string | null;
  scanned_by: string | null;
}

export interface SubmissionMeta {
  id: number;
  registrationId: number;
  kind: 'file' | 'drive_link';
  fileName: string;
  mimeType: string;
  fileSize: number;
  driveUrl: string;
  driveFileId?: string;
  directViewUrl?: string;
  createdAt: string;
}

export interface UnifiedTicket {
  ticketId: string;
  passType?: 'solo' | 'team' | 'signature';
  passLabel?: string;
  accessTier?: string;
  participantName: string;
  institutionName: string;
  classBatch: string;
  maskedEmail?: string;
  teamMembers?: string;
  issuedDate?: string;
  totalPaid: number;
  verifiedSegments: {
    title: string;
    category: string;
    amount: number;
    regId?: string;
    segmentId?: string;
  }[];
  checkedIn: boolean;
  scannedAt: string | null;
  scannedBy: string | null;
  qrPayload?: string | null;
  qrDataUrl: string | null;
}

export interface Naf9RegistrationRow {
  id: number;
  regId: string;
  ownerEmail?: string;
  participantName: string;
  institutionName: string;
  classBatch: string;
  division?: string;
  phone: string;
  segmentId: string;
  segmentTitle: string;
  segmentCategory: string;
  passType?: 'solo' | 'team' | 'signature';
  passLabel?: string;
  amount: number;
  paymentMethod: string;
  senderNumber: string;
  trxId: string;
  teamMembers: string;
  status: 'pending' | 'verified' | 'rejected';
  rejectionReason: string;
  ticketId: string | null;
  ticketEmailSentAt?: string | null;
  caReferralCode?: string;
  clubMemberRef?: string;
  referralStatus?: 'none' | 'pending' | 'awarded' | 'reversed';
  awardedPoints?: number;
  pointsAwardedAt?: string | null;
  isLensation: boolean;
  submissions: SubmissionMeta[];
  createdAt: string;
}

export interface PublicReferralFieldHints {
  caRefPlaceholder: string;
  caRefComment: string;
  clubMemberPlaceholder: string;
  clubMemberComment: string;
}

export interface ReferralSettingsConfig extends PublicReferralFieldHints {
  soloPoints: number;
  paidEventPoints: number;
  freeEventPoints: number;
  pointMode: 'max' | 'stack' | 'category_only';
  updatedBy?: string;
  updatedAt?: string | null;
}

export interface ClubMemberReferralRow {
  id: number;
  normalizedName: string;
  memberName: string;
  referralCount: number;
  totalPoints: number;
  segments: Array<{ segmentTitle: string; count: number; points: number }>;
  updatedAt: string;
}

export interface PaymentMethodRow {
  id: number;
  code: string;
  name: string;
  accountNumber: string;
  accountType: string;
  instructions: string;
  requireTrxId: boolean;
  trxMinLen: number;
  trxMaxLen: number;
  trxRegex: string;
  trxPlaceholder: string;
  enabled: boolean;
  sortOrder: number;
}

export interface CaFormFieldConfig {
  label: string;
  placeholder: string;
  required: boolean;
  enabled?: boolean;
}

export interface CaCustomQuestion {
  id: string;
  label: string;
  placeholder: string;
  required: boolean;
  enabled: boolean;
  longText: boolean;
}

export interface CaCustomAnswerEntry {
  label: string;
  answer: string;
}

export interface CaFormFieldsConfig {
  timestampInfo: CaFormFieldConfig;
  email: CaFormFieldConfig;
  fullName: CaFormFieldConfig;
  institutionName: CaFormFieldConfig;
  branch: CaFormFieldConfig;
  educationalLevel: CaFormFieldConfig;
  className: CaFormFieldConfig;
  rollNo: CaFormFieldConfig;
  phone: CaFormFieldConfig;
  whatsappNumber: CaFormFieldConfig;
  facebookUrl: CaFormFieldConfig;
  instagramUrl: CaFormFieldConfig;
  socialFollowers: CaFormFieldConfig;
  previousExperience: CaFormFieldConfig;
  caAchievement: CaFormFieldConfig;
  estimatedParticipants: CaFormFieldConfig;
  institutionalClubs: CaFormFieldConfig;
  extraCurricularActivities: CaFormFieldConfig;
  photo: CaFormFieldConfig;
  obacMemberRef: CaFormFieldConfig;
  acknowledgement: CaFormFieldConfig;
}

export interface CaSettingsConfig {
  emailSubject: string;
  emailBodyTemplate: string;
  fbGroupUrl: string;
  formTitle: string;
  formSubtitle: string;
  submitButtonText: string;
  photoWarningText: string;
  photoConfirmText: string;
  acknowledgementText: string;
  formFieldsConfig: CaFormFieldsConfig;
  customQuestions: CaCustomQuestion[];
}

export interface SheetsBackupSyncStatus {
  configured: boolean;
  state: 'idle' | 'syncing' | 'ok' | 'error';
  lastSyncAt: string | null;
  lastError: string | null;
  lastRowCount: number;
}

export interface CaRegistrationRow {
  id: number;
  caCode: string | null;
  ownerEmail: string;
  fullName: string;
  institutionName: string;
  institutionCode: string;
  branch: string;
  educationalLevel: string;
  className: string;
  rollNo: string;
  phone: string;
  whatsappNumber: string;
  facebookUrl: string;
  instagramUrl: string;
  socialFollowers: string;
  previousExperience: string;
  caAchievement: string;
  estimatedParticipants: string;
  institutionalClubs: string;
  extraCurricularActivities: string;
  obacMemberRef?: string;
  hasObacMemberRef?: boolean;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  customAnswers: Record<string, CaCustomAnswerEntry>;
  hasPhoto: boolean;
  photoMime: string;
  photoFileId?: string;
  photoUrl?: string;
  photoDirectUrl?: string;
  photoFileName?: string;
  photoFileSize?: number;
  status: 'submitted' | 'selected' | 'rejected';
  rejectionReason?: string;
  selectionMessage?: string;
  fbGroupUrl?: string;
  emailSentAt: string | null;
  caSelectionEmailSentAt: string | null;
  selectedBy: string | null;
  selectedAt: string | null;
  createdAt: string;
  updatedAt: string;
  referralCount?: number;
  totalPoints?: number;
}

export interface CaConflictPayload {
  error: string;
  code?: string;
  ca?: CaRegistrationRow | null;
}

export interface CreatedScannerOperator {
  id: string;
  scanner_id: string;
  operator_name: string;
  gate_location: string;
  status: 'active' | 'inactive' | 'revoked';
  pin: string;
  created_at: string;
}

export interface ScannerOperatorRow {
  id: string;
  scanner_id: string;
  operator_name: string;
  gate_location: string;
  status: 'active' | 'inactive' | 'revoked';
  failed_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  last_scan_at: string | null;
  created_by: string;
  revoked_at: string | null;
  revoked_reason: string;
  created_at: string;
  updated_at: string;
  total_scans: number;
  active_sessions: number;
}

export interface ScannerCheckinRow {
  id: string;
  ticket_id: string;
  entry_scope: 'daily_entry' | 'single_festival_entry';
  entry_date: string;
  gate_location: string;
  scanner_operator_id: string | null;
  operator_code: string;
  operator_name: string;
  checked_in_at: string;
  participant_name: string;
  institution_name: string;
}

declare global {
  interface Window {
    NDOBAC_SCANNER: {
      openModal: () => Promise<void>;
      getToken: () => string;
      clearToken: () => void;
      login: (scannerId: string, pin: string) => Promise<{ status: number; body: Record<string, unknown> }>;
      logout: () => Promise<void>;
      me: () => Promise<{ status: number; body: Record<string, unknown> }>;
      verify: (
        qrPayload: string,
        entryScope: 'daily_entry' | 'single_festival_entry',
      ) => Promise<{ status: number; body: Record<string, unknown> }>;
      confirm: (verificationToken: string) => Promise<{ status: number; body: Record<string, unknown> }>;
    };
    NDOBAC_AUTH: {
      signIn: () => Promise<AccessUser>;
      signInFacebook: () => Promise<AccessUser | null>;
      signInEmail: (email: string, password: string) => Promise<AccessUser>;
      registerEmail: (email: string, password: string, displayName?: string) => Promise<AccessUser>;
      signOut: () => Promise<void>;
      getMe: () => Promise<AccessUser | null>;
      getCurrentUser: () => AccessUser | null;
      listUsers: () => Promise<AccessUser[]>;
      saveUser: (email: string, allowedPages: string[], active: boolean) => Promise<AccessUser>;
      revokeUser: (id: number) => Promise<void>;
      requestAccess: (note: string) => Promise<AccessRequestInfo>;
      listAccessRequests: () => Promise<{ requests: AccessRequestRow[]; pendingCount: number }>;
      approveAccessRequest: (id: number, allowedPages: string[]) => Promise<void>;
      denyAccessRequest: (id: number) => Promise<void>;
      listAudit: () => Promise<AuditLogEntry[]>;
      getGateOverview: () => Promise<{ pairs: GateCodePairRow[]; sessions: GateSessionRow[] }>;
      createGateCodes: (label: string, expiresInHours: number | null) => Promise<CreatedGateCodePair>;
      revokeGateCodes: (pairId: number) => Promise<void>;
      listScannerOperators: () => Promise<ScannerOperatorRow[]>;
      createScannerOperator: (payload: {
        operatorName: string;
        gateLocation: string;
        customScannerId?: string;
        customPin?: string;
      }) => Promise<CreatedScannerOperator>;
      setScannerOperatorStatus: (
        id: string,
        status: 'active' | 'inactive' | 'revoked',
        reason?: string,
      ) => Promise<{ id: string; scanner_id: string; status: string }>;
      listScannerCheckins: (limit?: number) => Promise<ScannerCheckinRow[]>;
      listParticipants: (params?: {
        page?: number;
        pageSize?: number;
        search?: string;
        status?: string;
      }) => Promise<{
        stats: { total: number; checkedIn: number; pending: number };
        pagination?: { page: number; pageSize: number; total: number; totalPages: number };
        participants: ParticipantRow[];
      }>;
      createParticipant: (payload: {
        participantName: string;
        institutionName: string;
        segments: string[];
        email?: string;
        phone?: string;
      }) => Promise<{ pass: ParticipantRow; qr_data_url: string }>;
      getParticipantQr: (ticketId: string) => Promise<string>;
      getMyRegistrations: () => Promise<{
        user: { email: string; displayName: string };
        tickets: UnifiedTicket[];
        ticket: UnifiedTicket | null;
        registrations: Naf9RegistrationRow[];
      }>;
      registerNaf9: (payload: {
        segmentId: string;
        segmentTitle: string;
        segmentCategory: string;
        amount: number;
        name: string;
        institution: string;
        classBatch: string;
        phone: string;
        method: string;
        senderNumber: string;
        trxId: string;
        team: string;
        caReferralCode?: string;
        clubMemberRef?: string;
        subCategory?: string;
        gender?: string;
      }) => Promise<{ id: number; regId: string; division?: string; status: string }>;
      getPublicReferralFieldHints: () => Promise<PublicReferralFieldHints>;
      verifyCaCode: (code: string) => Promise<{
        valid: boolean;
        code: string;
        caName?: string;
        institution?: string;
        message?: string;
      }>;
      resubmitPayment: (regDbId: number, method: string, senderNumber: string, trxId: string) => Promise<void>;
      uploadDirectToGas: (
        params: {
          type: 'ca' | 'lensation';
          file: File;
          regId?: number;
          name?: string;
          institution?: string;
        },
        onProgress?: (percent: number, statusText: string) => void,
      ) => Promise<{
        fileId: string;
        fileUrl: string;
        directViewUrl: string;
        fileName: string;
        mimeType: string;
        fileSize: number;
      }>;
      uploadLensationFile: (
        regDbId: number,
        file: File,
        onProgress?: (percent: number, statusText: string) => void,
      ) => Promise<SubmissionMeta>;
      saveLensationDrive: (
        regDbId: number,
        driveUrlOrMeta:
          | string
          | {
              driveUrl?: string;
              fileUrl?: string;
              fileId?: string;
              directViewUrl?: string;
              fileName?: string;
              mimeType?: string;
              fileSize?: number;
            },
      ) => Promise<SubmissionMeta>;
      downloadSubmissionFile: (subId: number, fileName: string) => Promise<void>;
      deleteSubmission: (subId: number) => Promise<void>;
      downloadTicketPdf: (ticket: UnifiedTicket, svgEl?: SVGSVGElement | null) => Promise<void>;
      renderTicketSvg: (container: HTMLElement, ticket: UnifiedTicket) => Promise<void>;
      unmountTicketSvg: (container: HTMLElement) => Promise<void>;
      listPayments: (params?: {
        page?: number;
        pageSize?: number;
        search?: string;
        segment?: string;
        status?: string;
        caCode?: string;
      }) => Promise<{
        summary: {
          grandTotal: number;
          verifiedCount: number;
          pendingCount: number;
          rejectedCount: number;
          totalRegistrations: number;
        };
        pagination?: { page: number; pageSize: number; total: number; totalPages: number };
        segmentBreakdown: { title: string; total: number; paid: number; count?: number }[];
        registrations: Naf9RegistrationRow[];
      }>;
      exportPaymentsCsv: (params?: {
        search?: string;
        segment?: string;
        status?: string;
        caCode?: string;
      }) => Promise<void>;
      verifyPayment: (regDbId: number) => Promise<{
        ok: boolean;
        ticketId: string | null;
        referralAwarded?: boolean;
        referralPoints?: number;
        emailSent?: boolean;
        alreadySent?: boolean;
        emailSkipped?: boolean;
        emailError?: string;
      }>;
      resendTicketEmailAdmin: (regDbId: number) => Promise<{
        ok: boolean;
        ticketId: string | null;
        emailSent: boolean;
        emailSkipped?: boolean;
        emailError?: string;
      }>;
      rejectPayment: (regDbId: number, reason: string) => Promise<void>;
      editPayment: (regDbId: number, patch: Record<string, unknown>) => Promise<void>;
      deletePayment: (regDbId: number) => Promise<void>;
      getPaymentMethods: () => Promise<PaymentMethodRow[]>;
      listAllPaymentMethods: () => Promise<PaymentMethodRow[]>;
      createPaymentMethod: (payload: Partial<PaymentMethodRow>) => Promise<PaymentMethodRow>;
      updatePaymentMethod: (id: number, patch: Partial<PaymentMethodRow>) => Promise<PaymentMethodRow>;
      deletePaymentMethod: (id: number) => Promise<void>;
      fetchSections: () => Promise<Record<string, unknown>>;
      saveSection: (key: string, data: Record<string, unknown>) => Promise<{ ok: boolean; status: number; error?: string }>;
      listCustomPagesAdmin: () => Promise<Array<{ key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }>>;
      createCustomPageAdmin: (payload: { label: string; slug?: string; title?: string; subtitle?: string; showInNav?: boolean; showInFooter?: boolean }) => Promise<{ page: { key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }; pages: Array<{ key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }> }>;
      updateCustomPageMetaAdmin: (key: string, patch: { label?: string; title?: string; subtitle?: string; showInNav?: boolean; showInFooter?: boolean }) => Promise<{ page: { key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }; pages: Array<{ key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }> }>;
      deleteCustomPageAdmin: (key: string) => Promise<Array<{ key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }>>;
      getPublicCaSettings: () => Promise<{
        formTitle: string;
        formSubtitle: string;
        submitButtonText: string;
        formFieldsConfig: CaSettingsConfig['formFieldsConfig'];
        photoWarningText: string;
        photoConfirmText: string;
        acknowledgementText: string;
        customQuestions: CaCustomQuestion[];
      }>;
      getMyCaRegistration: () => Promise<CaRegistrationRow | null>;
      fetchMyCaPhotoUrl: () => Promise<string | null>;
      registerCampusAmbassador: (payload: {
        fullName: string;
        institutionName: string;
        branch?: string;
        educationalLevel: string;
        className?: string;
        rollNo?: string;
        phone: string;
        whatsappNumber: string;
        facebookUrl: string;
        instagramUrl?: string;
        socialFollowers?: string;
        previousExperience?: string;
        caAchievement?: string;
        estimatedParticipants?: string;
        institutionalClubs?: string;
        extraCurricularActivities?: string;
        obacMemberRef?: string;
        acknowledged: boolean;
        customAnswers?: Record<string, string>;
        photoBase64?: string;
        photoMime?: string;
        photoFileId?: string;
        photoUrl?: string;
        photoDirectUrl?: string;
        photoFileName?: string;
        photoFileSize?: number;
      }) => Promise<CaRegistrationRow>;
      updateMyCaRegistration: (payload: {
        fullName: string;
        branch?: string;
        educationalLevel: string;
        className?: string;
        rollNo?: string;
        phone?: string;
        whatsappNumber?: string;
        facebookUrl?: string;
        instagramUrl?: string;
        socialFollowers?: string;
        previousExperience?: string;
        caAchievement?: string;
        estimatedParticipants?: string;
        institutionalClubs?: string;
        extraCurricularActivities?: string;
        customAnswers?: Record<string, string>;
        photoBase64?: string;
        photoMime?: string;
        photoFileId?: string;
        photoUrl?: string;
        photoDirectUrl?: string;
        photoFileName?: string;
        photoFileSize?: number;
      }) => Promise<CaRegistrationRow>;
      listCaRegistrations: () => Promise<CaRegistrationRow[]>;
      exportCaExcelAdmin: () => Promise<void>;
      getCaSheetsBackupStatusAdmin: () => Promise<SheetsBackupSyncStatus>;
      syncCaSheetsBackupAdmin: () => Promise<SheetsBackupSyncStatus>;
      fetchAdminCaPhotoUrl: (id: number) => Promise<string | null>;
      editCaAdmin: (
        id: number,
        patch: {
          fullName?: string;
          institutionName?: string;
          branch?: string;
          educationalLevel?: string;
          className?: string;
          rollNo?: string;
          phone?: string;
          whatsappNumber?: string;
          facebookUrl?: string;
          instagramUrl?: string;
          socialFollowers?: string;
          previousExperience?: string;
          caAchievement?: string;
          estimatedParticipants?: string;
          institutionalClubs?: string;
          extraCurricularActivities?: string;
          obacMemberRef?: string;
        },
      ) => Promise<CaRegistrationRow>;
      selectCaAdmin: (id: number) => Promise<{
        ca: CaRegistrationRow;
        emailSent: boolean;
        alreadySent?: boolean;
        emailSkipped?: boolean;
        emailError?: string;
      }>;
      resendCaEmailAdmin: (id: number) => Promise<{
        ca: CaRegistrationRow;
        emailSent: boolean;
        emailSkipped?: boolean;
        emailError?: string;
      }>;
      rejectCaAdmin: (id: number, reason?: string) => Promise<CaRegistrationRow>;
      getCaSettingsAdmin: () => Promise<CaSettingsConfig>;
      saveCaSettingsAdmin: (settings: Partial<CaSettingsConfig>) => Promise<CaSettingsConfig>;
      getReferralSettingsAdmin: () => Promise<ReferralSettingsConfig>;
      saveReferralSettingsAdmin: (payload: Partial<ReferralSettingsConfig>) => Promise<ReferralSettingsConfig>;
      listClubMemberReferralsAdmin: () => Promise<ClubMemberReferralRow[]>;
      recalculateReferralPointsAdmin: () => Promise<{
        ok: boolean;
        awardedRegistrations: number;
        totalPointsAwarded: number;
        casWithReferrals: number;
        clubMembersCount: number;
        pointMode: string;
      }>;
      onUserChange: (cb: (u: AccessUser | null) => void) => void;
    };
  }
}

let cachedUser: AccessUser | null = null;
let lastMeFetchedAt = 0;
let inFlightMe: Promise<AccessUser | null> | null = null;
let meEndpointMissing = false;
let sectionsEndpointMissing = false;
const listeners: Array<(u: AccessUser | null) => void> = [];

// Short-lived public config cache + in-flight request deduplication
const inFlightRequests = new Map<string, Promise<unknown>>();
const timedCache = new Map<string, { exp: number; val: unknown }>();

function coalesceRequest<T>(
  key: string,
  fn: () => Promise<T>,
  ttlMs = 0,
): Promise<T> {
  if (ttlMs > 0) {
    const hit = timedCache.get(key);
    if (hit && hit.exp > Date.now()) {
      return Promise.resolve(hit.val as T);
    }
  }
  const existing = inFlightRequests.get(key);
  if (existing) return existing as Promise<T>;
  const promise = fn()
    .then((val) => {
      if (ttlMs > 0) timedCache.set(key, { exp: Date.now() + ttlMs, val });
      return val;
    })
    .finally(() => {
      inFlightRequests.delete(key);
    });
  inFlightRequests.set(key, promise);
  return promise;
}

function invalidateCache(prefix: string): void {
  for (const k of timedCache.keys()) {
    if (k.startsWith(prefix)) timedCache.delete(k);
  }
}

function notify(u: AccessUser | null) {
  cachedUser = u;
  for (const fn of listeners) {
    try { fn(u); } catch { /* ignore listener errors */ }
  }
}

let lastMeError = '';

function fetchMeFromServer(force = false): Promise<AccessUser | null> {
  if (meEndpointMissing && !force) {
    return Promise.resolve(null);
  }
  if (!force && cachedUser && Date.now() - lastMeFetchedAt < 2500) {
    return Promise.resolve(cachedUser);
  }
  if (force) {
    meEndpointMissing = false;
    lastMeError = '';
  }
  if (inFlightMe) return inFlightMe;
  inFlightMe = (async () => {
    try {
      let hasFirebase = Boolean(getLoadedFirebaseUser());
      if (!hasFirebase && (force || hasFirebaseSessionHint() || (await detectExistingFirebaseDbSession()))) {
        const rt = await ensureFirebaseReady();
        await rt.auth.authStateReady();
        hasFirebase = Boolean(rt.auth.currentUser);
      }
      const sbToken = hasFirebase ? null : await getSupabaseAccessToken();
      if (!hasFirebase && !sbToken) {
        lastMeFetchedAt = 0;
        notify(null);
        return null;
      }
      const res = await authFetch('/api/auth/me');
      if (res.status === 404) {
        meEndpointMissing = true;
        lastMeFetchedAt = 0;
        lastMeError = 'Auth endpoint (/api/auth/me) returned 404.';
        notify(null);
        return null;
      }
      const parsed = await readJsonResponse<{ user?: AccessUser | null; error?: string }>(res, '/api/auth/me');
      if (!parsed.ok || !parsed.isJson) {
        lastMeFetchedAt = 0;
        lastMeError = parsed.errorMessage || `Server returned HTTP ${res.status} on /api/auth/me.`;
        notify(null);
        return null;
      }
      meEndpointMissing = false;
      lastMeError = '';
      lastMeFetchedAt = Date.now();
      const u = (parsed.data?.user ?? null) as AccessUser | null;
      notify(u);
      return u;
    } catch (err) {
      lastMeFetchedAt = 0;
      lastMeError = err instanceof Error ? err.message : 'Network error verifying session with server.';
      notify(null);
      return null;
    } finally {
      inFlightMe = null;
    }
  })();
  return inFlightMe;
}

subscribeFirebaseAuthState((fbUser) => {
  if (fbUser) {
    void fetchMeFromServer();
  } else {
    void getSupabaseAccessToken().then((tok) => {
      if (tok) void fetchMeFromServer();
      else {
        lastMeFetchedAt = 0;
        notify(null);
      }
    });
  }
});

// Defer session restoration until browser is idle after first paint (0 SDK cost for anonymous visitors)
const scheduleIdleSessionCheck = () => {
  const run = () => {
    if (hasSupabaseSessionHint()) {
      void subscribeSupabaseAuthChange((hasSession) => {
        if (hasSession) {
          void fetchMeFromServer();
        } else if (!getLoadedFirebaseUser()) {
          lastMeFetchedAt = 0;
          notify(null);
        }
      });
      void fetchMeFromServer();
    }
    void detectExistingFirebaseDbSession().then((hasFb) => {
      if (hasFb) {
        void ensureFirebaseReady();
      }
    });
  };
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void })
    .requestIdleCallback;
  if (typeof ric === 'function') {
    ric(run, { timeout: 900 });
  } else {
    setTimeout(run, 180);
  }
};
scheduleIdleSessionCheck();

window.NDOBAC_AUTH = {
  async signIn() {
    await signInWithGoogle();
    const me = await fetchMeFromServer(true);
    if (!me) throw new Error(lastMeError || 'Could not verify your account with the server.');
    return me;
  },
  async signInFacebook() {
    if (await isSupabaseAuthEnabled()) {
      await signInWithFacebookSupabase();
      return null;
    }
    await signInWithFacebook();
    const me = await fetchMeFromServer(true);
    if (!me) throw new Error(lastMeError || 'Could not verify your Facebook account with the server.');
    return me;
  },
  async signInEmail(email: string, password: string) {
    await signInWithEmail(email, password);
    const me = await fetchMeFromServer(true);
    if (!me) throw new Error(lastMeError || 'Could not verify your account with the server.');
    return me;
  },
  async registerEmail(email: string, password: string, displayName = '') {
    await createAccountWithEmail(email, password, displayName);
    const me = await fetchMeFromServer(true);
    if (!me) throw new Error(lastMeError || 'Could not verify your new account with the server.');
    return me;
  },
  async signOut() {
    meEndpointMissing = false;
    lastMeFetchedAt = 0;
    inFlightRequests.delete('naf9:my-regs');
    inFlightRequests.delete('ca:my-reg');
    await Promise.allSettled([logOut(), signOutSupabase()]);
    notify(null);
  },
  async getMe() {
    return fetchMeFromServer();
  },
  getCurrentUser() {
    return cachedUser;
  },
  async listUsers() {
    const res = await authFetch('/api/admin/users');
    const body = await parseJsonOrThrow<{ users?: AccessUser[] }>(res, '/api/admin/users', 'Failed to load access list.');
    return (body.users || []) as AccessUser[];
  },
  async saveUser(email: string, allowedPages: string[], active: boolean) {
    const res = await authFetch('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({ email, allowedPages, active }),
    });
    const body = await parseJsonOrThrow<{ user: AccessUser }>(res, '/api/admin/users', 'Failed to save permissions.');
    return body.user;
  },
  async revokeUser(id: number) {
    const res = await authFetch(`/api/admin/users/${id}`, { method: 'DELETE' });
    await parseJsonOrThrow(res, `/api/admin/users/${id}`, 'Failed to revoke access.');
  },
  async requestAccess(note: string) {
    const res = await authFetch('/api/auth/request-access', {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
    const body = await parseJsonOrThrow<{ accessRequest: AccessRequestInfo }>(res, '/api/auth/request-access', 'Failed to submit access request.');
    return body.accessRequest;
  },
  async listAccessRequests() {
    const res = await authFetch('/api/admin/requests');
    const body = await parseJsonOrThrow<{ requests?: AccessRequestRow[]; pendingCount?: number }>(res, '/api/admin/requests', 'Failed to load access requests.');
    return {
      requests: (body.requests || []) as AccessRequestRow[],
      pendingCount: Number(body.pendingCount || 0),
    };
  },
  async approveAccessRequest(id: number, allowedPages: string[]) {
    const res = await authFetch(`/api/admin/requests/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ allowedPages }),
    });
    await parseJsonOrThrow(res, `/api/admin/requests/${id}/approve`, 'Failed to approve request.');
  },
  async denyAccessRequest(id: number) {
    const res = await authFetch(`/api/admin/requests/${id}/deny`, { method: 'POST' });
    await parseJsonOrThrow(res, `/api/admin/requests/${id}/deny`, 'Failed to deny request.');
  },
  async listAudit() {
    const res = await authFetch('/api/admin/audit');
    const body = await parseJsonOrThrow<{ logs?: AuditLogEntry[] }>(res, '/api/admin/audit', 'Failed to load audit log.');
    return (body.logs || []) as AuditLogEntry[];
  },
  async getGateOverview() {
    const res = await authFetch('/api/admin/gate');
    const body = await parseJsonOrThrow<{ pairs?: GateCodePairRow[]; sessions?: GateSessionRow[] }>(res, '/api/admin/gate', 'Failed to load gate access codes.');
    return {
      pairs: (body.pairs || []) as GateCodePairRow[],
      sessions: (body.sessions || []) as GateSessionRow[],
    };
  },
  async createGateCodes(label: string, expiresInHours: number | null) {
    const res = await authFetch('/api/admin/gate/codes', {
      method: 'POST',
      body: JSON.stringify({ label, expiresInHours }),
    });
    const body = await parseJsonOrThrow<{ pair: CreatedGateCodePair }>(res, '/api/admin/gate/codes', 'Failed to generate access codes.');
    return body.pair;
  },
  async revokeGateCodes(pairId: number) {
    const res = await authFetch(`/api/admin/gate/codes/${pairId}/revoke`, { method: 'POST' });
    await parseJsonOrThrow(res, `/api/admin/gate/codes/${pairId}/revoke`, 'Failed to revoke access code pair.');
  },
  async listParticipants(params?: { page?: number; pageSize?: number; search?: string; status?: string }) {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params?.search) qs.set('search', params.search);
    if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
    const url = `/api/admin/participants${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await authFetch(url);
    const body = await parseJsonOrThrow<{
      stats: { total: number; checkedIn: number; pending: number };
      pagination?: { page: number; pageSize: number; total: number; totalPages: number };
      participants?: ParticipantRow[];
    }>(res, url, 'Failed to load participants.');
    return {
      stats: body.stats,
      pagination: body.pagination,
      participants: (body.participants || []) as ParticipantRow[],
    };
  },
  async createParticipant(payload) {
    const res = await authFetch('/api/admin/participants', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const body = await parseJsonOrThrow<{ pass: ParticipantRow; qr_data_url?: string }>(res, '/api/admin/participants', 'Failed to create participant pass.');
    return { pass: body.pass, qr_data_url: String(body.qr_data_url || '') };
  },
  async getParticipantQr(ticketId: string) {
    const res = await authFetch(`/api/admin/participants/${encodeURIComponent(ticketId)}/qr`);
    const body = await parseJsonOrThrow<{ qr_data_url?: string }>(res, '/api/admin/participants/qr', 'Failed to generate QR pass.');
    return String(body.qr_data_url || '');
  },
  async getMyRegistrations() {
    return coalesceRequest('naf9:my-regs', async () => {
      return authGetJsonWithRetry<{
        user: { email: string; displayName: string };
        tickets: UnifiedTicket[];
        ticket: UnifiedTicket | null;
        registrations: Naf9RegistrationRow[];
      }>('/api/naf9/my-registrations', 'Failed to load registrations.');
    });
  },
  async registerNaf9(payload) {
    const res = await authFetch('/api/naf9/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const parsed = await readJsonResponse<{ error?: string; id: number; regId: string; division?: string; status: string }>(
      res,
      '/api/naf9/register',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to submit registration.');
    }
    return parsed.data;
  },
  async getPublicReferralFieldHints() {
    return coalesceRequest(
      'public:referral-fields',
      async () => {
        const res = await fetch('/api/naf9/referral-fields');
        const parsed = await readJsonResponse<PublicReferralFieldHints & { error?: string }>(
          res,
          '/api/naf9/referral-fields',
        );
        if (!parsed.ok || !parsed.isJson || !parsed.data) {
          return {
            caRefPlaceholder: 'e.g. NDC-2027-XXXX (optional)',
            caRefComment: 'Optional: Enter your Campus Ambassador referral code.',
            clubMemberPlaceholder: 'Club member full name (optional)',
            clubMemberComment: 'Optional: Referred by an NDOBAC club member? Write their full name.',
          };
        }
        return parsed.data;
      },
      15000,
    );
  },
  async verifyCaCode(code: string) {
    const normalized = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!normalized) {
      return { valid: false, code: '', message: 'Please enter a CA code to verify.' };
    }
    const res = await fetch('/api/naf9/verify-ca-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: normalized }),
    });
    const parsed = await readJsonResponse<{
      valid?: boolean;
      code?: string;
      caName?: string;
      institution?: string;
      message?: string;
      error?: string;
    }>(res, '/api/naf9/verify-ca-code');
    if (res.status === 429) {
      return { valid: false, code: normalized, message: parsed.errorMessage || 'Too many checks. Wait a moment.' };
    }
    if (!parsed.data || !parsed.data.valid) {
      return {
        valid: false,
        code: normalized,
        message: parsed.data?.message || parsed.errorMessage || 'Invalid CA code',
      };
    }
    return {
      valid: true,
      code: parsed.data.code || normalized,
      caName: parsed.data.caName || '',
      institution: parsed.data.institution || '',
    };
  },
  async resubmitPayment(regDbId: number, method: string, senderNumber: string, trxId: string) {
    const res = await authFetch(`/api/naf9/registrations/${regDbId}/resubmit`, {
      method: 'POST',
      body: JSON.stringify({ method, senderNumber, trxId }),
    });
    await parseJsonOrThrow(res, `/api/naf9/registrations/${regDbId}/resubmit`, 'Failed to resubmit payment.');
  },
  async uploadDirectToGas(params, onProgress) {
    const file = params.file;
    if (!file || file.size <= 0) {
      throw new Error('Empty file cannot be uploaded. Please choose a valid file.');
    }

    const mimeType = (file.type || 'application/octet-stream').split(';')[0]!.trim().toLowerCase() || 'application/octet-stream';
    onProgress?.(4, 'Preparing direct Google Drive upload…');

    const cfgRes = await authFetch('/api/uploads/config', {
      method: 'POST',
      body: JSON.stringify({
        type: params.type,
        regId: params.regId,
        name: params.name,
        institution: params.institution,
        originalFileName: file.name || 'upload',
        mimeType,
        fileSize: file.size,
      }),
    });
    const cfgParsed = await readJsonResponse<{
      enabled?: boolean;
      uploadUrl?: string;
      uploadToken?: string;
      uploadId?: string;
      expiresAt?: number;
      fileName?: string;
      mimeType?: string;
      singleMaxBytes?: number;
      chunkRawBytes?: number;
      error?: string;
    }>(cfgRes, '/api/uploads/config');

    if (!cfgParsed.ok || !cfgParsed.data) {
      throw new Error(cfgParsed.errorMessage || 'Could not initialize direct Google Drive upload.');
    }
    if (!cfgParsed.data.enabled || !cfgParsed.data.uploadUrl || !cfgParsed.data.uploadToken) {
      throw new Error(
        cfgParsed.data.error ||
          'Direct Google Drive upload is not configured yet. Please paste a Google Drive link instead.',
      );
    }

    const uploadUrl = cfgParsed.data.uploadUrl;
    if (!/^https:\/\//i.test(uploadUrl)) {
      throw new Error('Upload service URL must use secure https://.');
    }
    const uploadToken = cfgParsed.data.uploadToken;
    const standardizedFileName = cfgParsed.data.fileName || file.name || 'upload';
    const finalMime = cfgParsed.data.mimeType || mimeType;
    const singleMaxBytes = Math.max(512 * 1024, Number(cfgParsed.data.singleMaxBytes) || 4 * 1024 * 1024);
    const chunkRawBytes = Math.max(256 * 1024, Number(cfgParsed.data.chunkRawBytes) || 3 * 1024 * 1024);

    const blobToBase64 = (blob: Blob): Promise<string> =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const raw = String(reader.result || '');
          const comma = raw.indexOf(',');
          resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
        };
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(blob);
      });

    const postToGas = async (payload: Record<string, unknown>) => {
      // text/plain avoids CORS preflight against Google Apps Script Web Apps
      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new Error(`Upload service returned an unexpected response (HTTP ${res.status || 'unknown'}).`);
      }
      if (!res.ok || parsed['ok'] === false) {
        const msg = typeof parsed['error'] === 'string' ? parsed['error'] : 'Direct Drive upload failed.';
        throw new Error(msg);
      }
      return parsed;
    };

    const normalizeGasOutput = (raw: Record<string, unknown>) => {
      const fileId = typeof raw['fileId'] === 'string' ? raw['fileId'].trim() : '';
      const fileUrl =
        typeof raw['fileUrl'] === 'string' && raw['fileUrl'].trim()
          ? raw['fileUrl'].trim()
          : typeof raw['driveUrl'] === 'string' && raw['driveUrl'].trim()
            ? raw['driveUrl'].trim()
            : fileId
              ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`
              : '';
      const rawDirect =
        typeof raw['directViewUrl'] === 'string' && raw['directViewUrl'].trim()
          ? raw['directViewUrl'].trim()
          : fileId
            ? `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}`
            : fileUrl;
      if (!fileUrl || !/^https:\/\//i.test(fileUrl)) {
        throw new Error('Upload service did not return a valid Google Drive file URL.');
      }
      const directViewUrl = /^https:\/\//i.test(rawDirect) ? rawDirect : fileUrl;
      return {
        fileId,
        fileUrl,
        directViewUrl,
        fileName: standardizedFileName,
        mimeType: finalMime,
        fileSize: file.size,
      };
    };

    if (file.size <= singleMaxBytes) {
      onProgress?.(20, 'Reading original file…');
      const base64Data = await blobToBase64(file);
      onProgress?.(55, 'Uploading original quality to Google Drive…');
      const gasRes = await postToGas({
        uploadToken,
        fileSize: file.size,
        base64Data,
      });
      onProgress?.(100, 'Upload complete!');
      return normalizeGasOutput(gasRes);
    }

    // Large file (15-50+ MB): chunked upload directly to GAS (streams via Drive resumable upload or safe base64 fallback)
    const totalChunks = Math.ceil(file.size / chunkRawBytes);
    try {
      for (let i = 0; i < totalChunks; i++) {
        const start = i * chunkRawBytes;
        const end = Math.min(file.size, start + chunkRawBytes);
        const chunkPct = Math.min(90, Math.round(10 + (i / totalChunks) * 80));
        onProgress?.(chunkPct, `Uploading chunk ${i + 1} of ${totalChunks} directly to Google Drive…`);
        const base64Chunk = await blobToBase64(file.slice(start, end));

        let chunkRes: Record<string, unknown>;
        try {
          chunkRes = await postToGas({
            action: 'chunk',
            uploadToken,
            chunkIndex: i,
            totalChunks,
            totalSize: file.size,
            base64Chunk,
          });
        } catch (firstErr) {
          // One quick retry on transient network/GAS hiccup (server handles idempotency)
          const msg = firstErr instanceof Error ? firstErr.message : '';
          if (/expired|unauthorized|out of order|maximum allowed/i.test(msg)) {
            throw firstErr;
          }
          onProgress?.(chunkPct, `Retrying chunk ${i + 1} of ${totalChunks}…`);
          chunkRes = await postToGas({
            action: 'chunk',
            uploadToken,
            chunkIndex: i,
            totalChunks,
            totalSize: file.size,
            base64Chunk,
          });
        }

        // Resumable upload finalizes automatically on the last chunk (no extra complete call needed)
        if (chunkRes['fileId'] && (chunkRes['fileUrl'] || chunkRes['driveUrl'])) {
          onProgress?.(100, 'Upload complete!');
          return normalizeGasOutput(chunkRes);
        }
      }

      onProgress?.(94, 'Assembling high-resolution file in Google Drive…');
      const finalRes = await postToGas({
        action: 'complete',
        uploadToken,
        totalChunks,
        totalSize: file.size,
      });
      onProgress?.(100, 'Upload complete!');
      return normalizeGasOutput(finalRes);
    } catch (err) {
      // Best-effort abort so GAS cancels resumable sessions and trashes any __tmp_* chunk files
      void postToGas({ action: 'abort', uploadToken }).catch(() => {});
      throw err;
    }
  },
  async uploadLensationFile(regDbId: number, file: File, onProgress) {
    if (!file || file.size <= 0) {
      throw new Error('Empty file cannot be uploaded. Please choose a valid file.');
    }
    const uploaded = await window.NDOBAC_AUTH.uploadDirectToGas(
      {
        type: 'lensation',
        file,
        regId: regDbId,
      },
      onProgress,
    );
    onProgress?.(98, 'Saving submission metadata…');
    return window.NDOBAC_AUTH.saveLensationDrive(regDbId, {
      fileId: uploaded.fileId,
      fileUrl: uploaded.fileUrl,
      directViewUrl: uploaded.directViewUrl,
      fileName: uploaded.fileName,
      mimeType: uploaded.mimeType,
      fileSize: uploaded.fileSize,
    });
  },
  async saveLensationDrive(regDbId: number, driveUrlOrMeta) {
    const payload = typeof driveUrlOrMeta === 'string' ? { driveUrl: driveUrlOrMeta } : driveUrlOrMeta;
    const res = await authFetch(`/api/naf9/registrations/${regDbId}/submission/drive`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const body = await parseJsonOrThrow<{ submission: SubmissionMeta }>(res, '/api/naf9/submission/drive', 'Could not save Drive submission.');
    return body.submission;
  },
  async downloadSubmissionFile(subId: number, fileName: string) {
    const res = await authFetch(`/api/naf9/submissions/${subId}/file`);
    if (!res.ok) throw new Error('Failed to download file.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'submission';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  async deleteSubmission(subId: number) {
    const res = await authFetch(`/api/naf9/submissions/${subId}`, { method: 'DELETE' });
    await parseJsonOrThrow(res, `/api/naf9/submissions/${subId}`, 'Failed to delete submission.');
  },
  async downloadTicketPdf(ticket: UnifiedTicket, svgEl?: SVGSVGElement | null) {
    const { generateUnifiedTicketPdf } = await import('./lib/ticket-pdf.ts');
    await generateUnifiedTicketPdf(ticket, svgEl);
  },
  async renderTicketSvg(container: HTMLElement, ticket: UnifiedTicket) {
    const { renderTicketSvgInto } = await import('./lib/render-ticket.ts');
    renderTicketSvgInto(container, ticket);
  },
  async unmountTicketSvg(container: HTMLElement) {
    const { unmountTicketSvgFrom } = await import('./lib/render-ticket.ts');
    unmountTicketSvgFrom(container);
  },
  async listPayments(params?: {
    page?: number;
    pageSize?: number;
    search?: string;
    segment?: string;
    status?: string;
    caCode?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params?.search) qs.set('search', params.search);
    if (params?.segment && params.segment !== 'ALL') qs.set('segment', params.segment);
    if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
    if (params?.caCode && params.caCode !== 'ALL') qs.set('caCode', params.caCode);
    const url = `/api/admin/payments${qs.toString() ? `?${qs.toString()}` : ''}`;
    return authGetJsonWithRetry<{
      summary: {
        grandTotal: number;
        verifiedCount: number;
        pendingCount: number;
        rejectedCount: number;
        totalRegistrations: number;
      };
      pagination?: { page: number; pageSize: number; total: number; totalPages: number };
      segmentBreakdown: { title: string; total: number; paid: number; count?: number }[];
      registrations: Naf9RegistrationRow[];
    }>(url, 'Failed to load payments.');
  },
  async exportPaymentsCsv(params?: {
    search?: string;
    segment?: string;
    status?: string;
    caCode?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.segment && params.segment !== 'ALL') qs.set('segment', params.segment);
    if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
    if (params?.caCode && params.caCode !== 'ALL') qs.set('caCode', params.caCode);
    const url = `/api/admin/payments/export.csv${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await authFetch(url);
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(txt || 'Failed to export registrations CSV.');
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.download = `9th-naf-2027-registrations-${dateStamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
  },
  async verifyPayment(regDbId: number) {
    const res = await authFetch(`/api/admin/payments/${regDbId}/verify`, { method: 'POST' });
    const body = await parseJsonOrThrow<{
      ok?: boolean;
      ticketId?: string | null;
      referralAwarded?: boolean;
      referralPoints?: number;
      emailSent?: boolean;
      alreadySent?: boolean;
      emailSkipped?: boolean;
      emailError?: string;
    }>(res, `/api/admin/payments/${regDbId}/verify`, 'Failed to verify payment.');
    return {
      ok: Boolean(body.ok),
      ticketId: (body.ticketId ?? null) as string | null,
      referralAwarded: Boolean(body.referralAwarded),
      referralPoints: typeof body.referralPoints === 'number' ? body.referralPoints : 0,
      emailSent: Boolean(body.emailSent),
      alreadySent: Boolean(body.alreadySent),
      emailSkipped: Boolean(body.emailSkipped),
      emailError: typeof body.emailError === 'string' ? body.emailError : undefined,
    };
  },
  async resendTicketEmailAdmin(regDbId: number) {
    const res = await authFetch(`/api/admin/payments/${regDbId}/resend-ticket-email`, { method: 'POST' });
    const body = await parseJsonOrThrow<{
      ok?: boolean;
      ticketId?: string | null;
      emailSent?: boolean;
      emailSkipped?: boolean;
      emailError?: string;
    }>(res, `/api/admin/payments/${regDbId}/resend-ticket-email`, 'Failed to resend ticket email.');
    return {
      ok: Boolean(body.ok),
      ticketId: (body.ticketId ?? null) as string | null,
      emailSent: Boolean(body.emailSent),
      emailSkipped: Boolean(body.emailSkipped),
      emailError: typeof body.emailError === 'string' ? body.emailError : undefined,
    };
  },
  async rejectPayment(regDbId: number, reason: string) {
    const res = await authFetch(`/api/admin/payments/${regDbId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    await parseJsonOrThrow(res, `/api/admin/payments/${regDbId}/reject`, 'Failed to reject payment.');
  },
  async editPayment(regDbId: number, patch: Record<string, unknown>) {
    const res = await authFetch(`/api/admin/payments/${regDbId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await parseJsonOrThrow(res, `/api/admin/payments/${regDbId}`, 'Failed to update registration.');
  },
  async deletePayment(regDbId: number) {
    const res = await authFetch(`/api/admin/payments/${regDbId}`, { method: 'DELETE' });
    await parseJsonOrThrow(res, `/api/admin/payments/${regDbId}`, 'Failed to delete registration.');
  },
  async getPaymentMethods() {
    return coalesceRequest(
      'public:payment-methods',
      async () => {
        const res = await fetch('/api/naf9/payment-methods');
        const body = await parseJsonOrThrow<{ methods?: PaymentMethodRow[] }>(
          res,
          '/api/naf9/payment-methods',
          'Failed to load payment methods.',
        );
        return (body.methods || []) as PaymentMethodRow[];
      },
      15000,
    );
  },
  async listAllPaymentMethods() {
    const body = await authGetJsonWithRetry<{ methods?: PaymentMethodRow[] }>(
      '/api/admin/payment-methods',
      'Failed to load payment methods.',
    );
    return (body.methods || []) as PaymentMethodRow[];
  },
  async createPaymentMethod(payload) {
    const res = await authFetch('/api/admin/payment-methods', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const body = await parseJsonOrThrow<{ method: PaymentMethodRow }>(res, '/api/admin/payment-methods', 'Failed to add payment method.');
    invalidateCache('public:payment-methods');
    return body.method;
  },
  async updatePaymentMethod(id: number, patch) {
    const res = await authFetch(`/api/admin/payment-methods/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    const body = await parseJsonOrThrow<{ method: PaymentMethodRow }>(res, `/api/admin/payment-methods/${id}`, 'Failed to update payment method.');
    invalidateCache('public:payment-methods');
    return body.method;
  },
  async deletePaymentMethod(id: number) {
    const res = await authFetch(`/api/admin/payment-methods/${id}`, { method: 'DELETE' });
    await parseJsonOrThrow(res, `/api/admin/payment-methods/${id}`, 'Failed to delete payment method.');
    invalidateCache('public:payment-methods');
  },
  async fetchSections() {
    if (sectionsEndpointMissing) return {};
    return coalesceRequest(
      'public:sections',
      async () => {
        try {
          const res = await fetch('/api/sections');
          if (res.status === 404) {
            sectionsEndpointMissing = true;
            return {};
          }
          const parsed = await readJsonResponse<{ sections?: Record<string, unknown> }>(res, '/api/sections');
          if (!parsed.ok || !parsed.isJson) return {};
          return (parsed.data?.sections || {}) as Record<string, unknown>;
        } catch {
          return {};
        }
      },
      15000,
    );
  },
  async saveSection(key: string, data: Record<string, unknown>) {
    try {
      const endpoint = `/api/sections/${encodeURIComponent(key)}`;
      const res = await authFetch(endpoint, {
        method: 'PUT',
        body: JSON.stringify({ data }),
      });
      const parsed = await readJsonResponse<{ error?: string }>(res, endpoint);
      if (parsed.ok) {
        invalidateCache('public:sections');
        return { ok: true, status: res.status };
      }
      return { ok: false, status: res.status, error: parsed.errorMessage || 'Save denied.' };
    } catch {
      return { ok: false, status: 0, error: 'Network error while saving.' };
    }
  },
  async listCustomPagesAdmin() {
    const res = await authFetch('/api/admin/pages', { cache: 'no-store' });
    const parsed = await readJsonResponse<{ error?: string; pages?: Array<{ key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }> }>(res, '/api/admin/pages');
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to load custom pages.');
    }
    return parsed.data.pages || [];
  },
  async createCustomPageAdmin(payload: { label: string; slug?: string; title?: string; subtitle?: string; showInNav?: boolean; showInFooter?: boolean }) {
    const res = await authFetch('/api/admin/pages', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const parsed = await readJsonResponse<{ error?: string; page?: { key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }; pages?: Array<{ key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }> }>(res, '/api/admin/pages');
    if (!parsed.ok || !parsed.isJson || !parsed.data?.page) {
      throw new Error(parsed.errorMessage || 'Failed to create custom page.');
    }
    invalidateCache('public:sections');
    return { page: parsed.data.page, pages: parsed.data.pages || [] };
  },
  async updateCustomPageMetaAdmin(key: string, patch: { label?: string; title?: string; subtitle?: string; showInNav?: boolean; showInFooter?: boolean }) {
    const endpoint = `/api/admin/pages/${encodeURIComponent(key)}`;
    const res = await authFetch(endpoint, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    const parsed = await readJsonResponse<{ error?: string; page?: { key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }; pages?: Array<{ key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }> }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data?.page) {
      throw new Error(parsed.errorMessage || 'Failed to update custom page.');
    }
    invalidateCache('public:sections');
    return { page: parsed.data.page, pages: parsed.data.pages || [] };
  },
  async deleteCustomPageAdmin(key: string) {
    const endpoint = `/api/admin/pages/${encodeURIComponent(key)}`;
    const res = await authFetch(endpoint, { method: 'DELETE' });
    const parsed = await readJsonResponse<{ error?: string; pages?: Array<{ key: string; label: string; title: string; subtitle: string; showInNav: boolean; showInFooter: boolean; createdAt: string }> }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to delete custom page.');
    }
    invalidateCache('public:sections');
    return parsed.data.pages || [];
  },
  async getPublicCaSettings() {
    return coalesceRequest(
      'public:ca-settings',
      async () => {
        const res = await fetch('/api/ca/settings', { cache: 'no-store' });
        const parsed = await readJsonResponse<{
          error?: string;
          formTitle?: string;
          formSubtitle?: string;
          submitButtonText?: string;
          formFieldsConfig?: CaSettingsConfig['formFieldsConfig'];
          photoWarningText?: string;
          photoConfirmText?: string;
          acknowledgementText?: string;
          customQuestions?: CaCustomQuestion[];
        }>(res, '/api/ca/settings');
        if (!parsed.ok || !parsed.isJson || !parsed.data) {
          throw new Error(parsed.errorMessage || 'Failed to load CA form configuration.');
        }
        const body = parsed.data;
        return {
          formTitle: typeof body.formTitle === 'string' ? body.formTitle : '',
          formSubtitle: typeof body.formSubtitle === 'string' ? body.formSubtitle : '',
          submitButtonText: typeof body.submitButtonText === 'string' ? body.submitButtonText : '',
          formFieldsConfig: body.formFieldsConfig as CaSettingsConfig['formFieldsConfig'],
          photoWarningText: typeof body.photoWarningText === 'string' ? body.photoWarningText : '',
          photoConfirmText: typeof body.photoConfirmText === 'string' ? body.photoConfirmText : '',
          acknowledgementText: typeof body.acknowledgementText === 'string' ? body.acknowledgementText : '',
          customQuestions: Array.isArray(body.customQuestions)
            ? (body.customQuestions as CaCustomQuestion[])
            : [],
        };
      },
      15000,
    );
  },
  async getMyCaRegistration() {
    return coalesceRequest('ca:my-reg', async () => {
      const res = await authFetch('/api/ca/me', { cache: 'no-store' });
      const parsed = await readJsonResponse<{
        error?: string;
        code?: string;
        ca?: CaRegistrationRow | null;
      }>(res, '/api/ca/me');
      if (!parsed.ok || !parsed.isJson || !parsed.data) {
        const err = new Error(parsed.errorMessage || 'Failed to load Campus Ambassador status.') as Error & {
          code?: string;
          status?: number;
        };
        err.status = res.status;
        err.code = parsed.data?.code;
        throw err;
      }
      return (parsed.data.ca ?? null) as CaRegistrationRow | null;
    });
  },
  async fetchMyCaPhotoUrl() {
    const res = await authFetch('/api/ca/me/photo', { cache: 'no-store' });
    if (res.status === 404) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || contentType.includes('text/html') || contentType.includes('application/json')) {
      const parsed = await readJsonResponse(res, '/api/ca/me/photo');
      throw new Error(parsed.errorMessage || 'Failed to load your uploaded photo.');
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
  async registerCampusAmbassador(payload) {
    const res = await authFetch('/api/ca/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const parsed = await readJsonResponse<CaConflictPayload & { ca?: CaRegistrationRow }>(
      res,
      '/api/ca/register',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      const err = new Error(parsed.errorMessage || 'CA registration failed.') as Error & {
        status?: number;
        code?: string;
        ca?: CaRegistrationRow | null;
      };
      err.status = res.status;
      err.code = parsed.data?.code;
      err.ca = parsed.data?.ca ?? null;
      throw err;
    }
    return parsed.data.ca as CaRegistrationRow;
  },
  async updateMyCaRegistration(payload) {
    const res = await authFetch('/api/ca/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    const parsed = await readJsonResponse<{ error?: string; ca?: CaRegistrationRow }>(
      res,
      '/api/ca/me',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to update CA profile.');
    }
    return parsed.data.ca as CaRegistrationRow;
  },
  async listCaRegistrations() {
    const res = await authFetch('/api/admin/ca', { cache: 'no-store' });
    const parsed = await readJsonResponse<{ error?: string; registrations?: CaRegistrationRow[] }>(
      res,
      '/api/admin/ca',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to load CA registrations.');
    }
    return (parsed.data.registrations || []) as CaRegistrationRow[];
  },
  async exportCaExcelAdmin() {
    const res = await authFetch('/api/admin/ca/export.xlsx', { cache: 'no-store' });
    if (!res.ok) {
      const parsed = await readJsonResponse<{ error?: string }>(res, '/api/admin/ca/export.xlsx');
      throw new Error(parsed.errorMessage || 'Failed to export CA Excel file.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `9th-naf-2027-ca-applications-${stamp}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
  },
  async getCaSheetsBackupStatusAdmin() {
    const res = await authFetch('/api/admin/ca/sheets-status', { cache: 'no-store' });
    const parsed = await readJsonResponse<{ error?: string; status?: SheetsBackupSyncStatus }>(
      res,
      '/api/admin/ca/sheets-status',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data || !parsed.data.status) {
      throw new Error(parsed.errorMessage || 'Failed to load Sheets backup status.');
    }
    return parsed.data.status;
  },
  async syncCaSheetsBackupAdmin() {
    const res = await authFetch('/api/admin/ca/sync-sheets', { method: 'POST', cache: 'no-store' });
    const parsed = await readJsonResponse<{ error?: string; status?: SheetsBackupSyncStatus }>(
      res,
      '/api/admin/ca/sync-sheets',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data || !parsed.data.status) {
      throw new Error(parsed.errorMessage || 'Failed to sync Google Sheets backup.');
    }
    return parsed.data.status;
  },
  async fetchAdminCaPhotoUrl(id: number) {
    const res = await authFetch(`/api/admin/ca/${id}/photo`, { cache: 'no-store' });
    if (res.status === 404) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || contentType.includes('text/html') || contentType.includes('application/json')) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
  async editCaAdmin(id, patch) {
    const endpoint = `/api/admin/ca/${id}`;
    const res = await authFetch(endpoint, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    const parsed = await readJsonResponse<{ error?: string; ca?: CaRegistrationRow }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to update CA application.');
    }
    return parsed.data.ca as CaRegistrationRow;
  },
  async selectCaAdmin(id: number) {
    const endpoint = `/api/admin/ca/${id}/select`;
    const res = await authFetch(endpoint, { method: 'POST' });
    const parsed = await readJsonResponse<{
      error?: string;
      ca?: CaRegistrationRow;
      emailSent?: boolean;
      alreadySent?: boolean;
      emailSkipped?: boolean;
      emailError?: string;
    }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to select Campus Ambassador.');
    }
    const body = parsed.data;
    return {
      ca: body.ca as CaRegistrationRow,
      emailSent: Boolean(body.emailSent),
      alreadySent: Boolean(body.alreadySent),
      emailSkipped: Boolean(body.emailSkipped),
      emailError: typeof body.emailError === 'string' ? body.emailError : undefined,
    };
  },
  async resendCaEmailAdmin(id: number) {
    const endpoint = `/api/admin/ca/${id}/resend-email`;
    const res = await authFetch(endpoint, { method: 'POST' });
    const parsed = await readJsonResponse<{
      error?: string;
      ca?: CaRegistrationRow;
      emailSent?: boolean;
      emailSkipped?: boolean;
      emailError?: string;
    }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to resend CA selection email.');
    }
    const body = parsed.data;
    return {
      ca: body.ca as CaRegistrationRow,
      emailSent: Boolean(body.emailSent),
      emailSkipped: Boolean(body.emailSkipped),
      emailError: typeof body.emailError === 'string' ? body.emailError : undefined,
    };
  },
  async rejectCaAdmin(id: number, reason?: string) {
    const endpoint = `/api/admin/ca/${id}/reject`;
    const res = await authFetch(endpoint, {
      method: 'POST',
      body: JSON.stringify({ reason: typeof reason === 'string' ? reason : '' }),
    });
    const parsed = await readJsonResponse<{ error?: string; ca?: CaRegistrationRow }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to reject Campus Ambassador.');
    }
    return parsed.data.ca as CaRegistrationRow;
  },
  async getCaSettingsAdmin() {
    const res = await authFetch('/api/admin/ca/settings', { cache: 'no-store' });
    const parsed = await readJsonResponse<{ error?: string; settings?: CaSettingsConfig }>(
      res,
      '/api/admin/ca/settings',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to load CA settings.');
    }
    return parsed.data.settings as CaSettingsConfig;
  },
  async saveCaSettingsAdmin(settings: Partial<CaSettingsConfig>) {
    const res = await authFetch('/api/admin/ca/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
    const parsed = await readJsonResponse<{ error?: string; settings?: CaSettingsConfig }>(
      res,
      '/api/admin/ca/settings',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to save CA settings.');
    }
    invalidateCache('public:ca-settings');
    return parsed.data.settings as CaSettingsConfig;
  },
  async listScannerOperators() {
    const res = await authFetch('/api/admin/scanner/operators', { cache: 'no-store' });
    const parsed = await readJsonResponse<{ error?: string; operators?: ScannerOperatorRow[] }>(
      res,
      '/api/admin/scanner/operators',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to load scanner operators.');
    }
    return (parsed.data.operators || []) as ScannerOperatorRow[];
  },
  async createScannerOperator(payload) {
    const res = await authFetch('/api/admin/scanner/operators', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const parsed = await readJsonResponse<{ error?: string; operator?: CreatedScannerOperator }>(
      res,
      '/api/admin/scanner/operators',
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to create scanner operator.');
    }
    return parsed.data.operator as CreatedScannerOperator;
  },
  async setScannerOperatorStatus(id, status, reason = '') {
    const endpoint = `/api/admin/scanner/operators/${encodeURIComponent(id)}/status`;
    const res = await authFetch(endpoint, {
      method: 'POST',
      body: JSON.stringify({ status, reason }),
    });
    const parsed = await readJsonResponse<{
      error?: string;
      operator?: { id: string; scanner_id: string; status: string };
    }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to update operator status.');
    }
    return parsed.data.operator as { id: string; scanner_id: string; status: string };
  },
  async listScannerCheckins(limit = 100) {
    const endpoint = `/api/admin/scanner/checkins?limit=${encodeURIComponent(String(limit))}`;
    const res = await authFetch(endpoint, { cache: 'no-store' });
    const parsed = await readJsonResponse<{ error?: string; checkins?: ScannerCheckinRow[] }>(
      res,
      endpoint,
    );
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to load check-in attribution feed.');
    }
    return (parsed.data.checkins || []) as ScannerCheckinRow[];
  },
  async getReferralSettingsAdmin() {
    const endpoint = '/api/admin/referrals/settings';
    const res = await authFetch(endpoint, { cache: 'no-store' });
    const parsed = await readJsonResponse<{ error?: string; settings?: ReferralSettingsConfig }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data?.settings) {
      throw new Error(parsed.errorMessage || 'Failed to load referral settings.');
    }
    return parsed.data.settings;
  },
  async saveReferralSettingsAdmin(payload) {
    const endpoint = '/api/admin/referrals/settings';
    const res = await authFetch(endpoint, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    const parsed = await readJsonResponse<{ error?: string; settings?: ReferralSettingsConfig }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data?.settings) {
      throw new Error(parsed.errorMessage || 'Failed to save referral settings.');
    }
    invalidateCache('public:referral-fields');
    return parsed.data.settings;
  },
  async listClubMemberReferralsAdmin() {
    const endpoint = '/api/admin/referrals/club-members';
    const res = await authFetch(endpoint, { cache: 'no-store' });
    const parsed = await readJsonResponse<{ error?: string; members?: ClubMemberReferralRow[] }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to load club member referrals.');
    }
    return (parsed.data.members || []) as ClubMemberReferralRow[];
  },
  async recalculateReferralPointsAdmin() {
    const endpoint = '/api/admin/ca/recalculate-points';
    const res = await authFetch(endpoint, { method: 'POST' });
    const parsed = await readJsonResponse<{
      ok: boolean;
      error?: string;
      awardedRegistrations: number;
      totalPointsAwarded: number;
      casWithReferrals: number;
      clubMembersCount: number;
      pointMode: string;
    }>(res, endpoint);
    if (!parsed.ok || !parsed.isJson || !parsed.data) {
      throw new Error(parsed.errorMessage || 'Failed to recalculate referral points.');
    }
    return parsed.data;
  },
  onUserChange(cb) {
    listeners.push(cb);
  },
};

const SCANNER_TOKEN_KEY = 'ndobac_scanner_session_token';

window.NDOBAC_SCANNER = {
  async openModal() {
    const { openOperatorScannerModal } = await import('./lazy/scanner-modal.ts');
    await openOperatorScannerModal();
  },
  getToken() {
    try {
      return sessionStorage.getItem(SCANNER_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  },
  clearToken() {
    try {
      sessionStorage.removeItem(SCANNER_TOKEN_KEY);
    } catch {
      /* ignore storage errors */
    }
  },
  async login(scannerId: string, pin: string) {
    const res = await fetch('/api/scanner/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scanner_id: scannerId, pin }),
    });
    const parsed = await readJsonResponse<Record<string, unknown>>(res, '/api/scanner/login');
    const body: Record<string, unknown> =
      parsed.isJson && parsed.data
        ? parsed.data
        : { ok: false, error: parsed.errorMessage };
    if (res.ok && typeof body['session_token'] === 'string' && body['session_token']) {
      try {
        sessionStorage.setItem(SCANNER_TOKEN_KEY, body['session_token']);
      } catch {
        /* ignore storage errors */
      }
    }
    return { status: res.status, body };
  },
  async logout() {
    const tok = window.NDOBAC_SCANNER.getToken();
    window.NDOBAC_SCANNER.clearToken();
    if (!tok) return;
    await fetch('/api/scanner/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}` },
    }).catch(() => {});
  },
  async me() {
    const tok = window.NDOBAC_SCANNER.getToken();
    if (!tok) return { status: 401, body: { ok: false, code: 'UNAUTHORIZED' } };
    const res = await fetch('/api/scanner/me', {
      headers: { Authorization: `Bearer ${tok}` },
    });
    const parsed = await readJsonResponse<Record<string, unknown>>(res, '/api/scanner/me');
    const body: Record<string, unknown> =
      parsed.isJson && parsed.data
        ? parsed.data
        : { ok: false, error: parsed.errorMessage };
    if (res.status === 401) window.NDOBAC_SCANNER.clearToken();
    return { status: res.status, body };
  },
  async verify(qrPayload: string, entryScope: 'daily_entry' | 'single_festival_entry') {
    const tok = window.NDOBAC_SCANNER.getToken();
    const res = await fetch('/api/scanner/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tok}`,
      },
      body: JSON.stringify({ qr_payload: qrPayload, entry_scope: entryScope }),
    });
    const parsed = await readJsonResponse<Record<string, unknown>>(res, '/api/scanner/verify');
    const body: Record<string, unknown> =
      parsed.isJson && parsed.data
        ? parsed.data
        : { ok: false, error: parsed.errorMessage };
    if (res.status === 401) window.NDOBAC_SCANNER.clearToken();
    return { status: res.status, body };
  },
  async confirm(verificationToken: string) {
    const tok = window.NDOBAC_SCANNER.getToken();
    const res = await fetch('/api/scanner/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tok}`,
      },
      body: JSON.stringify({ verification_token: verificationToken }),
    });
    const parsed = await readJsonResponse<Record<string, unknown>>(res, '/api/scanner/confirm');
    const body: Record<string, unknown> =
      parsed.isJson && parsed.data
        ? parsed.data
        : { ok: false, error: parsed.errorMessage };
    if (res.status === 401) window.NDOBAC_SCANNER.clearToken();
    return { status: res.status, body };
  },
};

