import {MailConnectionSettings} from './MailConnectionSettings';
import {DeleteCampaign} from './DeleteCampaign';
import {MailDeliverability} from './MailDeliverability';
import { useEffect, useState } from 'react';
import { Briefcase, Eye, Mail, Plus, RefreshCw, Save, Send, Settings2 } from 'lucide-react';
import { PortalDialog } from '../components/student-dashboard/PortalUI';
import { messageFrom, send } from './api';
import { createEmptyJob, JobMailBuilder, serializeJobUpdateMessage, suggestJobSubject, type JobPostingDraft } from './JobMailBuilder';
import type { MailAutomation, MailCampaign, MailDelivery, MailTemplate, MailTemplateId } from './engagement-types';
import type { CourseLead } from './education-types';
import type { StudentRecord } from './types';
import { Button, dateTimeLabel, Empty, Field, FormError, Input, Panel, Status, useApiResource } from './ui';

interface MailData { effectiveSenderId?:string;templates: MailTemplate[]; automation: MailAutomation; senders: { id: string; email: string; name: string }[]; scheduledProcessing: boolean; campaigns: MailCampaign[]; deliveries: MailDelivery[] }
const placeholders = '{{name}}, {{email}}, {{academy}}, {{course}}, {{balance}}, {{reward}}, {{message}}, {{sign_in_url}}, {{explore_url}}, {{app_url}}';
type MailResult = { accepted: number; failed: number; uncertain: number; skipped: number };
const deliveryNotice = (r: MailResult) => `${r.accepted} accepted by the mail provider · ${r.failed} failed · ${r.uncertain} uncertain · ${r.skipped} skipped. Check the delivery log below.`;

