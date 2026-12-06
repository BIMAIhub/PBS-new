import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { api, messageFrom, send } from './api';
import { Button, FormError, Status, useApiResource } from './ui';
import './helpdesk.css';

/* ============================================================================
   ALWAYS-ON PBS APPLICATION NOTIFICATIONS (BACKGROUND KEEPER + UI PANEL)
   ============================================================================ */
function base64UrlToBuffer(value: string): ArrayBuffer {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const raw = atob((value + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return buffer;
}

function currentDeviceLabel(): string {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone / iPad PBS App';
  if (/Android/i.test(ua)) return 'Android PBS App';
  if (/Mac/i.test(ua)) return 'Mac Desktop Browser';
  if (/Windows/i.test(ua)) return 'Windows Desktop Browser';
  return 'PBS Web App';
}

async function ensureBrowserPushSubscribed(requestPermission: boolean): Promise<{ ok: boolean; message: string }> {
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, message: 'This browser does not support Web Push notifications. Install PBS on Chrome, Edge, or Safari (Home Screen).' };
  }
  let permission = Notification.permission;
  if (permission === 'default' && requestPermission) {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return { ok: false, message: 'Allow notifications in your browser / phone settings to keep PBS alerts Always On.' };
  }

  const status = await api<{ ready: boolean; publicKey: string }>('/push/status');
  if (!status.ready || !status.publicKey) {
    return { ok: false, message: 'Push alerts need PBS server encryption key configured by Admin.' };
  }

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBuffer(status.publicKey),
    });
  }

  await send('/push/subscribe', {
    subscription: sub.toJSON(),
    label: currentDeviceLabel(),
    previews: true,
  });
  return { ok: true, message: 'PBS Application Notifications are now locked Always On for this device.' };
}

export function AlwaysOnNotificationKeeper() {
  useEffect(() => {
    let active = true;
    void api<{ effectiveAlwaysOn: boolean }>('/push/always-on')
      .then(async (res) => {
        if (!active || !res.effectiveAlwaysOn) return;
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          await ensureBrowserPushSubscribed(false).catch(() => {});
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  return null;
}

export function AlwaysOnNotificationsPanel({ admin = false, compact = false }: { admin?: boolean; compact?: boolean }) {
  const { data, error, refresh } = useApiResource<{ globalAlwaysOn: boolean; userAlwaysOn: boolean; effectiveAlwaysOn: boolean }>('/push/always-on');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');

  async function updateAlwaysOn(patch: { globalAlwaysOn?: boolean; userAlwaysOn?: boolean }, activateBrowser = false) {
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send('/push/always-on', patch, 'PUT');
      await refresh();
      if (activateBrowser) {
        const result = await ensureBrowserPushSubscribed(true);
        if (result.ok) setNotice(result.message);
        else setOpError(result.message);
      } else {
        setNotice('PBS Always-On notification preference saved.');
      }
    } catch (e) {
      setOpError(messageFrom(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pbs-always-on-card" aria-label="Always-On PBS Application Notifications">
      <div className="pbs-section-top">
        <h3>
          <BellRing size={18} color="#D4A94D" />
          PBS Application Notifications — Always On
        </h3>
        <Status value={data?.effectiveAlwaysOn ? 'Always On Active' : 'Standard'} />
      </div>
      {!compact && (
        <p>
          Keep real-time push alerts continuously enabled for live classes, Coordinator support tickets, Instructor Q&amp;A replies, fee receipts, and job updates. PBS automatically re-verifies your device subscription every time you open the app.
        </p>
      )}
      <FormError error={error || opError} />
      {notice && <p className="pbs-form-status" role="status" style={{ margin: 0 }}>{notice}</p>}

      {data && (
        <div className="pbs-live-stack" style={{ gap: 10 }}>
          {admin && (
            <label className="pbs-check">
              <input
                type="checkbox"
                disabled={busy}
                checked={data.globalAlwaysOn}
                onChange={(e) => void updateAlwaysOn({ globalAlwaysOn: e.target.checked })}
              />
              <span>
                <strong>Academy-wide Always-On Policy:</strong> Keep PBS application notifications Always On for all Students, Coordinators, Instructors &amp; Admins by default
              </span>
            </label>
          )}
          <label className="pbs-check">
            <input
              type="checkbox"
              disabled={busy}
              checked={data.userAlwaysOn}
              onChange={(e) => void updateAlwaysOn({ userAlwaysOn: e.target.checked }, e.target.checked)}
            />
            <span>Keep PBS application notifications Always On for my account &amp; device</span>
          </label>
          <div className="pbs-actions">
            <Button disabled={busy} onClick={() => void updateAlwaysOn({ userAlwaysOn: true }, true)}>
              <BellRing size={15} /> {busy ? 'Activating…' : 'Activate Always-On Alerts on This Device'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
