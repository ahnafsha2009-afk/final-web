import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TicketSvg, type TicketSvgProps, type TicketStatus } from '../components/TicketSvg.tsx';
import type { UnifiedTicket } from '../admin-auth.ts';

const mountedRoots = new WeakMap<HTMLElement, Root>();

export function mapUnifiedTicketToSvgProps(ticket: UnifiedTicket): TicketSvgProps {
  const passType = ticket.passType || 'solo';
  const passLabel =
    ticket.passLabel ||
    (passType === 'signature'
      ? 'SIGNATURE PASS'
      : passType === 'team'
        ? 'TEAM PASS'
        : 'SOLO UNIFIED PASS');

  const status: TicketStatus = ticket.checkedIn
    ? 'checked_in'
    : passType === 'signature'
      ? 'vip'
      : 'valid';

  const footerRight =
    passType === 'signature'
      ? 'SIGNATURE FLAGSHIP PASS'
      : passType === 'team'
        ? 'OFFICIAL TEAM PASS'
        : 'SOLO UNIFIED PASS';

  const stubTitle =
    passType === 'signature'
      ? 'SIGNATURE ENTRY STUB'
      : passType === 'team'
        ? 'TEAM ENTRY STUB'
        : 'OFFICIAL ENTRY STUB';

  const accessTier =
    ticket.accessTier ||
    (passType === 'signature'
      ? 'Signature Flagship · VIP'
      : passType === 'team'
        ? 'Team Event Entry'
        : 'Day 1 & 2 · All Solo');

  const segments = (ticket.verifiedSegments || []).map((seg, idx) => ({
    id: seg.regId || seg.segmentId || `${seg.title}-${idx}`,
    name: seg.title,
    category: seg.category || (passType === 'signature' ? 'Signature' : passType === 'team' ? 'Team' : 'Solo'),
    code: seg.regId || undefined,
    fee: Number(seg.amount) || 0,
  }));

  return {
    ticketId: ticket.ticketId,
    participantName: ticket.participantName,
    institution: ticket.institutionName,
    venue: 'Notre Dame College, Dhaka',
    batch: ticket.classBatch || '—',
    maskedEmail: ticket.maskedEmail || 'verified@ndobac.org',
    accessTier,
    passLabel,
    footerRight,
    stubTitle,
    teamSubline: passType === 'team' && ticket.teamMembers ? ticket.teamMembers : undefined,
    festivalDates: '26–27 MAR 2027',
    stubCallout: "23°43'N 90°25'E · VALID 26–27 MAR",
    issuedDate: ticket.issuedDate || 'Verified 2027',
    totalPaid: Number(ticket.totalPaid) || 0,
    segments,
    qrValue: ticket.qrPayload || ticket.ticketId,
    status,
    day1Checked: Boolean(ticket.checkedIn),
    day2Checked: false,
    showVipRibbon: passType === 'signature',
    ndcLogoSrc: '/images/ndc-logo.png?v=2',
    ndobacLogoSrc: '/images/ndobac-logo.png?v=2',
    naf9ShieldSrc: '/images/naf9-shield.png?v=2',
  };
}

export function renderTicketSvgInto(container: HTMLElement, ticket: UnifiedTicket): void {
  let root = mountedRoots.get(container);
  if (!root) {
    container.innerHTML = '';
    root = createRoot(container);
    mountedRoots.set(container, root);
  }
  root.render(createElement(TicketSvg, mapUnifiedTicketToSvgProps(ticket)));
}

export function unmountTicketSvgFrom(container: HTMLElement): void {
  const root = mountedRoots.get(container);
  if (root) {
    root.unmount();
    mountedRoots.delete(container);
  }
}
