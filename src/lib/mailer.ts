import nodemailer from 'nodemailer';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*(name|ca_code|institution|fb_group_url)\s*\}\}/gi, (_m, key: string) => {
    const k = key.toLowerCase();
    return vars[k] ?? '';
  });
}

export function isEmailDeliveryConfigured(): boolean {
  const resendKey = (process.env['RESEND_API_KEY'] || '').trim();
  const smtpHost = (process.env['SMTP_HOST'] || '').trim();
  const smtpUser = (process.env['SMTP_USER'] || '').trim();
  const smtpPass = (process.env['SMTP_PASS'] || '').trim();
  return Boolean(resendKey || (smtpHost && smtpUser && smtpPass));
}

export interface EmailSendResult {
  sent: boolean;
  skipped?: boolean;
  provider?: 'resend' | 'smtp';
  error?: string;
}

interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  cid?: string;
}

function sharedEmailShell(kicker: string, title: string, innerHtml: string): string {
  return `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:620px;margin:0 auto;padding:24px;background:#14090e;color:#f8f3ea;border-radius:14px;border:1px solid #581227">
      <div style="padding-bottom:14px;margin-bottom:16px;border-bottom:1px solid rgba(244,199,106,0.22)">
        <div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#f4c76a;font-weight:700">
          Notre Dame Outward Bound Adventure Club &bull; 9th NAF 2027
        </div>
        <div style="font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:#cbb6bc;margin-top:3px">
          ${escapeHtml(kicker)}
        </div>
        <h2 style="margin:8px 0 0;font-size:20px;line-height:1.3;color:#ffffff">${escapeHtml(title)}</h2>
      </div>
      ${innerHtml}
      <div style="margin-top:22px;padding-top:12px;border-top:1px solid rgba(255,255,255,0.1);font-size:11px;color:#cbb6bc;line-height:1.5">
        Notre Dame Outward Bound Adventure Club (NDOBAC) &bull; Notre Dame College, Dhaka &bull; 26&ndash;27 March 2027
      </div>
    </div>
  `;
}

async function deliverEmail(params: {
  toEmail: string;
  subject: string;
  text: string;
  html: string;
  attachments?: EmailAttachment[];
}): Promise<EmailSendResult> {
  const to = params.toEmail.trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { sent: false, error: 'Recipient email address is invalid.' };
  }

  const cleanSubject = params.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  const resendKey = (process.env['RESEND_API_KEY'] || '').trim();
  const fromAddress =
    (process.env['SMTP_FROM'] || '').trim() ||
    (process.env['SMTP_USER'] || '').trim() ||
    'NDOBAC 9th NAF <noreply@ndobac.org>';

  if (resendKey) {
    try {
      const resendBody: Record<string, unknown> = {
        from: fromAddress,
        to: [to],
        subject: cleanSubject,
        text: params.text,
        html: params.html,
      };
      if (params.attachments && params.attachments.length > 0) {
        resendBody['attachments'] = params.attachments.map((att) => ({
          filename: att.filename,
          content: att.content.toString('base64'),
          ...(att.cid ? { content_id: att.cid } : {}),
        }));
      }

      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(resendBody),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        return {
          sent: false,
          provider: 'resend',
          error: `Resend API error (${resp.status})${errBody ? ': ' + errBody.slice(0, 140) : ''}`,
        };
      }
      return { sent: true, provider: 'resend' };
    } catch (err) {
      return {
        sent: false,
        provider: 'resend',
        error: err instanceof Error ? err.message : 'Failed to reach Resend API.',
      };
    }
  }

  const smtpHost = (process.env['SMTP_HOST'] || '').trim();
  const smtpUser = (process.env['SMTP_USER'] || '').trim();
  const smtpPass = (process.env['SMTP_PASS'] || '').trim();
  if (!smtpHost || !smtpUser || !smtpPass) {
    return {
      sent: false,
      skipped: true,
      error: 'Email delivery skipped (RESEND_API_KEY not configured on server).',
    };
  }

  const port = Number(process.env['SMTP_PORT'] || 587);
  const secure =
    (process.env['SMTP_SECURE'] || '').trim().toLowerCase() === 'true' || port === 465;

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number.isFinite(port) && port > 0 ? port : 587,
      secure,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
      connectionTimeout: 10000,
    });
    await transporter.sendMail({
      from: fromAddress,
      to,
      subject: cleanSubject,
      text: params.text,
      html: params.html,
      attachments: params.attachments?.map((att) => ({
        filename: att.filename,
        content: att.content,
        contentType: att.contentType,
        ...(att.cid ? { cid: att.cid } : {}),
      })),
    });
    return { sent: true, provider: 'smtp' };
  } catch (err) {
    return {
      sent: false,
      provider: 'smtp',
      error: err instanceof Error ? err.message : 'SMTP delivery failed.',
    };
  }
}

