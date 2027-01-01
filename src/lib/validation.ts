import type { Response } from 'express';
import { z } from 'zod';

const safeOptStr = (max: number) => z.string().max(max).optional();
const safeOptBool = () => z.boolean().optional();
const safeOptNum = () => z.number().finite().optional();
const safeOptInt = (min: number, max: number) => z.number().int().min(min).max(max).optional();

export function parseBody<T extends z.ZodTypeAny>(
  schema: T,
  rawBody: unknown,
  res: Response,
): z.infer<T> | null {
  const input = rawBody === undefined || rawBody === null ? {} : rawBody;
  const result = schema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path?.length ? first.path.join('.') : 'request';
    const detail = first?.code === 'unrecognized_keys'
      ? `Unexpected field(s): ${(first.keys || []).slice(0, 5).join(', ')}`
      : first?.message || 'Invalid input.';
    res.status(400).json({
      error: path && first?.code !== 'unrecognized_keys'
        ? `Invalid ${path}: ${detail}`
        : detail,
      code: 'VALIDATION_ERROR',
    });
    return null;
  }
  return result.data;
}

export const requestAccessSchema = z
  .object({
    note: z.string().max(1000).optional(),
  })
  .strict();

export const approveRequestSchema = z
  .object({
    allowedPages: z.array(z.string().min(1).max(80)).max(64).optional(),
  })
  .strict();

export const saveSectionSchema = z
  .object({
    data: z.record(z.string(), z.unknown()),
  })
  .strict();

export const createPageSchema = z
  .object({
    label: z.string().trim().min(1, 'Page label is required.').max(120),
    slug: safeOptStr(120),
    title: safeOptStr(200),
    subtitle: safeOptStr(400),
    showInNav: safeOptBool(),
    showInFooter: safeOptBool(),
  })
  .strict();

export const updatePageSchema = z
  .object({
    label: safeOptStr(120),
    title: safeOptStr(200),
    subtitle: safeOptStr(400),
    showInNav: safeOptBool(),
    showInFooter: safeOptBool(),
  })
  .strict();

export const upsertUserSchema = z
  .object({
    email: z.string().trim().min(3, 'Valid email is required.').max(160).email('Valid email is required.'),
    allowedPages: z.array(z.string().min(1).max(80)).max(64).optional(),
    active: safeOptBool(),
  })
  .strict();

export const createGateCodesSchema = z
  .object({
    label: safeOptStr(120),
    expiresInHours: z
      .union([z.number().finite().positive().max(720), z.string().max(20), z.null()])
      .optional(),
  })
  .strict();

export const createParticipantSchema = z
  .object({
    participantName: z.string().trim().min(1, 'Participant name is required.').max(120),
    institutionName: z.string().trim().min(1, 'Institution name is required.').max(160),
    email: safeOptStr(160),
    phone: safeOptStr(40),
    segments: z
      .union([z.array(z.string().max(100)).max(30), z.string().max(1000)])
      .optional(),
  })
  .strict();

export const uploadsConfigSchema = z
  .object({
    type: z.enum(['ca', 'lensation']),
    regId: z
      .union([z.number().int().positive(), z.string().regex(/^\d+$/).max(16), z.null()])
      .optional(),
    name: safeOptStr(160),
    institution: safeOptStr(200),
    originalFileName: safeOptStr(260),
    mimeType: safeOptStr(120),
    fileSize: z.number().finite().nonnegative().max(2_000_000_000).optional(),
  })
  .strict();

const customAnswersSchema = z
  .record(z.string().min(1).max(64), z.string().max(50_000))
  .refine((obj) => Object.keys(obj).length <= 40, 'Too many custom answers.');

export const caRegisterSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Name is required.').max(120),
    institutionName: z.string().trim().min(2, 'Institution is required.').max(160),
    branch: safeOptStr(120),
    educationalLevel: safeOptStr(80),
    className: safeOptStr(80),
    rollNo: safeOptStr(40),
    phone: safeOptStr(40),
    whatsappNumber: safeOptStr(40),
    facebookUrl: safeOptStr(1000),
    instagramUrl: safeOptStr(1000),
    socialFollowers: safeOptStr(160),
    previousExperience: safeOptStr(2500),
    caAchievement: safeOptStr(2500),
    estimatedParticipants: safeOptStr(80),
    institutionalClubs: safeOptStr(1500),
    extraCurricularActivities: safeOptStr(2500),
    obacMemberRef: safeOptStr(120),
    acknowledged: z.literal(true, {
      message: 'You must confirm the Acknowledgement checkbox before submitting.',
    }),
    customAnswers: customAnswersSchema.optional(),
    photoBase64: z.string().max(4_000_000).optional(),
    photoMime: safeOptStr(120),
    photoFileId: safeOptStr(160),
    photoUrl: safeOptStr(1000),
    photoDirectUrl: safeOptStr(1000),
    photoFileName: safeOptStr(260),
    photoFileSize: z.number().finite().nonnegative().max(2_000_000_000).optional(),
  })
  .strict();

