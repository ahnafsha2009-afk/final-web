const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[c] || c,
  );

let scannerStream: MediaStream | null = null;
let scannerScanTimer: ReturnType<typeof setInterval> | null = null;
let scannerCountdownTimer: ReturnType<typeof setInterval> | null = null;

interface OperatorInfo {
  operator_name?: string;
  scanner_id?: string;
  gate_location?: string;
}

interface PassInfo {
  participant_name?: string;
  institution_name?: string;
  ticket_id?: string;
}

export function stopScannerHardware(): void {
  if (scannerScanTimer) {
    clearInterval(scannerScanTimer);
    scannerScanTimer = null;
  }
  if (scannerCountdownTimer) {
    clearInterval(scannerCountdownTimer);
    scannerCountdownTimer = null;
  }
  if (scannerStream) {
    try {
      scannerStream.getTracks().forEach((t) => t.stop());
    } catch {
      /* ignore track stop errors */
    }
    scannerStream = null;
  }
}

export function closeOperatorScannerModal(): void {
  stopScannerHardware();
  document.getElementById('ndobac-scanner-modal')?.remove();
  if (location.hash === '#scanner') {
    history.replaceState(null, '', '#home');
  }
}

export async function openOperatorScannerModal(): Promise<void> {
  stopScannerHardware();
  document.getElementById('ndobac-scanner-modal')?.remove();
  const wrap = document.createElement('div');
  wrap.id = 'ndobac-scanner-modal';
  wrap.style.cssText =
    'position:fixed;inset:0;z-index:9990;background:rgba(4,4,6,.9);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:16px;overflow-y:auto';
  wrap.innerHTML = `
    <div style="width:100%;max-width:520px;background:#0e0b0d;border:1px solid rgba(217,124,147,.26);border-radius:18px;box-shadow:0 28px 80px rgba(0,0,0,.7);overflow:hidden;color:#f4f4f5">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid rgba(255,255,255,.08);background:linear-gradient(135deg,#2a0612,#0e0b0d)">
        <div>
          <div style="font-size:10.5px;letter-spacing:.18em;text-transform:uppercase;color:#e7a5b6;font-weight:700">9th NAF Gate Access</div>
          <div style="font-size:18px;font-weight:700;color:#fff">Operator QR Scanner</div>
        </div>
        <button type="button" id="scn-close" style="background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:10px;padding:6px 12px;cursor:pointer;font-size:13px">Close</button>
      </div>
      <div id="scn-body" style="padding:20px"></div>
    </div>`;
  document.body.appendChild(wrap);
  document.getElementById('scn-close')?.addEventListener('click', closeOperatorScannerModal);

  const body = document.getElementById('scn-body')!;

  const renderLogin = (errMsg: string) => {
    stopScannerHardware();
    body.innerHTML = `
      <form id="scn-login-form" style="display:flex;flex-direction:column;gap:12px">
        <p style="font-size:12.5px;color:#a1a1aa;margin:0">Sign in with your assigned <strong>SCAN-ID</strong> and <strong>PIN</strong>. Gate location &amp; Asia/Dhaka date are derived automatically by the server.</p>
        <div>
          <label style="display:block;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#d4d4d8;margin-bottom:4px">Scanner ID</label>
          <input id="scn-id" type="text" required placeholder="SCAN-XXXX-XXXX" autocomplete="username" style="width:100%;padding:11px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:#181316;color:#fff;font-family:ui-monospace,monospace;text-transform:uppercase">
        </div>
        <div>
          <label style="display:block;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#d4d4d8;margin-bottom:4px">Operator PIN</label>
          <input id="scn-pin" type="password" inputmode="numeric" required placeholder="6-digit PIN" autocomplete="current-password" style="width:100%;padding:11px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:#181316;color:#fff;font-family:ui-monospace,monospace">
        </div>
        <div id="scn-login-err" style="font-size:12.5px;color:#fca5a5;min-height:18px">${esc(errMsg || '')}</div>
        <button type="submit" id="scn-login-btn" class="cms-btn primary" style="padding:12px;font-size:14px">Sign In to Gate Desk</button>
      </form>`;
    document.getElementById('scn-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const sid = (document.getElementById('scn-id') as HTMLInputElement).value.trim();
      const pin = (document.getElementById('scn-pin') as HTMLInputElement).value.trim();
      const btn = document.getElementById('scn-login-btn') as HTMLButtonElement;
      const errEl = document.getElementById('scn-login-err')!;
      btn.disabled = true;
      btn.textContent = 'Signing in…';
      errEl.textContent = '';
      try {
        const { status, body: res } = await window.NDOBAC_SCANNER.login(sid, pin);
        if (status === 200 && res['ok']) {
          renderWorkspace((res['operator'] || {}) as OperatorInfo, null);
        } else {
          const rem =
            typeof res['attempts_remaining'] === 'number' ? ` (${res['attempts_remaining']} attempts left)` : '';
          const lock = res['locked_until']
            ? ` Locked until ${new Date(String(res['locked_until'])).toLocaleTimeString()}.`
            : '';
          errEl.textContent = `${String(res['error'] || 'Login failed.')}${rem}${lock}`;
        }
      } catch (err) {
        errEl.textContent = err instanceof Error ? err.message : 'Connection error.';
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sign In to Gate Desk';
      }
    });
  };

  const renderWorkspace = (operator: OperatorInfo, serverDate: string | null) => {
    stopScannerHardware();
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px;border-radius:12px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);margin-bottom:14px">
        <div>
          <div style="font-weight:700;color:#fff;font-size:14px">${esc(operator.operator_name)} <span style="font-family:ui-monospace,monospace;font-size:11.5px;color:#e7a5b6">(${esc(operator.scanner_id)})</span></div>
          <div style="font-size:12px;color:#a1a1aa">Gate: <strong style="color:#fde68a">${esc(operator.gate_location)}</strong>${serverDate ? ` &bull; Dhaka Date: <strong>${esc(serverDate)}</strong>` : ''}</div>
        </div>
        <button type="button" class="cms-btn" id="scn-logout" style="padding:6px 10px;font-size:12px">Sign Out</button>
      </div>

      <div style="margin-bottom:12px">
        <label style="display:block;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#a1a1aa;margin-bottom:4px">Entry Scope</label>
        <select id="scn-scope" style="width:100%;padding:9px 10px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:#181316;color:#fff">
          <option value="single_festival_entry" selected>Single Festival Entry (1 scan total)</option>
          <option value="daily_entry">Daily Entry (1 scan per Asia/Dhaka date)</option>
        </select>
      </div>

      <div id="scn-cam-wrap" hidden style="margin-bottom:12px;border-radius:12px;overflow:hidden;border:1px solid rgba(255,255,255,.14);background:#000">
        <video id="scn-video" playsinline muted style="width:100%;max-height:220px;object-fit:cover;display:block"></video>
      </div>

      <div style="display:flex;gap:8px;margin-bottom:10px">
        <input id="scn-qr-input" type="text" maxlength="512" placeholder="Paste or scan signed QR token (N9P2....)" style="flex:1;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:#181316;color:#fff;font-family:ui-monospace,monospace;font-size:12px">
        <button type="button" class="cms-btn primary" id="scn-verify-btn">Verify</button>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <button type="button" class="cms-btn" id="scn-cam-btn" style="flex:1">Start Camera Scanner</button>
      </div>
      <div id="scn-result"></div>`;

    const resultBox = document.getElementById('scn-result')!;
    const qrInput = document.getElementById('scn-qr-input') as HTMLInputElement;

    document.getElementById('scn-logout')?.addEventListener('click', async () => {
      await window.NDOBAC_SCANNER.logout();
      renderLogin('');
    });

    const doVerify = async (rawPayload: string) => {
      if (scannerCountdownTimer) {
        clearInterval(scannerCountdownTimer);
        scannerCountdownTimer = null;
      }
      const scope = (document.getElementById('scn-scope') as HTMLSelectElement).value as
        | 'daily_entry'
        | 'single_festival_entry';
      resultBox.innerHTML =
        '<div style="padding:12px;border-radius:12px;background:rgba(255,255,255,.05);font-size:13px;color:#d4d4d8">Verifying signed QR…</div>';
      const { status, body: res } = await window.NDOBAC_SCANNER.verify(rawPayload, scope);
      if (status === 401) {
        renderLogin(String(res['error'] || 'Session expired.'));
        return;
      }

      if (status === 409 && res['code'] === 'ALREADY_ENTERED') {
        const pass = (res['pass'] || {}) as PassInfo;
        resultBox.innerHTML = `
          <div style="padding:14px;border-radius:12px;border:1px solid rgba(245,158,11,.5);background:rgba(120,53,15,.32)">
            <div style="font-size:16px;font-weight:800;color:#fcd34d">ALREADY_ENTERED</div>
            <div style="font-size:12.5px;color:#fef3c7;margin-top:4px">${esc(pass.participant_name || '')} &bull; ${esc(pass.ticket_id || '')}</div>
            <div style="font-size:12px;color:#fde68a;margin-top:6px">Scanned at: <strong>${res['scanned_at'] ? esc(new Date(String(res['scanned_at'])).toLocaleString()) : 'unknown'}</strong></div>
            <div style="font-size:12px;color:#fde68a">By operator: <strong>${esc(res['operator_name'] || 'unknown')}</strong>${res['gate_location'] ? ` (${esc(res['gate_location'])})` : ''}</div>
          </div>`;
        return;
      }

      if (status !== 200 || !res['ok']) {
        resultBox.innerHTML = `
          <div style="padding:14px;border-radius:12px;border:1px solid rgba(239,68,68,.5);background:rgba(127,29,29,.35)">
            <div style="font-size:14px;font-weight:700;color:#fca5a5">${esc(res['code'] || 'REJECTED')}</div>
            <div style="font-size:12.5px;color:#fecaca;margin-top:4px">${esc(res['error'] || 'QR verification failed.')}</div>
          </div>`;
        return;
      }

      const pass = (res['pass'] || {}) as PassInfo;
      const expMs = new Date(String(res['expires_at'])).getTime();
      resultBox.innerHTML = `
        <div style="padding:14px;border-radius:12px;border:1px solid rgba(134,239,172,.35);background:rgba(20,83,45,.28)">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <div style="font-size:12px;font-weight:700;color:#86efac;text-transform:uppercase;letter-spacing:.08em">Step 1 Verified — Ready</div>
            <div id="scn-ttl" style="font-family:ui-monospace,monospace;font-size:12px;color:#fde68a">5:00</div>
          </div>
          <div style="font-size:16px;font-weight:700;color:#fff;margin-top:6px">${esc(pass.participant_name || '')}</div>
          <div style="font-size:12.5px;color:#d4d4d8">${esc(pass.institution_name || '')} &bull; <span style="font-family:ui-monospace,monospace">${esc(pass.ticket_id || '')}</span></div>
          <div style="font-size:11.5px;color:#a7f3d0;margin-top:6px">Gate: ${esc(res['gate_location'])} &bull; Date: ${esc(res['entry_date'])} &bull; Scope: ${esc(res['entry_scope'])}</div>
          <button type="button" id="scn-confirm-btn" class="cms-btn primary" style="width:100%;margin-top:12px;padding:12px;font-size:14px;background:#15803d;border-color:#22c55e">Step 2: Confirm Check-In &rarr;</button>
        </div>`;

      const updateTtl = () => {
        const leftSec = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
        const el = document.getElementById('scn-ttl');
        if (!el) return;
        el.textContent = `${Math.floor(leftSec / 60)}:${String(leftSec % 60).padStart(2, '0')}`;
        if (leftSec === 0) {
          if (scannerCountdownTimer) {
            clearInterval(scannerCountdownTimer);
            scannerCountdownTimer = null;
          }
          const cb = document.getElementById('scn-confirm-btn') as HTMLButtonElement | null;
          if (cb) {
            cb.disabled = true;
            cb.textContent = 'Expired — Re-scan QR';
          }
        }
      };
      updateTtl();
      scannerCountdownTimer = setInterval(updateTtl, 1000);

      document.getElementById('scn-confirm-btn')?.addEventListener('click', async () => {
        const btn = document.getElementById('scn-confirm-btn') as HTMLButtonElement | null;
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Checking in…';
        }
        if (scannerCountdownTimer) {
          clearInterval(scannerCountdownTimer);
          scannerCountdownTimer = null;
        }
        const { status: cStatus, body: cRes } = await window.NDOBAC_SCANNER.confirm(
          String(res['verification_token'] || ''),
        );
        if (cStatus === 401) {
          renderLogin(String(cRes['error'] || 'Session expired.'));
          return;
        }

        if (cStatus === 200 && cRes['code'] === 'ENTRY_ALLOWED') {
          const cPass = (cRes['pass'] || {}) as PassInfo;
          qrInput.value = '';
          resultBox.innerHTML = `
            <div style="padding:16px;border-radius:12px;border:1px solid #22c55e;background:rgba(20,83,45,.45);text-align:center">
              <div style="font-size:20px;font-weight:800;color:#86efac;letter-spacing:.04em">ENTRY_ALLOWED</div>
              <div style="font-size:14px;font-weight:600;color:#fff;margin-top:6px">${esc(cPass.participant_name || '')}</div>
              <div style="font-size:12px;color:#bbf7d0;margin-top:4px">${esc(cRes['gate_location'])} &bull; ${esc(cRes['operator_name'])} &bull; ${esc(new Date(String(cRes['scanned_at'])).toLocaleTimeString())}</div>
            </div>`;
        } else if (cStatus === 409 && cRes['code'] === 'ALREADY_ENTERED') {
          resultBox.innerHTML = `
            <div style="padding:14px;border-radius:12px;border:1px solid rgba(245,158,11,.5);background:rgba(120,53,15,.35)">
              <div style="font-size:16px;font-weight:800;color:#fcd34d">ALREADY_ENTERED</div>
              <div style="font-size:12px;color:#fde68a;margin-top:6px">Scanned at: <strong>${cRes['scanned_at'] ? esc(new Date(String(cRes['scanned_at'])).toLocaleString()) : 'unknown'}</strong></div>
              <div style="font-size:12px;color:#fde68a">By operator: <strong>${esc(cRes['operator_name'] || 'unknown')}</strong></div>
            </div>`;
        } else {
          resultBox.innerHTML = `
            <div style="padding:14px;border-radius:12px;border:1px solid rgba(239,68,68,.5);background:rgba(127,29,29,.35)">
              <div style="font-size:14px;font-weight:700;color:#fca5a5">${esc(cRes['code'] || 'ERROR')}</div>
              <div style="font-size:12.5px;color:#fecaca;margin-top:4px">${esc(cRes['error'] || 'Could not confirm check-in.')}</div>
            </div>`;
        }
      });
    };

    document.getElementById('scn-verify-btn')?.addEventListener('click', () => doVerify(qrInput.value.trim()));
    qrInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void doVerify(qrInput.value.trim());
      }
    });

    document.getElementById('scn-cam-btn')?.addEventListener('click', async (e) => {
      const btn = e.target as HTMLButtonElement;
      const camWrap = document.getElementById('scn-cam-wrap')!;
      const video = document.getElementById('scn-video') as HTMLVideoElement;
      if (scannerStream) {
        stopScannerHardware();
        camWrap.hidden = true;
        btn.textContent = 'Start Camera Scanner';
        return;
      }
      const BarcodeDetectorCtor = (
        window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => { detect: (v: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>> } }
      ).BarcodeDetector;
      if (!BarcodeDetectorCtor || !navigator.mediaDevices?.getUserMedia) {
        resultBox.innerHTML =
          '<div style="font-size:12.5px;color:#fde68a">Camera QR detection is unavailable on this browser. Use a USB scanner or paste the signed QR string above.</div>';
        return;
      }
      try {
        scannerStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        video.srcObject = scannerStream;
        await video.play();
        camWrap.hidden = false;
        btn.textContent = 'Stop Camera';
        const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
        scannerScanTimer = setInterval(async () => {
          try {
            const codes = await detector.detect(video);
            if (codes && codes.length && codes[0]?.rawValue) {
              const val = String(codes[0].rawValue).trim();
              qrInput.value = val;
              stopScannerHardware();
              camWrap.hidden = true;
              btn.textContent = 'Start Camera Scanner';
              await doVerify(val);
            }
          } catch {
            /* ignore detector frame error */
          }
        }, 350);
      } catch (err) {
        resultBox.innerHTML = `<div style="font-size:12.5px;color:#fca5a5">${esc(err instanceof Error ? err.message : 'Camera permission denied.')}</div>`;
      }
    });
  };

  const existing = await window.NDOBAC_SCANNER.me();
  if (existing.status === 200 && existing.body['ok']) {
    renderWorkspace(
      (existing.body['operator'] || {}) as OperatorInfo,
      typeof existing.body['server_date_dhaka'] === 'string' ? existing.body['server_date_dhaka'] : null,
    );
  } else {
    renderLogin('');
  }
}