export interface SendCaEmailParams {
  toEmail: string;
  recipientName: string;
  institutionName: string;
  caCode: string;
  fbGroupUrl: string;
  subjectTemplate: string;
  bodyTemplate: string;
}

export async function sendCaSelectionEmail(params: SendCaEmailParams): Promise<EmailSendResult> {
  const vars: Record<string, string> = {
    name: params.recipientName.trim(),
    ca_code: params.caCode.trim(),
    institution: params.institutionName.trim(),
    fb_group_url: params.fbGroupUrl.trim(),
  };

  const subject = renderTemplate(params.subjectTemplate, vars)
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 200);
  const renderedBody = renderTemplate(params.bodyTemplate, vars).trim();
  const textBody = [
    renderedBody,
    '',
    `Ambassador Name: ${vars['name']}`,
    `Institution: ${vars['institution']}`,
    `Permanent CA Code: ${vars['ca_code']}`,
    vars['fb_group_url'] ? `Official CA Community Group: ${vars['fb_group_url']}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const htmlBody = sharedEmailShell(
    'Campus Ambassador Selection Confirmation',
    `Congratulations, ${vars['name']}!`,
    `
      <div style="font-size:15px;line-height:1.65;color:#f3ebdf;white-space:pre-line">${escapeHtml(renderedBody)}</div>
      <div style="margin-top:18px;padding:14px 16px;background:rgba(244,199,106,0.1);border:1px solid rgba(244,199,106,0.35);border-radius:10px">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.12em;color:#f4c76a;font-weight:700">Assigned Campus Ambassador Details</div>
        <div style="margin-top:8px;font-size:13px;color:#f3ebdf;line-height:1.6">
          <div><strong style="color:#ffffff">Full Name:</strong> ${escapeHtml(vars['name'])}</div>
          <div><strong style="color:#ffffff">Institution:</strong> ${escapeHtml(vars['institution'])}</div>
          <div style="margin-top:6px"><strong style="color:#f4c76a">Permanent CA Code:</strong>
            <span style="font-family:ui-monospace,monospace;font-size:18px;font-weight:800;color:#ffffff;margin-left:6px">${escapeHtml(vars['ca_code'])}</span>
          </div>
        </div>
      </div>
      ${
        vars['fb_group_url'] && /^https:\/\//i.test(vars['fb_group_url'])
          ? `<div style="margin-top:16px"><a href="${escapeHtml(vars['fb_group_url'])}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#f4c76a;color:#2b0913;font-weight:700;text-decoration:none">Join Official CA Facebook Group</a></div>`
          : ''
      }
    `,
  );

  return deliverEmail({
    toEmail: params.toEmail,
    subject,
    text: textBody,
    html: htmlBody,
  });
}

export interface SendTicketEmailParams {
  toEmail: string;
  participantName: string;
  institutionName: string;
  segments: string[];
  ticketId: string;
  passLabel?: string;
  teamMembers?: string;
  totalPaid?: number;
  qrPngBuffer: Buffer;
}

export async function sendEventTicketEmail(params: SendTicketEmailParams): Promise<EmailSendResult> {
  const name = params.participantName.trim();
  const institution = params.institutionName.trim();
  const ticketId = params.ticketId.trim().toUpperCase();
  const passLabel = (params.passLabel || 'OFFICIAL ENTRY PASS').trim();
  const teamMembers = (params.teamMembers || '').trim();
  const segmentsText = params.segments.length > 0 ? params.segments.join(', ') : '9th NAF General Pass';
  const paidStr =
    typeof params.totalPaid === 'number' && params.totalPaid > 0 ? `TK ${params.totalPaid}` : 'Verified';

  const subject = `Your 9th NAF 2027 ${passLabel} (${ticketId})`;
  const textBody = [
    `Dear ${name},`,
    '',
    `Your 9th National Adventure Festival 2027 ${passLabel} has been confirmed.`,
    '',
    `Participant Name: ${name}`,
    `Institution: ${institution}`,
    `Pass Type: ${passLabel}`,
    ...(teamMembers ? [`Team Roster: ${teamMembers}`] : []),
    `Confirmed Segment(s): ${segmentsText}`,
    `Ticket Reference: ${ticketId}`,
    `Payment Status: ${paidStr}`,
    '',
    'Your high-security entry QR pass is attached to this email as "naf2027-gate-pass.png". Present the QR pass and your valid institutional ID card at the event gate on 26-27 March 2027.',
    'Do not share your QR pass publicly; each pass is valid for single check-in.',
    '',
    'Notre Dame Outward Bound Adventure Club (NDOBAC)',
  ].join('\n');

  const htmlBody = sharedEmailShell(
    passLabel,
    `Registration Confirmed: ${name}`,
    `
      <p style="margin:0 0 14px;font-size:14.5px;line-height:1.6;color:#f3ebdf">
        Your registration for the <strong>9th National Adventure Festival 2027</strong> is verified and your <strong>${escapeHtml(passLabel)}</strong> is ready.
      </p>
      <div style="padding:14px 16px;background:rgba(255,255,255,0.04);border:1px solid rgba(244,199,106,0.3);border-radius:10px;font-size:13px;line-height:1.7">
        <div><strong style="color:#f4c76a">Pass Type:</strong> ${escapeHtml(passLabel)}</div>
        <div><strong style="color:#f4c76a">Participant:</strong> ${escapeHtml(name)}</div>
        <div><strong style="color:#f4c76a">Institution:</strong> ${escapeHtml(institution)}</div>
        ${teamMembers ? `<div><strong style="color:#f4c76a">Team Roster:</strong> ${escapeHtml(teamMembers)}</div>` : ''}
        <div><strong style="color:#f4c76a">Segment(s):</strong> ${escapeHtml(segmentsText)}</div>
        <div><strong style="color:#f4c76a">Ticket Reference:</strong> <span style="font-family:ui-monospace,monospace;font-weight:700;color:#ffffff">${escapeHtml(ticketId)}</span></div>
        <div><strong style="color:#f4c76a">Status:</strong> ${escapeHtml(paidStr)}</div>
      </div>
      <div style="margin-top:18px;padding:16px;text-align:center;background:#ffffff;border-radius:12px;color:#2b0913">
        <img src="cid:naf2027qr" alt="Official Gate QR Pass" width="210" height="210" style="display:block;margin:0 auto;border-radius:6px" />
        <div style="margin-top:8px;font-family:ui-monospace,monospace;font-size:13px;font-weight:800;color:#3d091a">${escapeHtml(ticketId)}</div>
        <div style="font-size:11px;color:#6b4c54;margin-top:2px">Scan this official QR code at the NAF 2027 gate &bull; Single-entry verified</div>
      </div>
      <p style="margin:14px 0 0;font-size:12px;color:#cbb6bc;line-height:1.55">
        Bring this pass (on your phone or printed, PNG also attached) together with your valid school/college ID card. Keep your QR code private.
      </p>
    `,
  );

  return deliverEmail({
    toEmail: params.toEmail,
    subject,
    text: textBody,
    html: htmlBody,
    attachments: [
      {
        filename: 'naf2027-gate-pass.png',
        content: params.qrPngBuffer,
        contentType: 'image/png',
        cid: 'naf2027qr',
      },
    ],
  });
}
