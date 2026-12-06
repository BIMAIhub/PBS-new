import { useEffect,useRef,useState } from 'react';
import { Award,Download,Mail,Plus,UserPlus } from 'lucide-react';
import type { Course } from './types';
import type { CourseLead,HistoricalTraining,PastStudentContact } from './education-types';
import type { AccessPackage } from './admissions-types';
import { send } from './api';
import { PastStudentCsvImport } from './PastStudentCsvImport';
import { StudentAccessDialog,ShareAccessButton } from './AccessSharing';
import { LearningFileUpload } from './LearningResources';
import { Button,dateLabel,DialogForm,Empty,Field,FormError,Input,Panel,Status,useApiResource,value } from './ui';

export function LeadsAdmin({onCampaign,onEnroll}:{onCampaign:()=>void;onEnroll:(lead:CourseLead)=>void}) {
  const resource=useApiResource<{leads:CourseLead[]}>('/admin/leads'),[filter,setFilter]=useState(''),[stage,setStage]=useState(''),[editing,setEditing]=useState<CourseLead>();
  const leads=resource.data?.leads||[],rows=leads.filter(l=>(!stage||(stage==='enrolled'?l.enrolled:l.status===stage&&!l.enrolled))&&`${l.name} ${l.email} ${l.phone} ${l.courseTitle}`.toLowerCase().includes(filter.toLowerCase()));
  return <div className="pbs-live-stack"><Panel title="Course brochure leads" action={<div className="pbs-actions"><a className="pbs-button pbs-button-outline" href="/api/admin/leads/export"><Download size={16}/>Export CSV</a><Button onClick={onCampaign}><Mail size={16}/>Create lead campaign</Button></div>}>
    <p className="pbs-muted">Each course brochure request records the learner’s course interest. Approved enrollments determine conversion; email campaigns use only opted-in leads.</p>
    <div className="pbs-education-stats"><div><strong>{leads.length}</strong><span>Course interests</span></div><div><strong>{new Set(leads.map(l=>l.email)).size}</strong><span>People</span></div><div><strong>{leads.filter(l=>l.enrolled).length}</strong><span>Approved enrollments</span></div><div><strong>{leads.filter(l=>l.consent&&!l.optedOut).length}</strong><span>Campaign eligible</span></div></div>
    <div className="pbs-form-grid"><Input label="Search leads" value={filter} onChange={e=>setFilter(e.target.value)}/><Field label="Follow-up stage"><select value={stage} onChange={e=>setStage(e.target.value)}><option value="">All leads</option><option value="new">New</option><option value="contacted">Contacted</option><option value="interested">Interested</option><option value="lost">Closed</option><option value="enrolled">Enrolled</option></select></Field></div>
    <FormError error={resource.error}/>{!rows.length&&<Empty title="No matching leads">Learners create leads when requesting a course brochure from Explore courses.</Empty>}
    {rows.map(l=><article className="pbs-record-row" key={l.id}><div><h3>{l.name}</h3><p>{l.courseTitle}</p><p className="pbs-muted">{l.email} · {l.phone} · {l.qualification}</p><small>{dateLabel(l.createdAt)} · {l.requests} brochure request{l.requests===1?'':'s'} · {l.optedOut?'Email opted out':l.consent?'Email offers allowed':'No marketing consent'}</small>{l.note&&<p className="pbs-pre-wrap">{l.note}</p>}</div><Status value={l.enrolled?'Enrolled':l.status}/><div className="pbs-actions"><Button quiet onClick={()=>setEditing(l)}>Follow up</Button>{!l.enrolled&&<Button onClick={()=>onEnroll(l)}><UserPlus size={16}/>Enroll</Button>}</div></article>)}
  </Panel>{editing&&<DialogForm title={`Follow up: ${editing.name}`} submit="Save follow-up" onClose={()=>setEditing(undefined)} onSubmit={async form=>{await send(`/admin/leads/${editing.id}`,{revision:editing.revision,status:value(form,'status'),note:value(form,'note')},'PATCH');await resource.refresh();setEditing(undefined);}}><Field label="Stage"><select name="status" defaultValue={editing.status}><option value="new">New</option><option value="contacted">Contacted</option><option value="interested">Interested</option><option value="lost">Closed / not proceeding</option></select></Field><Field label="Follow-up notes"><textarea name="note" defaultValue={editing.note} rows={6} maxLength={4000}/></Field></DialogForm>}</div>;
}

interface PastStudentOption {
  accountId: string;
  name: string;
  email: string;
  phone: string;
  qualification: string;
  courseIds: string[];
  courseTitles: string[];
}

