import { useState } from 'react';
import { Briefcase, Link2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { messageFrom, send } from './api';
import { HIRING_COMPANIES } from './company-logos';
import { Button, Field, FormError, Input } from './ui';
import './job-mail.css';

export interface JobPostingDraft {
  id: string;
  presetId: string;
  company: string;
  position: string;
  experience: string;
  location: string;
  website: string;
  logoUrl: string;
  summary: string;
  linkedinUrl: string;
  linkedinAuthor: string;
  linkedinPost: string;
  linkedinImage: string;
}

export function createEmptyJob(): JobPostingDraft {
  return {
    id: crypto.randomUUID(),
    presetId: 'custom',
    company: '',
    position: '',
    experience: '',
    location: '',
    website: '',
    logoUrl: '',
    summary: '',
    linkedinUrl: '',
    linkedinAuthor: '',
    linkedinPost: '',
    linkedinImage: '',
  };
}

function domainFromWebsite(website: string): string {
  try {
    const url = new URL(website.startsWith('http') ? website : `https://${website}`);
    return url.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

export function resolveJobLogoTemplateUrl(job: JobPostingDraft): string {
  if (job.logoUrl.trim()) return job.logoUrl.trim();
  if (job.presetId && job.presetId !== 'custom') {
    return `{{sign_in_url}}/api/company-logos/${job.presetId}?format=png`;
  }
  const domain = domainFromWebsite(job.website);
  if (domain) {
    return `{{sign_in_url}}/api/company-logos/site?domain=${encodeURIComponent(domain)}&format=png`;
  }
  return '';
}

function previewLogoSrc(job: JobPostingDraft): string {
  if (job.logoUrl.trim()) return job.logoUrl.trim();
  if (job.presetId && job.presetId !== 'custom') {
    return `/api/company-logos/${job.presetId}?format=png`;
  }
  const domain = domainFromWebsite(job.website);
  if (domain) return `/api/company-logos/site?domain=${encodeURIComponent(domain)}&format=png`;
  return '';
}

export function serializeJobUpdateMessage(jobs: JobPostingDraft[], introNote: string): string {
  const blocks = jobs
    .filter((job) => job.company.trim() || job.position.trim() || job.linkedinUrl.trim())
    .map((job) => {
      const lines = ['[[PBS_JOB_START]]'];
      if (job.company.trim()) lines.push(`Company: ${job.company.trim()}`);
      if (job.position.trim()) lines.push(`Position: ${job.position.trim()}`);
      if (job.experience.trim()) lines.push(`Experience: ${job.experience.trim()}`);
      if (job.location.trim()) lines.push(`Location: ${job.location.trim()}`);
      const website = job.website.trim();
      if (website) lines.push(`Website: ${/^https?:\/\//i.test(website) ? website : `https://${website}`}`);
      const logo = resolveJobLogoTemplateUrl(job);
      if (logo) lines.push(`Logo: ${logo}`);
      if (job.summary.trim()) lines.push(`Summary: ${job.summary.trim()}`);
      if (job.linkedinUrl.trim()) lines.push(`LinkedIn: ${job.linkedinUrl.trim()}`);
      if (job.linkedinAuthor.trim()) lines.push(`LinkedInAuthor: ${job.linkedinAuthor.trim()}`);
      if (job.linkedinPost.trim()) lines.push(`LinkedInPost: ${job.linkedinPost.trim()}`);
      if (job.linkedinImage.trim()) lines.push(`LinkedInImage: ${job.linkedinImage.trim()}`);
      lines.push('[[PBS_JOB_END]]');
      return lines.join('\n');
    });
  return [introNote.trim(), ...blocks].filter(Boolean).join('\n\n');
}

export function suggestJobSubject(jobs: JobPostingDraft[]): string {
  const filled = jobs.filter((job) => job.position.trim() || job.company.trim());
  if (!filled.length) return 'BIM Job Update from {{academy}}';
  const first = filled[0];
  if (filled.length === 1) {
    const parts = [first.position.trim(), first.company.trim() ? `at ${first.company.trim()}` : ''].filter(Boolean).join(' ');
    const loc = first.location.trim() ? ` (${first.location.trim()})` : '';
    return `Job Alert: ${parts}${loc}`.slice(0, 155);
  }
  const companies = [...new Set(filled.map((j) => j.company.trim()).filter(Boolean))].slice(0, 3).join(', ');
  return `${filled.length} New BIM Job Updates${companies ? `: ${companies}` : ''}`.slice(0, 155);
}

export function JobMailBuilder({
  jobs,
  introNote,
  onIntroChange,
  onChange,
}: {
  jobs: JobPostingDraft[];
  introNote: string;
  onIntroChange: (note: string) => void;
  onChange: (next: JobPostingDraft[]) => void;
}) {
  const [fetchingId, setFetchingId] = useState('');
  const [fetchNotes, setFetchNotes] = useState<Record<string, string>>({});
  const [fetchError, setFetchError] = useState('');

  function updateJob(id: string, patch: Partial<JobPostingDraft>) {
    onChange(jobs.map((job) => (job.id === id ? { ...job, ...patch } : job)));
  }

  function applyCompanyPreset(id: string, presetId: string) {
    if (presetId === 'custom') {
      updateJob(id, { presetId: 'custom' });
      return;
    }
    const found = HIRING_COMPANIES.find((c) => c.id === presetId);
    if (!found) return;
    updateJob(id, {
      presetId: found.id,
      company: found.name,
      website: found.website,
      logoUrl: '',
    });
  }

  async function fetchLinkedIn(job: JobPostingDraft) {
    if (!job.linkedinUrl.trim()) {
      setFetchError('Paste a LinkedIn post link first.');
      return;
    }
    setFetchingId(job.id);
    setFetchError('');
    try {
      const result = await send<{ url: string; author: string; headline: string; text: string; imageUrl: string; note: string }>(
        '/admin/mail/fetch-linkedin',
        { url: job.linkedinUrl.trim() }
      );
      updateJob(job.id, {
        linkedinUrl: result.url || job.linkedinUrl,
        linkedinAuthor: result.author || job.linkedinAuthor || job.company,
        linkedinPost: result.text || job.linkedinPost,
        linkedinImage: result.imageUrl || job.linkedinImage,
      });
      setFetchNotes((prev) => ({ ...prev, [job.id]: result.note }));
    } catch (problem) {
      setFetchError(messageFrom(problem));
    } finally {
      setFetchingId('');
    }
  }

  return (
    <div className="pbs-job-builder">
      <Field
        label="Opening career note (optional)"
        note="Short encouragement or application tip shown above the job card(s)."
      >
        <textarea
          rows={2}
          maxLength={600}
          placeholder="e.g. Apply early and attach your updated Revit/BIM portfolio. Message PBS mentors if you need interview prep."
          value={introNote}
          onChange={(e) => onIntroChange(e.target.value)}
        />
      </Field>

      <FormError error={fetchError} />

      {jobs.map((job, index) => {
        const logoSrc = previewLogoSrc(job);
        return (
          <section className="pbs-job-card-editor" key={job.id}>
            <div className="pbs-job-card-head">
              <div className="pbs-job-card-head-left">
                <div className="pbs-job-logo-preview">
                  {logoSrc ? (
                    <img src={logoSrc} alt={job.company || 'Company logo'} />
                  ) : (
                    <Briefcase size={18} color="#176BB7" />
                  )}
                </div>
                <div>
                  <strong>Job Opening #{index + 1}</strong>
                  <p className="pbs-muted pbs-small">
                    Company logo, role details &amp; LinkedIn post card render directly inside the email.
                  </p>
                </div>
              </div>
              {jobs.length > 1 && (
                <Button quiet onClick={() => onChange(jobs.filter((item) => item.id !== job.id))}>
                  <Trash2 size={14} /> Remove
                </Button>
              )}
            </div>

            <div className="pbs-form-grid">
              <Field label="Hiring company preset (auto logo + website)">
                <select
                  value={job.presetId}
                  onChange={(e) => applyCompanyPreset(job.id, e.target.value)}
                >
                  <option value="custom">Other company (auto-fetch logo from website)</option>
                  {HIRING_COMPANIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Input
                label="Company name"
                value={job.company}
                maxLength={120}
                required
                placeholder="e.g. Dar Al-Handasah, WSP, Stantec, Neilsoft"
                onChange={(e) => updateJob(job.id, { company: e.target.value })}
              />
              <Input
                label="Job position / role"
                value={job.position}
                maxLength={140}
                required
                placeholder="e.g. BIM Engineer — Revit MEP"
                onChange={(e) => updateJob(job.id, { position: e.target.value })}
              />
              <Input
                label="Experience required"
                value={job.experience}
                maxLength={80}
                required
                placeholder="e.g. 0–2 Years / Fresher, or 2–5 Years"
                onChange={(e) => updateJob(job.id, { experience: e.target.value })}
              />
              <Input
                label="Job location"
                value={job.location}
                maxLength={120}
                required
                placeholder="e.g. Pune, India (Hybrid) / Bengaluru / Dubai"
                onChange={(e) => updateJob(job.id, { location: e.target.value })}
              />
              <Input
                label="Company website"
                type="url"
                value={job.website}
                maxLength={300}
                placeholder="https://www.company.com"
                note="Adds a clickable company website button and auto-fetches the company logo."
                onChange={(e) => updateJob(job.id, { website: e.target.value })}
              />
            </div>

            <Field
              label="Job highlights / key skills (optional)"
              note="Shown as a highlighted job advertisement strip inside the email card."
            >
              <textarea
                rows={2}
                maxLength={1000}
                placeholder="e.g. Skills: Revit MEP, Navisworks clash detection, LOD 350–400 modeling, ISO 19650 workflows."
                value={job.summary}
                onChange={(e) => updateJob(job.id, { summary: e.target.value })}
              />
            </Field>

            <div className="pbs-job-linkedin-box">
              <div className="pbs-job-linkedin-badge">
                <span>in</span> LinkedIn Job Post Preview (shown directly inside the email)
              </div>
              <div className="pbs-job-linkedin-row">
                <Input
                  label="LinkedIn post or job link"
                  type="url"
                  value={job.linkedinUrl}
                  maxLength={500}
                  placeholder="https://www.linkedin.com/posts/..."
                  onChange={(e) => updateJob(job.id, { linkedinUrl: e.target.value })}
                />
                <Button
                  quiet
                  disabled={fetchingId === job.id || !job.linkedinUrl.trim()}
                  onClick={() => void fetchLinkedIn(job)}
                >
                  {fetchingId === job.id ? <RefreshCw size={15} /> : <Link2 size={15} />}
                  {fetchingId === job.id ? 'Fetching…' : 'Fetch LinkedIn post'}
                </Button>
              </div>
              {fetchNotes[job.id] && <p className="pbs-muted pbs-small">{fetchNotes[job.id]}</p>}
              <div className="pbs-form-grid">
                <Input
                  label="Post author / HR name (optional)"
                  value={job.linkedinAuthor}
                  maxLength={120}
                  placeholder="e.g. Talent Acquisition · WSP India"
                  onChange={(e) => updateJob(job.id, { linkedinAuthor: e.target.value })}
                />
                <Input
                  label="Custom company logo URL (optional override)"
                  type="url"
                  value={job.logoUrl}
                  maxLength={400}
                  placeholder="Leave blank to use automatic official logo"
                  onChange={(e) => updateJob(job.id, { logoUrl: e.target.value })}
                />
              </div>
              <Field
                label="LinkedIn post text (displayed directly in the email)"
                note="Auto-filled when you click Fetch LinkedIn post, or paste the exact post text from LinkedIn here."
              >
                <textarea
                  rows={4}
                  maxLength={1500}
                  placeholder="Paste or review the LinkedIn post announcement so students can read the full job update right inside their email."
                  value={job.linkedinPost}
                  onChange={(e) => updateJob(job.id, { linkedinPost: e.target.value })}
                />
              </Field>
              {job.linkedinImage && (
                <div>
                  <p className="pbs-muted pbs-small">Fetched LinkedIn post image:</p>
                  <img className="pbs-job-img-thumb" src={job.linkedinImage} alt="LinkedIn post preview" />
                </div>
              )}
            </div>
          </section>
        );
      })}

      <div>
        <Button
          quiet
          disabled={jobs.length >= 6}
          onClick={() => onChange([...jobs, createEmptyJob()])}
        >
          <Plus size={16} /> Add another job opening to this email
        </Button>
      </div>
    </div>
  );
}