export const caUpdateMeSchema = z
  .object({
    fullName: safeOptStr(120),
    branch: safeOptStr(120),
    educationalLevel: safeOptStr(80),
    className: safeOptStr(80),
    rollNo: safeOptStr(40),
    phone: safeOptStr(40),
    whatsappNumber: safeOptStr(40),
    facebookUrl: safeOptStr(1000),
    instagramUrl: safeOptStr(1000),
    socialFollowers: safeOptStr(160),
    previousExperience: safeOptStr(2500),
    caAchievement: safeOptStr(2500),
    estimatedParticipants: safeOptStr(80),
    institutionalClubs: safeOptStr(1500),
    extraCurricularActivities: safeOptStr(2500),
    customAnswers: customAnswersSchema.optional(),
    photoBase64: z.string().max(4_000_000).optional(),
    photoMime: safeOptStr(120),
    photoFileId: safeOptStr(160),
    photoUrl: safeOptStr(1000),
    photoDirectUrl: safeOptStr(1000),
    photoFileName: safeOptStr(260),
    photoFileSize: z.number().finite().nonnegative().max(2_000_000_000).optional(),
  })
  .strict();

const caFieldConfigSchema = z
  .object({
    label: safeOptStr(240),
    placeholder: safeOptStr(300),
    required: safeOptBool(),
    enabled: safeOptBool(),
  })
  .strict();

const caCustomQuestionSchema = z
  .object({
    id: safeOptStr(64),
    label: z.string().max(300),
    placeholder: safeOptStr(240),
    required: safeOptBool(),
    enabled: safeOptBool(),
    longText: safeOptBool(),
  })
  .strict();

export const caSettingsSchema = z
  .object({
    emailSubject: safeOptStr(200),
    emailBodyTemplate: safeOptStr(4000),
    fbGroupUrl: safeOptStr(400),
    formTitle: safeOptStr(120),
    formSubtitle: safeOptStr(500),
    submitButtonText: safeOptStr(80),
    photoWarningText: safeOptStr(600),
    photoConfirmText: safeOptStr(300),
    acknowledgementText: safeOptStr(600),
    formFieldsConfig: z.record(z.string().max(64), caFieldConfigSchema).optional(),
    customQuestions: z.array(caCustomQuestionSchema).max(30).optional(),
  })
  .strict();

export const referralSettingsSchema = z
  .object({
    soloPoints: safeOptInt(0, 10000),
    paidEventPoints: safeOptInt(0, 10000),
    freeEventPoints: safeOptInt(0, 10000),
    pointMode: z.enum(['max', 'stack', 'category_only']).optional(),
    caRefPlaceholder: safeOptStr(200),
    caRefComment: safeOptStr(400),
    clubMemberPlaceholder: safeOptStr(200),
    clubMemberComment: safeOptStr(400),
  })
  .strict();

export const adminCaPatchSchema = z
  .object({
    fullName: safeOptStr(120),
    institutionName: safeOptStr(160),
    branch: safeOptStr(120),
    educationalLevel: safeOptStr(80),
    className: safeOptStr(80),
    rollNo: safeOptStr(40),
    phone: safeOptStr(40),
    whatsappNumber: safeOptStr(40),
    facebookUrl: safeOptStr(1000),
    instagramUrl: safeOptStr(1000),
    socialFollowers: safeOptStr(160),
    previousExperience: safeOptStr(2500),
    caAchievement: safeOptStr(2500),
    estimatedParticipants: safeOptStr(80),
    institutionalClubs: safeOptStr(1500),
    extraCurricularActivities: safeOptStr(2500),
    obacMemberRef: safeOptStr(120),
  })
  .strict();

export const rejectReasonSchema = z
  .object({
    reason: safeOptStr(600),
  })
  .strict();