interface PastStudentPrefill {
  accountId?: string;
  name: string;
  email: string;
  phone: string;
  qualification?: string;
  existing?: boolean;
}

export function PastStudentsAdmin({courses,onChanged}:{courses:Course[];onChanged:()=>Promise<unknown>}) {
  const resource=useApiResource<{records:HistoricalTraining[];contacts:PastStudentContact[]}>('/admin/past-students'),[adding,setAdding]=useState<true|PastStudentPrefill>(),[importing,setImporting]=useState(false),[access,setAccess]=useState<AccessPackage>(),[filter,setFilter]=useState('');
  const matches=(value:string)=>value.toLowerCase().includes(filter.toLowerCase()),contacts=resource.data?.contacts||[],records=resource.data?.records||[];
  const byAccount=new Map<string,PastStudentOption>();
  for(const r of records) {
    const entry=byAccount.get(r.accountId)||{accountId:r.accountId,name:r.name,email:r.email,phone:r.phone,qualification:r.qualification||'',courseIds:[],courseTitles:[]};
    if(!entry.qualification&&r.qualification)entry.qualification=r.qualification;
    if(!entry.phone&&r.phone)entry.phone=r.phone;
    if(!entry.courseIds.includes(r.courseId))entry.courseIds.push(r.courseId);
    if(!entry.courseTitles.includes(r.courseTitle))entry.courseTitles.push(r.courseTitle);
    byAccount.set(r.accountId,entry);
  }
  for(const c of contacts) {
    if(!byAccount.has(c.accountId))byAccount.set(c.accountId,{accountId:c.accountId,name:c.name,email:c.email,phone:c.phone,qualification:'',courseIds:[],courseTitles:[]});
  }
  const existingStudents=[...byAccount.values()].sort((a,b)=>a.name.localeCompare(b.name));
  return <div className="pbs-live-stack"><Panel title="Past & offline students" action={<div className="pbs-actions"><Button quiet onClick={()=>setImporting(true)}>Import contacts CSV</Button><Button disabled={!courses.length} onClick={()=>setAdding(true)}><Plus size={17}/>Add verified training</Button></div>}>
    <p className="pbs-muted">Import past-student contacts to create logins now, then add verified training and certificates later. New accounts set their own password at first sign-in. Existing students keep their password, profile and access settings. You can also assign additional course certificates (such as Navisworks or another course) to an existing past student. Imports send no emails.</p>
    <Input label="Find past students" value={filter} onChange={e=>setFilter(e.target.value)}/><FormError error={resource.error}/>{!records.length&&!contacts.length&&<Empty title="Bring your alumni into PBS">Import a contact CSV, or add a verified historical course and certificate.</Empty>}
    {contacts.filter(r=>matches(`${r.name} ${r.email} ${r.phone}`)).map(r=><article className="pbs-record-row" key={r.accountId}><div><h3>{r.name}</h3><p className="pbs-muted">{r.email} · {r.phone}</p><small>Account created · Training and certificate details pending</small></div><div className="pbs-actions"><Status value="Details pending"/><ShareAccessButton studentId={r.accountId}/><Button quiet disabled={!courses.length} onClick={()=>setAdding({accountId:r.accountId,name:r.name,email:r.email,phone:r.phone,existing:true})}>Add training details</Button></div></article>)}
    {records.filter(r=>matches(`${r.name} ${r.email} ${r.courseTitle}`)).map(r=>{
      const studentInfo=byAccount.get(r.accountId),hasMoreCourses=courses.some(c=>!studentInfo?.courseIds.includes(c.id));
      return <article className="pbs-record-row" key={r.id}><div><h3>{r.name}</h3><p>{r.courseTitle} · {r.mode}</p><p className="pbs-muted">{r.email} · {r.qualification}</p><small>Completed {dateLabel(r.completedAt+'T12:00:00Z')} · {r.originalNumber||r.certificateId}</small>{r.note&&<p className="pbs-muted pbs-small">{r.note}</p>}</div><div className="pbs-actions"><Button quiet disabled={!hasMoreCourses} onClick={()=>setAdding({accountId:r.accountId,name:r.name,email:r.email,phone:r.phone,qualification:studentInfo?.qualification||r.qualification,existing:true})}><Award size={16}/>{hasMoreCourses?'Add another certificate':'All courses certified'}</Button><ShareAccessButton studentId={r.accountId}/>{r.fileId&&<a className="pbs-button pbs-button-outline" href={`/api/certificates/${r.certificateId}/original`} target="_blank" rel="noopener noreferrer">Original PDF</a>}</div></article>;
    })}
  </Panel>{adding&&<PastStudentForm courses={courses} existingStudents={existingStudents} prefill={adding===true?undefined:adding} onClose={()=>setAdding(undefined)} onSaved={async kit=>{setAdding(undefined);setAccess(kit);await resource.refresh();await onChanged();}}/>}{importing&&<PastStudentCsvImport onClose={()=>setImporting(false)} onSaved={async()=>{await resource.refresh();await onChanged();}}/>}{access&&<StudentAccessDialog access={access} onClose={()=>setAccess(undefined)}/>}</div>;
}
function PastStudentForm({courses,existingStudents,onClose,onSaved,prefill}:{courses:Course[];existingStudents:PastStudentOption[];onClose:()=>void;onSaved:(a:AccessPackage)=>Promise<void>;prefill?:PastStudentPrefill}) {
  const key=useRef(crypto.randomUUID());
  const [selectedAccountId,setSelectedAccountId]=useState(prefill?.accountId||'');
  const [name,setName]=useState(prefill?.name||'');
  const [email,setEmail]=useState(prefill?.email||'');
  const [phone,setPhone]=useState(prefill?.phone||'');
  const [qualification,setQualification]=useState(prefill?.qualification||'');
  const normalizedEmail=email.trim().toLowerCase();
  const matchedStudent=existingStudents.find(s=>(selectedAccountId&&s.accountId===selectedAccountId)||(normalizedEmail&&s.email.toLowerCase()===normalizedEmail));
  const certifiedIds=new Set(matchedStudent?.courseIds||[]);
  const availableCourses=courses.filter(c=>!certifiedIds.has(c.id));
  const firstAvailableCourseId=availableCourses[0]?.id||'';
  const [courseId,setCourseId]=useState(()=>{
    const initialIds=new Set(existingStudents.find(s=>(prefill?.accountId&&s.accountId===prefill.accountId)||(prefill?.email&&s.email.toLowerCase()===prefill.email.toLowerCase()))?.courseIds||[]);
    return courses.find(c=>!initialIds.has(c.id))?.id||courses[0]?.id||'';
  });
  const [fileId,setFileId]=useState(''),[uploading,setUploading]=useState(false),[fileName,setFileName]=useState('');
  useEffect(()=>{
    if(!courseId&&firstAvailableCourseId){setCourseId(firstAvailableCourseId);}
    else if(courseId&&certifiedIds.has(courseId)){setCourseId(firstAvailableCourseId);setFileId('');setFileName('');}
  },[matchedStudent?.accountId,courseId,firstAvailableCourseId]);
  function chooseExisting(accountId:string) {
    setSelectedAccountId(accountId);
    key.current=crypto.randomUUID();
    setFileId('');setFileName('');
    if(!accountId){setName('');setEmail('');setPhone('');setQualification('');setCourseId(courses[0]?.id||'');return;}
    const chosen=existingStudents.find(s=>s.accountId===accountId);if(!chosen)return;
    setName(chosen.name);setEmail(chosen.email);setPhone(chosen.phone);setQualification(chosen.qualification);
    setCourseId(courses.find(c=>!chosen.courseIds.includes(c.id))?.id||'');
  }
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const isExisting=Boolean(prefill?.existing||matchedStudent),hasPreviousCertificates=Boolean(matchedStudent?.courseTitles.length);
  const title=hasPreviousCertificates?'Add another certificate for past student':isExisting?'Add verified training details':'Add verified past student';
  const submit=hasPreviousCertificates?'Add another certificate':isExisting?'Record verified certificate':'Create account & record certificate';
  const lockedEmail=Boolean(prefill?.existing||selectedAccountId);
  return <DialogForm title={title} detail={isExisting&&email?`${name||matchedStudent?.name||''} · ${email}`:undefined} submit={submit} submitDisabled={uploading||!courseId||certifiedIds.has(courseId)} wide onClose={()=>{if(!uploading)onClose();}} onSubmit={async form=>{
    const result=await send<{access:AccessPackage}>('/admin/past-students',{requestKey:key.current,courseId,name:name.trim(),email:email.trim(),phone:phone.trim(),qualification:qualification.trim(),mode:value(form,'mode'),completedAt:value(form,'completed'),issuedAt:value(form,'issued'),originalNumber:value(form,'number'),score:value(form,'score'),note:value(form,'note'),fileId,verified:form.has('verified')});await onSaved(result.access);
  }}>
    {!prefill?.existing&&existingStudents.length>0&&<Field label="Select existing past student (optional)" note="Pick a past student to issue another course certificate under their existing account, or leave blank for a new past student."><select value={selectedAccountId} disabled={uploading} onChange={e=>chooseExisting(e.target.value)}><option value="">New past student (enter details below)</option>{existingStudents.map(s=><option key={s.accountId} value={s.accountId}>{s.name} · {s.email}{s.courseTitles.length?` (${s.courseTitles.length} certificate${s.courseTitles.length===1?'':'s'})`:' (details pending)'}</option>)}</select></Field>}
    {hasPreviousCertificates&&matchedStudent&&<p className="pbs-form-status">Already certified in: {matchedStudent.courseTitles.join(', ')}. Adding another certificate keeps this student’s existing login, password and previous certificates unchanged.</p>}
    <div className="pbs-form-grid"><Input label="Student full name (as on certificate)" name="name" value={name} onChange={e=>setName(e.target.value)} maxLength={120} required/><Input label="Sign-in email" name="email" value={email} onChange={e=>setEmail(e.target.value)} readOnly={lockedEmail} type="email" required/><Input label="WhatsApp number" name="phone" value={phone} onChange={e=>setPhone(e.target.value)} type="tel" maxLength={25}/><Input label="Qualification" name="qualification" value={qualification} onChange={e=>setQualification(e.target.value)} maxLength={200}/></div>
    <Field label="Completed course"><select value={courseId} disabled={uploading||!availableCourses.length} required onChange={e=>{setCourseId(e.target.value);setFileId('');setFileName('');}}>{!availableCourses.length&&<option value="">No remaining courses available</option>}{courses.map(c=>{const done=certifiedIds.has(c.id);return <option key={c.id} value={c.id} disabled={done}>{c.title}{!c.published?' (draft)':''}{done?' — already certified':''}</option>;})}</select></Field>
    {!availableCourses.length&&matchedStudent?<p className="pbs-muted pbs-small">This student already has certificates for every course in your Courses list. Add another course in Courses &amp; videos first to assign a new certification.</p>:<p className="pbs-muted pbs-small">Choose any course from your Courses list (draft courses are also supported). This record does not enroll the student in today’s online lessons or create payment receipts.</p>}
    <div className="pbs-form-grid"><Field label="Training mode"><select name="mode"><option value="offline">Offline</option><option value="online">Online</option><option value="hybrid">Hybrid</option></select></Field><Input label="Completion date" name="completed" type="date" max={today} required/><Input label="Certificate issue date" name="issued" type="date" max={today} defaultValue={today} required/><Input label="Original certificate reference (optional)" name="number" maxLength={100}/><Input label="Recorded score % (optional)" name="score" type="number" min={0} max={100} step={1} note="Leave blank if no score was recorded."/></div>
    <LearningFileUpload key={courseId||'none'} kind="certificate" courseId={courseId} onBusy={setUploading} onReady={f=>{setFileId(f.id);setFileName(f.filename);}}/>{fileName&&<p className="pbs-form-status">Original PDF: {fileName}</p>}
    <Field label="Internal verification notes"><textarea name="note" rows={3} maxLength={3000}/></Field><label className="pbs-check"><input name="verified" type="checkbox" required/>I verified the student, course completion and certificate details.</label>
  </DialogForm>;
}
export function StudentPastTraining({onCertificates,onProfile}:{onCertificates:()=>void;onProfile:()=>void}) {
  const resource=useApiResource<{records:HistoricalTraining[];awaitingDetails:boolean}>('/student/past-training');
  if(resource.data?.awaitingDetails)return <Panel title="Your past-student account"><p className="pbs-muted">Your account is ready. PBS will add verified training and certificate details after reviewing your past course records.</p><div className="pbs-actions"><Button onClick={onProfile}>Complete my profile</Button><a className="pbs-button pbs-button-outline" href="/explore">Explore courses</a></div></Panel>;
  if(!resource.data?.records.length)return resource.error?<FormError error={resource.error}/>:null;
  return <Panel title="Your verified past training">{resource.data.records.map(r=><article className="pbs-record-row" key={r.id}><div><h3>{r.courseTitle}</h3><p>{r.qualification}</p><p className="pbs-muted">{r.mode} · Completed {dateLabel(r.completedAt+'T12:00:00Z')}</p><small>{r.originalNumber||r.certificateId}</small></div><Status value="Verified"/></article>)}<div className="pbs-actions"><Button onClick={onCertificates}>View & share certificates</Button><Button quiet onClick={onProfile}>Complete my profile</Button></div></Panel>;
}
