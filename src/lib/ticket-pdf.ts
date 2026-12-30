import { jsPDF } from 'jspdf';
import type { UnifiedTicket } from '../admin-auth.ts';

async function inlineImageAsDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image blob'));
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

async function rasterizeSvgToPngDataUrl(svgEl: SVGSVGElement, scale = 3): Promise<string | null> {
  try {
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('width', '920');
    clone.setAttribute('height', '472');

    // Inline local raster logos so canvas never taints during export
    const imgs = [...clone.querySelectorAll('image')];
    await Promise.all(
      imgs.map(async (imgEl) => {
        const href = imgEl.getAttribute('href') || imgEl.getAttribute('xlink:href') || '';
        if (!href || href.startsWith('data:')) return;
        const dataUrl = await inlineImageAsDataUrl(href);
        if (dataUrl) {
          imgEl.setAttribute('href', dataUrl);
          imgEl.removeAttribute('xlink:href');
        }
      }),
    );

    const serialized = new XMLSerializer().serializeToString(clone);
    const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const objUrl = URL.createObjectURL(svgBlob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('SVG image decode failed'));
        el.src = objUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 920 * scale;
      canvas.height = 472 * scale;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

export async function generateUnifiedTicketPdf(
  ticket: UnifiedTicket,
  svgEl?: SVGSVGElement | null,
): Promise<void> {
  const passSlug = (ticket.passType || 'solo').toUpperCase();
  if (svgEl) {
    const pngDataUrl = await rasterizeSvgToPngDataUrl(svgEl, 3);
    if (pngDataUrl) {
      const widthMm = 216;
      const heightMm = Number(((widthMm * 472) / 920).toFixed(2));
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [widthMm, heightMm] });
      doc.addImage(pngDataUrl, 'PNG', 0, 0, widthMm, heightMm, undefined, 'FAST');
      doc.save(`NDOBAC-9th-NAF-${passSlug}-${ticket.ticketId}.pdf`);
      return;
    }
  }

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [210, 108] });

  // Cream main ticket background
  doc.setFillColor(248, 243, 234);
  doc.roundedRect(6, 6, 198, 96, 4, 4, 'F');
  doc.setDrawColor(114, 22, 47);
  doc.setLineWidth(0.6);
  doc.roundedRect(6, 6, 198, 96, 4, 4, 'S');

  // Deep burgundy header band
  doc.setFillColor(74, 15, 33);
  doc.rect(6, 6, 198, 18, 'F');

  doc.setTextColor(244, 199, 106);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('NOTRE DAME OUTWARD BOUND ADVENTURE CLUB', 14, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(232, 220, 200);
  doc.text('NDOBAC  •  EST. 1966  •  DHAKA', 14, 19);

  doc.setTextColor(244, 199, 106);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('9TH EDITION • 2027', 132, 16, { align: 'right' });

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(8);
  doc.text('OFFICIAL ENTRY STUB', 171, 13.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(232, 220, 200);
  doc.text('ADMIT ONE • DAY 1 & 2', 171, 18.5, { align: 'center' });

  // Perforated vertical divider
  doc.setDrawColor(158, 136, 128);
  doc.setLineWidth(0.4);
  doc.setLineDashPattern([2, 2], 0);
  doc.line(140, 24, 140, 102);
  doc.setLineDashPattern([], 0);

  // Event Title & Meta
  doc.setTextColor(45, 11, 22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('9th National Adventure Festival 2027', 14, 34);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(92, 64, 72);
  doc.text('26–27 March 2027   •   Notre Dame College, Dhaka   •   Day 1 & Day 2', 14, 40.5);

  doc.setDrawColor(214, 200, 185);
  doc.line(14, 44, 134, 44);

  // Participant Name & Ticket ID Box
  doc.setFontSize(7);
  doc.setTextColor(124, 100, 106);
  doc.setFont('helvetica', 'bold');
  doc.text('PARTICIPANT NAME', 14, 50);
  doc.setFontSize(13);
  doc.setTextColor(35, 10, 18);
  doc.text(ticket.participantName.slice(0, 34), 14, 57);

  doc.setDrawColor(74, 15, 33);
  doc.setLineWidth(0.6);
  doc.roundedRect(88, 47.5, 46, 14, 2, 2, 'S');
  doc.setFontSize(6.5);
  doc.setTextColor(124, 100, 106);
  doc.text('TICKET ID', 111, 52, { align: 'center' });
  doc.setFont('courier', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(74, 15, 33);
  doc.text(ticket.ticketId, 111, 58, { align: 'center' });

  doc.setDrawColor(214, 200, 185);
  doc.line(14, 65, 134, 65);

  // Institution & Class / Batch
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(124, 100, 106);
  doc.text('INSTITUTION', 14, 70.5);
  doc.text('CLASS / BATCH', 88, 70.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(35, 10, 18);
  doc.text(ticket.institutionName.slice(0, 38), 14, 76);
  doc.text((ticket.classBatch || '—').slice(0, 20), 88, 76);

  // Verified Segments + Total
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(124, 100, 106);
  doc.text(`VERIFIED SEGMENTS (${ticket.verifiedSegments.length})`, 14, 83);
  doc.setTextColor(21, 100, 58);
  doc.text(`TOTAL PAID: TK ${ticket.totalPaid}`, 134, 83, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(45, 11, 22);
  const segText = ticket.verifiedSegments
    .map((s) => `${s.title} (${s.amount > 0 ? 'TK ' + s.amount : 'Free'})`)
    .join(' • ');
  doc.text(doc.splitTextToSize(segText, 118).slice(0, 2), 14, 88.5);

  doc.setFontSize(6.5);
  doc.setTextColor(124, 100, 106);
  doc.text(
    'Present this pass (printed or on phone) with a valid institutional ID card at the gate. Non-transferable.',
    14,
    97.5,
  );

  // Right stub QR code (encodes opaque signed QR token)
  if (ticket.qrDataUrl && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(ticket.qrDataUrl)) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(149, 30, 44, 44, 2, 2, 'F');
    doc.addImage(ticket.qrDataUrl, 'PNG', 151, 32, 40, 40);
  }
  doc.setFont('courier', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(74, 15, 33);
  doc.text(ticket.ticketId, 171, 80, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(124, 100, 106);
  doc.text('SCAN QR AT ENTRY GATE', 171, 85, { align: 'center' });

  doc.setDrawColor(74, 15, 33);
  doc.rect(155, 88.5, 4, 4);
  doc.rect(173, 88.5, 4, 4);
  doc.setFontSize(7);
  doc.setTextColor(45, 11, 22);
  doc.text('DAY 1', 160.5, 91.6);
  doc.text('DAY 2', 178.5, 91.6);

  doc.setFontSize(6.5);
  doc.setTextColor(124, 100, 106);
  doc.text('NOTRE DAME COLLEGE • DHAKA', 171, 97.5, { align: 'center' });

  doc.save(`NDOBAC-9th-NAF-${ticket.ticketId}.pdf`);
}
