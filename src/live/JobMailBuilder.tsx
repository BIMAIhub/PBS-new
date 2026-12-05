import { useState, type FormEvent } from 'react';
import { Check, Mail, RefreshCw, Send, Users } from 'lucide-react';
import { api, messageFrom, send } from './api';
import { Button, Empty, Field, FormError, Input, Panel, Status, useApiResource, value } from './ui';
import './roles-tickets.css';

interface StudentOption {
  id: string;
  name: string;
  email: string;
}

interface MailHistoryItem {
  id: string;
  recipientEmail: string;
  recipientName: string;
  subject: string;
  status: string;
  sentAt: string;
}

export function JobMailBuilder({
  courses,
  students,
  mailReady,
}: {
  courses: { id: string; title: string }[];
  students: StudentOption[];
  mailReady: boolean;
}) {
  const [courseId, setCourseId] = useState(courses[0]?.id || '');
  const [selectedIds, setSelectedIds] = useState<string[]>(() => students.map((s) => s.id));
  const [company, setCompany] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [location, setLocation] = useState('');
  const [experience, setExperience] = useState('Fresher / 0–2 yrs BIM');
  const [applyLink, setApplyLink] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const history = useApiResource<{ items: MailHistoryItem[] }>('/mail/history');

  function toggleStudent(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSend(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const form = new FormData(e.currentTarget);
      const res = await send<{ sent: number; failed: number }>('/mail/campaigns', {
        title: `Job Alert: ${roleTitle} at ${company}`.slice(0, 140),
        subject: value(form, 'subject') || `BIM Job Opportunity: ${roleTitle} at ${company}`,
        body: value(form, 'body'),
        recipientIds: selectedIds,
        sendNow: true,
      });
      setNotice(`Job opportunity email sent: ${res.sent} delivered${res.failed ? `, ${res.failed} failed` : ''}.`);
      await history.refresh();
    } catch (err) {
      setError(messageFrom(err));
    } finally {
      setBusy(false);
    }
  }

  const defaultBody = [
    'Hello Learner,',
    '',
    `A new BIM / AEC opportunity is open for candidates in ${courses.find((c) => c.id === courseId)?.title || 'Pragmatic BIM Solution'}:`,
    '',
    `Company: ${company || '[Company Name]'}`,
    `Role: ${roleTitle || '[BIM Modeler / Engineer]'}`,
    `Location: ${location || '[Location / Hybrid / Remote]'}`,
    `Experience: ${experience}`,
    applyLink ? `Apply / Details: ${applyLink}` : '',
    notes ? `\nAdditional instructions:\n${notes}` : '',
    '',
    'Prepare your portfolio, resume, and Revit/Navisworks samples and reach out to your coordinator if you need guidance.',
    '',
    'Best regards,',
    'Placement & Coordination Desk · Pragmatic BIM Solution',
  ].filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n');

  return (
    <div className="pbs-live-stack">
      <Panel
        title="Job opportunity & placement mail builder"
        action={<Status value={mailReady ? 'Mailbox ready' : 'Mailbox not connected'} />}
      >
        {!mailReady && (
          <p className="pbs-form-error">
            Ask the PBS Administrator to connect a company mailbox in <strong>OneDrive &amp; email</strong> before sending job emails.
          </p>
        )}
        <FormError error={error} />
        {notice && <p className="pbs-form-status" role="status">{notice}</p>}

        <form className="pbs-live-form" onSubmit={(e) => void handleSend(e)}>
          <div className="pbs-form-grid">
            <Field label="Course context">
              <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
            </Field>
            <Input label="Hiring company" value={company} maxLength={120} required placeholder="e.g. Dar Al-Handasah / WSP / AECOM" onChange={(e) => setCompany(e.target.value)} />
            <Input label="Job role / title" value={roleTitle} maxLength={120} required placeholder="e.g. BIM Engineer (Revit MEP)" onChange={(e) => setRoleTitle(e.target.value)} />
            <Input label="Location / Mode" value={location} maxLength={120} placeholder="e.g. Pune / Mumbai / Remote" onChange={(e) => setLocation(e.target.value)} />
            <Input label="Experience required" value={experience} maxLength={100} onChange={(e) => setExperience(e.target.value)} />
            <Input label="Application / JD link (optional)" type="url" value={applyLink} maxLength={500} onChange={(e) => setApplyLink(e.target.value)} />
          </div>

          <Field label="Extra coordinator notes (optional)">
            <textarea rows={2} maxLength={800} value={notes} placeholder="e.g. Share CV & sample model before Friday 5 PM." onChange={(e) => setNotes(e.target.value)} />
          </Field>

          <Input
            label="Email subject"
            name="subject"
            key={`subj-${company}-${roleTitle}`}
            defaultValue={`Job Opportunity: ${roleTitle || 'BIM Role'} — ${company || 'AEC Firm'}`}
            maxLength={180}
            required
          />

          <Field label="Email body">
            <textarea
              name="body"
              key={`body-${courseId}-${company}-${roleTitle}-${location}-${experience}-${applyLink}-${notes}`}
              rows={11}
              maxLength={6000}
              defaultValue={defaultBody}
              required
            />
          </Field>

          <div className="pbs-inset pbs-live-stack">
            <div className="pbs-section-top">
              <strong><Users size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />Recipients ({selectedIds.length} of {students.length} assigned students selected)</strong>
              <div className="pbs-actions">
                <Button quiet onClick={() => setSelectedIds(students.map((s) => s.id))}>Select all</Button>
                <Button quiet onClick={() => setSelectedIds([])}>Clear</Button>
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {students.map((st) => {
                const checked = selectedIds.includes(st.id);
                return (
                  <label className="pbs-check" key={st.id} style={{ minWidth: 210 }}>
                    <input type="checkbox" checked={checked} onChange={() => toggleStudent(st.id)} />
                    <span>{st.name} <small className="pbs-muted">({st.email})</small></span>
                  </label>
                );
              })}
              {!students.length && <span className="pbs-muted pbs-small">No assigned students available yet.</span>}
            </div>
          </div>

          <div className="pbs-actions">
            <button className="pbs-button pbs-button-primary" type="submit" disabled={busy || !mailReady || !selectedIds.length}>
              <Send size={15} /> {busy ? 'Sending…' : `Send job email to ${selectedIds.length} student(s)`}
            </button>
          </div>
        </form>
      </Panel>

      <Panel
        title="Recent sent emails"
        action={<Button quiet onClick={() => void api('/mail/history').then(() => history.refresh())}><RefreshCw size={14} /> Refresh</Button>}
      >
        {!history.data?.items?.length ? (
          <Empty title="No sent mail history yet" />
        ) : (
          history.data.items.slice(0, 15).map((item) => (
            <div className="pbs-record-row" key={item.id}>
              <div>
                <strong>{item.subject}</strong>
                <p className="pbs-muted pbs-small">To: {item.recipientName ? `${item.recipientName} <${item.recipientEmail}>` : item.recipientEmail} · {dateTimeLabel(item.sentAt)}</p>
              </div>
              <span className="pbs-assignment-chip"><Check size={12} /> {item.status}</span>
            </div>
          ))
        )}
      </Panel>
    </div>
  );
}