export function MailCenter({ students, adminId, initialAudience, coordinatorMode = false }: { students: StudentRecord[]; adminId: string; initialAudience?:'leads'; coordinatorMode?: boolean }) {
  const resource = useApiResource<MailData>('/admin/mail'), [tab, setTab] = useState<'campaigns' | 'templates' | 'automation'>('campaigns');
  const [deleting,setDeleting]=useState<string>();
  const [compose, setCompose] = useState<false | 'default' | 'job'>(initialAudience ? 'default' : false), [preview, setPreview] = useState(''), [sending, setSending] = useState<MailCampaign>();
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const data = resource.data, connected = Boolean(data?.effectiveSenderId||data?.senders.some(s=>s.id===adminId));
  const availableTemplates = data ? (coordinatorMode ? data.templates.filter(t => t.id !== 'payment_reminder') : data.templates) : [];

  async function operation(path: string, body?: unknown) { setBusy(true); setError(''); setNotice(''); try { const result = await send<MailResult>(path, body); setNotice(result.accepted !== undefined ? deliveryNotice(result) : 'Saved.'); await resource.refresh(); setSending(undefined); } catch (e) { setError(messageFrom(e)); } finally { setBusy(false); } }
  async function showPreview(template: {subject: string; body: string; marketing?: boolean; message?: string}) { setError(''); try { setPreview((await send<{ html: string }>('/admin/mail/preview', template)).html); } catch (e) { setError(messageFrom(e)); } }
  return <div className="pbs-live-stack"><section className="pbs-engagement-hero"><div className="pbs-engagement-hero-copy"><p className="pbs-eyebrow">Keep your learners informed</p><h2>A personal message.<br />A consistent PBS experience.</h2><p>Welcome learners, share BIM job alerts with company logos &amp; LinkedIn posts, announce offers, and keep a clear record of every email.</p></div><Mail size={72} strokeWidth={1} /></section>
    {!coordinatorMode && deleting && <DeleteCampaign id={deleting} onClose={()=>setDeleting(undefined)} onSaved={async()=>{setDeleting(undefined);setNotice('Campaign history deleted from PBS.');await resource.refresh();}}/>}
    <FormError error={error || resource.error} />{notice && <p className="pbs-form-status" role="status">{notice}</p>}
    {!coordinatorMode && <>
      <div className="pbs-actions"><Button quiet disabled={busy} onClick={async()=>{setBusy(true);setError('');setNotice('');try{const result=await send<{email:string;provider:'titan'|'microsoft'|'gmail'}>('/admin/mail/check-connection',{});setNotice(`${result.provider==='gmail'?'Google Gmail SMTP':result.provider==='titan'?'Titan SMTP':'Microsoft 365'} mailing account ${result.email} is verified. This check does not send an email.`);}catch(e){setError(messageFrom(e));}finally{setBusy(false);}}}>Check mailing connection</Button></div>
      <div className="pbs-live-tabs" role="group" aria-label="Email tools"><button type="button" aria-pressed={tab === 'campaigns'} onClick={() => setTab('campaigns')}><Send size={16} />Campaigns & delivery</button><button type="button" aria-pressed={tab === 'templates'} onClick={() => setTab('templates')}><Mail size={16} />Message templates</button><button type="button" aria-pressed={tab === 'automation'} onClick={() => setTab('automation')}><Settings2 size={16} />Automatic messages</button></div>
      <MailConnectionSettings onSaved={resource.refresh}/>
      <MailDeliverability/>
    </>}
    {!data && !resource.error && <p className="pbs-muted" role="status">Loading your email tools…</p>}
    {data && tab === 'campaigns' && <>{!connected && <p className="pbs-form-status">{coordinatorMode ? 'Ask the Administrator to connect a company mailbox before sending campaigns. You can draft and preview now.' : 'Connect your company mailbox below or in OneDrive & email to send campaigns. You can prepare and preview drafts now.'}</p>}<Panel title="Email campaigns" action={<div className="pbs-actions"><Button quiet onClick={() => setCompose('job')}><Briefcase size={16} />Create job update</Button><Button onClick={() => setCompose('default')}><Plus size={16} />Create campaign</Button></div>}>
      {!data.campaigns.length && <Empty title="Your first message starts here">Choose a template or create a BIM Job Update with company logos &amp; LinkedIn posts, select your audience, and preview before sending.</Empty>}
      {data.campaigns.map(c => <article className="pbs-mail-campaign" key={c.id}><div className="pbs-section-top"><div><h3>{c.title}</h3><p className="pbs-muted">{c.subject}</p></div><Status value={c.status} /></div><dl className="pbs-mail-counts"><div><dt>Recipients</dt><dd>{c.total}</dd></div><div><dt>Accepted</dt><dd>{c.accepted}</dd></div><div><dt>Queued</dt><dd>{c.pending}</dd></div><div><dt>Failed</dt><dd>{c.failed}</dd></div><div><dt>Check delivery</dt><dd>{c.uncertain}</dd></div><div><dt>Skipped</dt><dd>{c.skipped}</dd></div></dl><div className="pbs-actions">{!coordinatorMode && <Button quiet disabled={busy} onClick={()=>setDeleting(c.id)}>Delete history</Button>}<Button quiet onClick={() => void showPreview({ ...c, marketing: data.templates.find(t => t.id === c.templateId)?.marketing })}><Eye size={16} />Preview</Button>{c.status === 'draft' && <Button disabled={busy || !connected} onClick={() => setSending(c)}><Send size={16} />Review & send</Button>}{c.status === 'queued' && c.pending > 0 && <Button disabled={busy || !connected} onClick={() => void operation('/admin/mail/process')}><Send size={16} />Send next queued batch</Button>}{c.status !== 'cancelled' && (c.status === 'draft' || c.pending > 0) && <Button quiet disabled={busy} onClick={() => void operation(`/admin/mail/campaigns/${c.id}/cancel`, { revision: c.revision })}>Cancel unsent emails</Button>}</div></article>)}
      <p className="pbs-muted pbs-small">Each batch sends up to 10 queued messages from the connected academy mailbox. “Accepted” means the mail provider accepted the request; it does not confirm inbox delivery.</p>
    </Panel><Panel title="Recent delivery log" action={<Button quiet disabled={busy} onClick={() => void resource.refresh()}><RefreshCw size={16} />Refresh</Button>}>{!data.deliveries.length && <Empty title="No emails queued yet">Future messages also appear here.</Empty>}{data.deliveries.map(d => <article className="pbs-record-row pbs-mail-delivery" key={d.id}><div><h3>{d.subject}</h3><p>{d.name} · {d.email}</p><p className="pbs-muted pbs-small">{dateTimeLabel(d.createdAt)}{d.error ? ` · ${d.error}` : ''}</p></div><Status value={d.status} />{d.status==='failed'&&d.kind&&d.kind!=='campaign'&&<p className="pbs-muted pbs-small">Retry from {d.kind==='certificate'?'the certificate viewer':'the student access dialog'} after resolving the reported issue.</p>}{d.status === 'failed' && (!d.kind||d.kind==='campaign') && <Button quiet disabled={busy || !connected} onClick={() => void operation(`/admin/mail/deliveries/${d.id}/retry`)}>Queue confirmed failure again</Button>}</article>)}</Panel></>}
    {!coordinatorMode && data && tab === 'templates' && <TemplateEditor templates={data.templates} onSaved={resource.refresh} onPreview={showPreview} />}
    {!coordinatorMode && data && tab === 'automation' && <Panel title="Automatic course messages"><form key={JSON.stringify(data.automation)} className="pbs-live-form" onSubmit={async e => { e.preventDefault(); const form = new FormData(e.currentTarget); setBusy(true); setError(''); try { await send('/admin/mail/automation', { enabled: form.has('enabled'), senderId: String(form.get('senderId') || ''), welcome: form.has('welcome'), certificate: form.has('certificate'), referral_credit: form.has('referral_credit'),payout_paid:form.has('payout_paid') }, 'PUT'); await resource.refresh(); setNotice('Automatic email settings saved. Only future events create messages.'); } catch (problem) { setError(messageFrom(problem)); } finally { setBusy(false); } }}><Field label="Connected sending account"><select name="senderId" defaultValue={data.automation.senderId}><option value="">Use the only connected mailing account</option>{data.senders.map(s => <option value={s.id} key={s.id}>{s.name} · {s.email}</option>)}</select></Field><label className="pbs-check"><input name="enabled" type="checkbox" defaultChecked={data.automation.enabled} />Enable automatic messages</label><label className="pbs-check"><input name="welcome" type="checkbox" defaultChecked={data.automation.welcome} />Welcome after enrollment approval</label><label className="pbs-check"><input name="certificate" type="checkbox" defaultChecked={data.automation.certificate} />Congratulations when a certificate is earned</label><label className="pbs-check"><input name="referral_credit" type="checkbox" defaultChecked={data.automation.referral_credit} />Confirmation when a referral reward is credited</label><label className="pbs-check"><input name="payout_paid" type="checkbox" defaultChecked={data.automation.payout_paid}/>Confirmation after an admin records a referral bank transfer</label><p className="pbs-muted">Messages enter the delivery queue once per event. Temporary passwords use the existing private access-sharing flow and are never stored in campaign templates.</p><p className="pbs-form-status">{data.scheduledProcessing ? 'Daily processing is configured for 9:00 AM India time. You can also send queued messages below.' : 'The daily job needs CRON_SECRET in the hosting environment. Until configured, send the queue manually here.'}</p><div className="pbs-actions"><button className="pbs-button pbs-button-primary" disabled={busy}><Save size={16} />Save automatic messages</button><Button quiet disabled={busy || !connected} onClick={() => void operation('/admin/mail/process')}>Send my next queued batch</Button></div></form></Panel>}
    {compose && data && <CampaignComposer coordinatorMode={coordinatorMode} initialTemplateId={compose === 'job' ? 'job_update' : 'update'} initialAudience={initialAudience} templates={availableTemplates} students={students} onClose={() => setCompose(false)} onPreview={showPreview} onSaved={async () => { await resource.refresh(); setCompose(false); setNotice('Campaign draft saved. Review the recipient count and preview before sending.'); }} />}
    {sending && <PortalDialog title="Send this campaign" onClose={() => { if (!busy) setSending(undefined); }}><p className="pbs-muted">{sending.title}</p><h3>{sending.subject}</h3><p className="pbs-mail-send-summary">This queues a personalized email for <strong>{sending.total} recipients</strong> and sends the first batch through the selected company mailbox. Unsubscribed marketing contacts and inactive students are skipped.</p><div className="pbs-dialog-actions"><Button quiet disabled={busy} onClick={() => setSending(undefined)}>Back</Button><Button disabled={busy} onClick={() => void operation(`/admin/mail/campaigns/${sending.id}/send`, { revision: sending.revision })}><Send size={16} />{busy ? 'Sending…' : 'Queue campaign & send first batch'}</Button></div></PortalDialog>}
    {preview && <PortalDialog title="PBS email preview" className="pbs-dialog-wide" onClose={() => setPreview('')}><iframe className="pbs-mail-preview" title="Branded email preview" sandbox="" srcDoc={preview} /><p className="pbs-muted pbs-small">This is a sample recipient preview. Names, course fees and links are personalized when the campaign is queued.</p></PortalDialog>}
  </div>;
}