export const naf9RegisterSchema = z
  .object({
    name: z.string().trim().min(1, 'Participant name is required.').max(120),
    institution: z.string().trim().min(1, 'Institution is required.').max(160),
    classBatch: safeOptStr(40),
    phone: safeOptStr(40),
    segmentId: z.string().trim().min(1, 'Segment is required.').max(60),
    segmentTitle: safeOptStr(100),
    segmentCategory: safeOptStr(40),
    amount: z.number().finite().nonnegative().max(100000).optional(),
    fee: z.number().finite().nonnegative().max(100000).optional(),
    method: safeOptStr(80),
    senderNumber: safeOptStr(40),
    trxId: safeOptStr(80),
    team: safeOptStr(240),
    caReferralCode: safeOptStr(60),
    clubMemberRef: safeOptStr(120),
    subCategory: safeOptStr(80),
    gender: safeOptStr(40),
  })
  .strict();

export const verifyCaCodeSchema = z
  .object({
    code: z.string().trim().min(1, 'CA code is required.').max(60),
  })
  .strict();

export const naf9ResubmitSchema = z
  .object({
    method: safeOptStr(80),
    senderNumber: safeOptStr(40),
    trxId: safeOptStr(80),
  })
  .strict();

export const naf9DriveSubmissionSchema = z
  .object({
    driveUrl: safeOptStr(1000),
    fileUrl: safeOptStr(1000),
    fileId: safeOptStr(160),
    directViewUrl: safeOptStr(1000),
    fileName: safeOptStr(260),
    mimeType: safeOptStr(120),
    fileSize: z.number().finite().nonnegative().max(2_000_000_000).optional(),
  })
  .strict();

export const adminPaymentPatchSchema = z
  .object({
    participantName: safeOptStr(120),
    institutionName: safeOptStr(160),
    classBatch: safeOptStr(40),
    amount: safeOptNum(),
    paymentMethod: safeOptStr(80),
    senderNumber: safeOptStr(40),
    trxId: safeOptStr(80),
  })
  .strict();

export const createPaymentMethodSchema = z
  .object({
    name: z.string().trim().min(1, 'Payment method name is required.').max(80),
    accountNumber: safeOptStr(80),
    accountType: safeOptStr(60),
    instructions: safeOptStr(1000),
    requireTrxId: safeOptBool(),
    trxMinLen: safeOptInt(0, 64),
    trxMaxLen: safeOptInt(0, 64),
    trxRegex: safeOptStr(200),
    trxPlaceholder: safeOptStr(80),
    enabled: safeOptBool(),
    sortOrder: safeOptInt(-1000, 10000),
  })
  .strict();

export const updatePaymentMethodSchema = createPaymentMethodSchema.partial().strict();

export const gateUnlockSchema = z
  .object({
    code1: z.string().min(1, 'Access code 1 is required.').max(120),
    code2: z.string().min(1, 'Access code 2 is required.').max(120),
    volunteer_name: safeOptStr(120),
  })
  .strict();

export const gateSessionSchema = z
  .object({
    session_id: z.string().max(160).optional(),
  })
  .strict();

export const gateCheckInSchema = z
  .object({
    qr_payload: safeOptStr(2048),
    token: safeOptStr(2048),
    ticket_id: safeOptStr(120),
    scanned_by: safeOptStr(120),
    scanned_at: safeOptStr(80),
    session_id: safeOptStr(160),
  })
  .strict();

export const gateLookupSchema = z
  .object({
    ticket_id: safeOptStr(120),
    ticketId: safeOptStr(120),
    session_id: safeOptStr(160),
  })
  .strict();

export const gateSearchSchema = z
  .object({
    query: z.string().max(120).optional(),
    session_id: safeOptStr(160),
  })
  .strict();

export const createScannerOperatorSchema = z
  .object({
    operatorName: z.string().trim().min(1, 'Operator name is required.').max(120),
    gateLocation: z.string().trim().min(1, 'Gate location is required.').max(120),
    customScannerId: safeOptStr(64),
    customPin: safeOptStr(32),
  })
  .strict();

export const scannerOperatorStatusSchema = z
  .object({
    status: z.enum(['active', 'inactive', 'revoked']),
    reason: safeOptStr(400),
  })
  .strict();

export const scannerLoginSchema = z
  .object({
    scanner_id: z.string().min(1, 'Scanner ID is required.').max(64),
    pin: z.string().min(1, 'PIN is required.').max(32),
  })
  .strict();

export const scannerVerifySchema = z
  .object({
    qr_payload: safeOptStr(2048),
    token: safeOptStr(2048),
    entry_scope: z.enum(['daily_entry', 'single_festival_entry']).optional(),
  })
  .strict();

export const scannerConfirmSchema = z
  .object({
    verification_token: z.string().min(1, 'Verification token is required.').max(256),
  })
  .strict();