function TemplateEditor({ templates, onSaved, onPreview }: { templates: MailTemplate[]; onSaved: () => Promise<unknown>; onPreview: (draft: MailTemplate) => Promise<void> }) {
  const [id, setId] = useState<MailTemplateId>('welcome'), [draft, setDraft] = useState(templates[0]), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { setDraft(templates.find(t => t.id === id)!); setNotice(''); }, [id, templates]);
  return <Panel title="Branded message templates"><form className="pbs-live-form" onSubmit={async event => { event.preventDefault(); setBusy(true); setError(''); try { await send(`/admin/mail/templates/${id}`, draft, 'PUT'); await onSaved(); setNotice('Template saved. Future messages use this version.'); } catch (e) { setError(messageFrom(e)); } finally { setBusy(false); } }}><FormError error={error} /><Field label="Message type"><select value={id} onChange={e => setId(e.target.value as MailTemplateId)}>{templates.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field><Input label="Email subject" value={draft.subject} maxLength={160} required onChange={e => setDraft(current => ({ ...current, subject: e.target.value }))} /><Field label="Message body" note={`Available personalization: ${placeholders}`}><textarea rows={14} maxLength={16000} required value={draft.body} onChange={e => setDraft(current => ({ ...current, body: e.target.value }))} /></Field><p className="pbs-muted pbs-small">The website’s academy name and colors are applied automatically. Write plain text; PBS safely formats the HTML email. {draft.marketing ? 'This template includes marketing unsubscribe controls.' : 'This is an account or course service message.'}</p>{notice && <p className="pbs-form-status" role="status">{notice}</p>}<div className="pbs-actions"><button className="pbs-button pbs-button-primary" disabled={busy}><Save size={16} />{busy ? 'Saving…' : 'Save template'}</button><Button quiet onClick={() => void onPreview(draft)}><Eye size={16} />Preview email</Button></div></form></Panel>;
}

function LeadRecipientPicker({ leadIds, onChange }: { leadIds: string[]; onChange: (ids: string[]) => void }) {
  const [filter, setFilter] = useState('');
  const leads = useApiResource<{ leads: CourseLead[] }>('/admin/leads');
  return <div className="pbs-mail-recipient-picker">
    <Input label="Find leads by name, email or course" value={filter} onChange={e => setFilter(e.target.value)} />
    <FormError error={leads.error} />
    <p className="pbs-muted">{leadIds.length} selected · Existing opt-outs and non-consenting leads are excluded.</p>
    {leads.data?.leads.filter(l => l.consent && !l.optedOut && `${l.name} ${l.email} ${l.courseTitle}`.toLowerCase().includes(filter.toLowerCase())).map(l => (
      <label className="pbs-check" key={l.id}>
        <input type="checkbox" checked={leadIds.includes(l.id)} onChange={e => onChange(e.target.checked ? [...leadIds, l.id] : leadIds.filter(id => id !== l.id))} />
        {l.name} · {l.courseTitle}<small>{l.email}</small>
      </label>
    ))}
  </div>;
}

function CampaignComposer({ templates, students, onClose, onSaved, onPreview, initialAudience, initialTemplateId = 'update', coordinatorMode = false }: { initialAudience?:'leads'; initialTemplateId?: MailTemplateId; templates: MailTemplate[]; students: StudentRecord[]; onClose: () => void; onSaved: () => Promise<void>; onPreview: (draft: MailTemplate & {message: string}) => Promise<void>; coordinatorMode?: boolean }) {
  const [draft, setDraft] = useState(() => templates.find(t => t.id === initialTemplateId) || templates.find(t => t.id === 'update') || templates[0]);
  const [mode, setMode] = useState(initialAudience||'students');
  const [message, setMessage] = useState('');
  const [jobs, setJobs] = useState<JobPostingDraft[]>(() => [createEmptyJob()]);
  const [jobIntro, setJobIntro] = useState('');
  const [subjectTouched, setSubjectTouched] = useState(false);
  const [selected, setSelected] = useState<string[]>([]), [leadIds,setLeadIds]=useState<string[]>([]), [filter, setFilter] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const eligible = students.filter(s => (!s.accountStatus || s.accountStatus === 'active') && s.enrollments.some(e => e.status === 'approved'));
  const isJob = draft.id === 'job_update';
  const effectiveMessage = isJob ? serializeJobUpdateMessage(jobs, jobIntro) : message;

  function handleJobsChange(nextJobs: JobPostingDraft[]) {
    setJobs(nextJobs);
    if (!subjectTouched) {
      setDraft(current => ({ ...current, subject: suggestJobSubject(nextJobs) }));
    }
  }

  return <PortalDialog title={isJob ? 'Create BIM job update campaign' : 'Create email campaign'} className="pbs-dialog-wide" onClose={() => { if (!busy) onClose(); }}><form className="pbs-live-form" onSubmit={async event => {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setError('');
    try {
      if (isJob && !effectiveMessage.includes('[[PBS_JOB_START]]')) {
        throw new Error('Add at least one job opening with company name, position, experience and location.');
      }
      await send('/admin/mail/campaigns', { title: String(form.get('title')), templateId: draft.id, subject: draft.subject, body: draft.body, message: effectiveMessage, recipientMode: mode, studentIds: selected, leadIds, externalRecipients: String(form.get('external') || ''), consentConfirmed: form.has('consent') });
      await onSaved();
    } catch (e) { setError(messageFrom(e)); } finally { setBusy(false); }
  }}><FormError error={error} /><Input label="Campaign name (admin only)" name="title" maxLength={120} required placeholder={isJob ? 'e.g. Dec Week 1 — Revit MEP & BIM Jobs' : undefined} /><div className="pbs-form-grid"><Field label="Start with a template"><select value={draft.id} onChange={e => {const next=templates.find(t => t.id === e.target.value)!;setDraft(next);setSubjectTouched(false);if(!next.marketing&&['external','leads'].includes(mode))setMode('students');}}>{templates.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field><Field label="Audience"><select value={mode} onChange={e => setMode(e.target.value)}><option value="students">All active enrolled students ({eligible.length})</option><option value="selected">Selected enrolled students</option><option value="alumni">Verified past / offline students</option>{!coordinatorMode && <option value="leads" disabled={!draft.marketing}>Opted-in brochure leads</option>}<option value="external" disabled={!draft.marketing}>External opted-in contacts</option></select></Field></div>
    {mode === 'selected' && <div className="pbs-mail-recipient-picker"><Input label="Find students" value={filter} onChange={e => setFilter(e.target.value)} /><p className="pbs-muted pbs-small">{selected.length} selected · Maximum 500 per campaign</p><div>{eligible.filter(s => `${s.name} ${s.email}`.toLowerCase().includes(filter.toLowerCase())).map(s => <label className="pbs-check" key={s.id}><input type="checkbox" checked={selected.includes(s.id)} onChange={e => setSelected(current => e.target.checked ? [...current, s.id] : current.filter(id => id !== s.id))} />{s.name} <small>{s.email}</small></label>)}</div></div>}
    {!coordinatorMode && mode==='leads' && <LeadRecipientPicker leadIds={leadIds} onChange={setLeadIds} />}
    {mode === 'external' && <Field label="Email recipients" note="One email per line, optionally followed by a comma and name. Maximum 500. Only add people who agreed to receive these messages."><textarea name="external" rows={5} maxLength={15000} required placeholder="learner@example.com, Learner name" /></Field>}
    <Input label="Email subject" value={draft.subject} required maxLength={160} onChange={e => { setSubjectTouched(true); setDraft(current => ({ ...current, subject: e.target.value })); }} />
    {isJob ? (
      <JobMailBuilder jobs={jobs} introNote={jobIntro} onIntroChange={setJobIntro} onChange={handleJobsChange} />
    ) : (
      <Field label="Offer or update details" note="Replaces {{message}} in your template."><textarea rows={4} maxLength={12000} value={message} onChange={e => setMessage(e.target.value)} required={draft.body.includes('{{message}}')} /></Field>
    )}
    <details open={!isJob}>
      <summary className="pbs-muted pbs-small" style={{ cursor: 'pointer', marginBottom: 8 }}>{isJob ? 'Customize greeting & email footer text (optional)' : 'Message body'}</summary>
      <Field label="Message body" note={`Personalization: ${placeholders}`}><textarea value={draft.body} rows={isJob ? 6 : 9} maxLength={16000} required onChange={e => setDraft(current => ({ ...current, body: e.target.value }))} /></Field>
    </details>
    {(draft.marketing || mode === 'external') && <label className="pbs-check"><input type="checkbox" name="consent" required />These recipients agreed to receive academy offers and updates. Existing opt-outs will be respected.</label>}<p className="pbs-muted pbs-small">Saving creates a draft with a recipient snapshot. No email is sent until you select Review & send.</p><div className="pbs-dialog-actions"><Button quiet disabled={busy} onClick={onClose}>Cancel</Button><Button quiet onClick={() => void onPreview({ ...draft, message: effectiveMessage })}><Eye size={16} />Preview</Button><button className="pbs-button pbs-button-primary" disabled={busy}><Save size={16} />{busy ? 'Saving…' : 'Save campaign draft'}</button></div></form></PortalDialog>;
}
