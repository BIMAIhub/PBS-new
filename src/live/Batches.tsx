import { useEffect,useRef,useState } from 'react';
import { BookOpen,CalendarDays,Check,LockKeyhole,Plus,Search,Users,Video } from 'lucide-react';
import type { Course,Enrollment } from './types';
import type { CourseBatch,LessonRelease,ModuleRelease } from './learning-types';
import { messageFrom,send } from './api';
import { Button,dateTimeLabel,DialogForm,Empty,Field,FormError,Input,money,Panel,Status,useApiResource,value } from './ui';

export function BatchEnrollmentSelect({courseId,admin=false}:{courseId:string;admin?:boolean}){
  const resource=useApiResource<{batches:CourseBatch[];hasBatches?:boolean}>(admin?'/admin/batches':`/catalog/${courseId}/batches`);
  const batches=resource.data?.batches.filter(b=>b.courseId===courseId)||[];
  if(resource.data&&!batches.length&&!resource.data.hasBatches)return null;
  return <Field label="Course batch" note={admin?'An individual enrollment is available for admin assignment.':'Places are reserved when your application is submitted and confirmed after admin approval.'}><select key={courseId} name="batchId" required={!admin} defaultValue=""><option value="">{resource.data?(admin?'Individual enrollment / no batch':'Choose an open batch'):'Loading batches…'}</option>{batches.map(b=><option value={b.id} key={b.id} disabled={admin?b.remaining<=0:!b.accepting}>{b.name} · {dateTimeLabel(b.startsAt)} · {b.remaining} places{b.accepting?'':` · ${b.status==='draft'?'Draft':'Closed / full'}`}</option>)}</select>{resource.error&&<span className="pbs-form-error">{resource.error}</span>}</Field>;
}
export function CourseBatchesInfo({courseId}:{courseId:string}){
  const {data}=useApiResource<{batches:CourseBatch[];hasBatches:boolean}>(`/catalog/${courseId}/batches`),[clock,setClock]=useState(Date.now());
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),60000);return()=>clearInterval(timer);},[]);
  if(!data?.hasBatches)return null;
  return <section className="pbs-public-batches"><h2>Upcoming course batches</h2>{!data.batches.length&&<p className="pbs-muted">The next batch is being scheduled. Enrollment opens when PBS publishes its dates.</p>}{data.batches.map(b=>{const hours=Math.max(0,Math.ceil((Date.parse(b.deadline)-clock)/3600000));return <article className="pbs-batch-card" key={b.id}><div className="pbs-section-top"><h3>{b.name}</h3><Status value={b.accepting?'Enrollment open':'Enrollment closed'}/></div><p>{b.description}</p><dl><div><dt><CalendarDays size={16}/>Starts</dt><dd>{dateTimeLabel(b.startsAt)}</dd></div><div><dt><Users size={16}/>Places available</dt><dd>{b.remaining} of {b.capacity}</dd></div></dl><p className="pbs-batch-deadline">{b.accepting?`Enrollment closes in ${hours>=24?`${Math.ceil(hours/24)} days`:`${hours} hours`}`:'Enrollment deadline passed or places filled'} · {dateTimeLabel(b.deadline)}</p><small>{b.enrolled} approved students · Pending applications also reserve a place</small></article>;})}</section>;
}
interface BatchData {batches:CourseBatch[];students:{batchId:string;enrollmentId:string;id:string;name:string;email:string;courseId:string;status:string;total:number;paid:number}[]}
interface Releases {rules:ModuleRelease[];lessonRules?:LessonRelease[];sessions:{id:string;title:string;startsAt:string;endsAt:string;batchId:string;completedAt:string;status:string}[]}
const local=(date:string)=>date?new Date(Date.parse(date)-new Date(date).getTimezoneOffset()*60000).toISOString().slice(0,16):'';
export function BatchStudio({courses,enrollments,onChanged}:{courses:Course[];enrollments:Enrollment[];onChanged:()=>Promise<unknown>}){
  const [courseId,setCourse]=useState(courses[0]?.id||''),[batchId,setBatch]=useState(''),[ruleScope,setRuleScope]=useState<'both'|'module'|'video'>('both'),[editing,setEditing]=useState<CourseBatch|'new'>(),[problem,setProblem]=useState(''),[notice,setNotice]=useState('');
  const [dashCourseId,setDashCourse]=useState(''),[dashStatus,setDashStatus]=useState<'all'|'open'|'draft'|'closed'>('all');
  const [rosterCourseId,setRosterCourse]=useState(''),[rosterBatchId,setRosterBatch]=useState('all'),[rosterStatus,setRosterStatus]=useState<'all'|'approved'|'pending'|'rejected'>('all'),[rosterFee,setRosterFee]=useState<'all'|'due'|'paid'>('all'),[filter,setFilter]=useState('');
  const rosterRef=useRef<HTMLDivElement>(null);
  const resource=useApiResource<BatchData>('/admin/batches'),releases=useApiResource<Releases>(`/admin/courses/${courseId||'none'}/releases`);
  const allBatches=resource.data?.batches||[],batchStudents=resource.data?.students||[];
  const course=courses.find(c=>c.id===courseId),batches=allBatches.filter(b=>b.courseId===courseId);
  const batchById=new Map(allBatches.map(b=>[b.id,b]));
  const courseTitle=(id:string)=>courses.find(c=>c.id===id)?.title||'Course';
  const assignedBatchId=(e:Enrollment)=>batchStudents.find(s=>s.enrollmentId===e.id)?.batchId||e.batchId||'';
  const assignedBatchName=(e:Enrollment)=>{const id=assignedBatchId(e);return id?(batchById.get(id)?.name||e.batchName||'Assigned batch'):'Unassigned';};

  // Dashboard metrics scoped by dashCourseId & dashStatus
  const dashboardBatches=allBatches.filter(b=>(!dashCourseId||b.courseId===dashCourseId)&&(dashStatus==='all'||b.status===dashStatus));
  const activeDashboardEnrollments=enrollments.filter(e=>e.status!=='rejected'&&(!dashCourseId||e.courseId===dashCourseId));
  const inBatchCount=dashboardBatches.reduce((sum,b)=>sum+b.reserved,0);
  const inBatchApproved=dashboardBatches.reduce((sum,b)=>sum+b.enrolled,0);
  const inBatchPending=Math.max(0,inBatchCount-inBatchApproved);
  const unassignedCount=activeDashboardEnrollments.filter(e=>!assignedBatchId(e)).length;
  const totalCapacity=dashboardBatches.reduce((sum,b)=>sum+b.capacity,0);
  const totalRemaining=dashboardBatches.reduce((sum,b)=>sum+b.remaining,0);

  // Roster filters
  const rosterBatches=allBatches.filter(b=>!rosterCourseId||b.courseId===rosterCourseId);
  const term=filter.trim().toLowerCase();
  const rosterEnrollments=enrollments.filter(e=>{
    const bId=assignedBatchId(e),bName=assignedBatchName(e),due=Math.max(0,e.total-e.paid);
    if(rosterCourseId&&e.courseId!==rosterCourseId)return false;
    if(rosterBatchId==='assigned'&&!bId)return false;
    if(rosterBatchId==='unassigned'&&bId)return false;
    if(!['all','assigned','unassigned'].includes(rosterBatchId)&&bId!==rosterBatchId)return false;
    if(rosterStatus!=='all'&&e.status!==rosterStatus)return false;
    if(rosterFee==='due'&&due<=0)return false;
    if(rosterFee==='paid'&&due>0)return false;
    if(term&&!`${e.studentName} ${e.email} ${e.courseTitle} ${bName}`.toLowerCase().includes(term))return false;
    return true;
  });
  const hasRosterFilters=Boolean(rosterCourseId||rosterBatchId!=='all'||rosterStatus!=='all'||rosterFee!=='all'||filter.trim());

  function jumpToBatchRoster(targetCourseId:string,targetBatchId:string){
    setRosterCourse(targetCourseId);setRosterBatch(targetBatchId);setRosterStatus('all');setRosterFee('all');setFilter('');
    rosterRef.current?.scrollIntoView({behavior:'smooth',block:'start'});
  }
  async function changed(){await Promise.all([resource.refresh(),releases.refresh(),onChanged()]);}

  return <div className="pbs-live-stack"><FormError error={problem||resource.error||releases.error}/>{notice&&<p className="pbs-form-status" role="status">{notice}</p>}
    <dl className="pbs-learning-stats pbs-academy-stats">
      <div><dt><CalendarDays size={16}/> Total batches</dt><dd>{dashboardBatches.length}</dd><small>{dashboardBatches.filter(b=>b.status==='open').length} open · {dashboardBatches.filter(b=>b.status==='draft').length} draft · {dashboardBatches.filter(b=>b.status==='closed').length} closed</small></div>
      <div><dt><Users size={16}/> Students in batches</dt><dd>{inBatchCount}</dd><small>{inBatchApproved} approved · {inBatchPending} pending</small></div>
      <div><dt><BookOpen size={16}/> Unassigned students</dt><dd>{unassignedCount}</dd><small>Enrolled without a batch</small></div>
      <div><dt><Check size={16}/> Available places</dt><dd>{totalRemaining}</dd><small>of {totalCapacity} total seats</small></div>
    </dl>

    <Panel title="Batches dashboard" action={<Button disabled={!courses.length} onClick={()=>setEditing('new')}><Plus size={16}/>Create batch</Button>}>
      <div className="pbs-live-stack">
        <div className="pbs-form-grid">
          <Field label="Filter by course"><select value={dashCourseId} onChange={e=>{const next=e.target.value;setDashCourse(next);if(next){setCourse(next);setBatch('');}}}><option value="">All courses ({courses.length})</option>{courses.map(c=>{const count=allBatches.filter(b=>b.courseId===c.id).length;return <option value={c.id} key={c.id}>{c.title} ({count} {count===1?'batch':'batches'})</option>;})}</select></Field>
          <Field label="Batch status"><select value={dashStatus} onChange={e=>setDashStatus(e.target.value as typeof dashStatus)}><option value="all">All statuses</option><option value="open">Open</option><option value="draft">Draft</option><option value="closed">Closed</option></select></Field>
        </div>
        {dashboardBatches.length?<div className="pbs-table-scroll"><table className="pbs-table">
          <thead><tr><th>Batch</th><th>Course</th><th>Status</th><th>Students in batch</th><th>Seats left</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{dashboardBatches.map(b=>{
            const pending=Math.max(0,b.reserved-b.enrolled);
            return <tr key={b.id}>
              <td><strong>{b.name}</strong><small>Starts {dateTimeLabel(b.startsAt)}</small></td>
              <td>{courseTitle(b.courseId)}</td>
              <td><Status value={b.status}/></td>
              <td><strong>{b.reserved} {b.reserved===1?'student':'students'}</strong><small>{b.enrolled} approved{pending?` · ${pending} pending`:''}</small></td>
              <td><strong>{b.remaining} / {b.capacity}</strong><small>Closes {dateTimeLabel(b.deadline)}</small></td>
              <td><div className="pbs-actions"><Button quiet onClick={()=>jumpToBatchRoster(b.courseId,b.id)}>View students</Button><Button quiet onClick={()=>{setCourse(b.courseId);setEditing(b);}}>Edit</Button></div></td>
            </tr>;
          })}</tbody>
        </table></div>:<Empty title="No matching batches">{allBatches.length?'Try switching the course or status filter above.':'Create your first batch to group students, map live classes and schedule releases.'}</Empty>}
      </div>
    </Panel>

    <div ref={rosterRef}><Panel title="Student roster by course & batch" action={hasRosterFilters?<Button quiet onClick={()=>{setRosterCourse('');setRosterBatch('all');setRosterStatus('all');setRosterFee('all');setFilter('');}}>Clear filters</Button>:undefined}>
      <div className="pbs-live-stack">
        <label className="pbs-live-search"><Search size={17}/><input type="search" aria-label="Search students in roster" placeholder="Find by student name, email, course or batch" value={filter} onChange={e=>setFilter(e.target.value)}/></label>
        <div className="pbs-form-grid">
          <Field label="Filter by course"><select value={rosterCourseId} onChange={e=>{
            const next=e.target.value;setRosterCourse(next);
            if(next&&!['all','assigned','unassigned'].includes(rosterBatchId)&&batchById.get(rosterBatchId)?.courseId!==next)setRosterBatch('all');
          }}><option value="">All courses ({enrollments.length} enrollments)</option>{courses.map(c=>{
            const count=enrollments.filter(e=>e.courseId===c.id).length;
            return <option value={c.id} key={c.id}>{c.title} ({count})</option>;
          })}</select></Field>
          <Field label="Filter by batch"><select value={rosterBatchId} onChange={e=>setRosterBatch(e.target.value)}>
            <option value="all">All students (in batch &amp; unassigned)</option>
            <option value="assigned">Assigned to any batch</option>
            <option value="unassigned">Unassigned / no batch</option>
            {rosterBatches.map(b=><option value={b.id} key={b.id}>{rosterCourseId?b.name:`${b.name} · ${courseTitle(b.courseId)}`} ({b.reserved} {b.reserved===1?'student':'students'})</option>)}
          </select></Field>
          <Field label="Enrollment status"><select value={rosterStatus} onChange={e=>setRosterStatus(e.target.value as typeof rosterStatus)}><option value="all">All statuses</option><option value="approved">Approved</option><option value="pending">Pending</option><option value="rejected">Rejected</option></select></Field>
          <Field label="Fee status"><select value={rosterFee} onChange={e=>setRosterFee(e.target.value as typeof rosterFee)}><option value="all">All fee statuses</option><option value="due">Balance due</option><option value="paid">Fully paid</option></select></Field>
        </div>
        <p className="pbs-muted">Showing <strong>{rosterEnrollments.length}</strong> of {enrollments.length} enrollments · {rosterEnrollments.filter(e=>Boolean(assignedBatchId(e))).length} in a batch · {rosterEnrollments.filter(e=>!assignedBatchId(e)).length} unassigned</p>
        {rosterEnrollments.length?rosterEnrollments.map(e=>{
          const currentBatch=assignedBatchId(e),courseBatchesList=allBatches.filter(b=>b.courseId===e.courseId),due=Math.max(0,e.total-e.paid);
          return <article className="pbs-record-row" key={e.id}>
            <div><h3>{e.studentName}</h3><p className="pbs-muted">{e.email}</p><p>{e.courseTitle} · <strong>{assignedBatchName(e)}</strong></p><p className="pbs-muted pbs-small">Agreed {money(e.total)} · Paid {money(e.paid)}{due>0?` · Due ${money(due)}`:' · Fully paid'}</p></div>
            <div className="pbs-actions">
              <Status value={e.status}/>
              <Field label="Assigned batch"><select value={currentBatch} disabled={!courseBatchesList.length} onChange={async event=>{try{await send(`/admin/enrollments/${e.id}/batch`,{batchId:event.target.value},'PUT');await changed();setNotice(`Updated batch for ${e.studentName}.`);}catch(p){setProblem(messageFrom(p));}}}><option value="" disabled>{courseBatchesList.length?'Unassigned / choose batch':'No batches in this course'}</option>{courseBatchesList.map(b=><option value={b.id} key={b.id}>{b.name} ({b.reserved}/{b.capacity})</option>)}</select></Field>
            </div>
          </article>;
        }):<Empty title="No matching students">{enrollments.length?'Adjust the course, batch, status or search filters above.':'Enrolled students will appear here.'}</Empty>}
      </div>
    </Panel></div>

    <Panel title="Live sessions by batch">
      <div className="pbs-live-stack">
        <div className="pbs-form-grid">
          <Field label="Course"><select value={courseId} onChange={e=>{setCourse(e.target.value);setBatch('');}}>{courses.map(c=><option value={c.id} key={c.id}>{c.title}</option>)}</select></Field>
          <Field label="Release view batch"><select value={batchId} onChange={e=>setBatch(e.target.value)}><option value="">All batches / course defaults</option>{batches.map(b=><option value={b.id} key={b.id}>{b.name} ({b.reserved} {b.reserved===1?'student':'students'})</option>)}</select></Field>
        </div>
        {releases.data?.sessions.map(s=><article className="pbs-record-row" key={s.id}><div><h3>{s.title}</h3><p className="pbs-muted">{dateTimeLabel(s.startsAt)}</p></div><Field label="Session batch"><select value={s.batchId} onChange={async e=>{try{await send(`/admin/live-classes/${s.id}/batch`,{batchId:e.target.value},'PUT');await changed();}catch(p){setProblem(messageFrom(p));}}}><option value="">All course students</option>{batches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>{s.completedAt?<Status value="Completed"/>:<Button quiet disabled={Date.parse(s.endsAt)>Date.now()||s.status==='cancelled'} onClick={async()=>{try{await send(`/admin/live-classes/${s.id}/complete`,{});await changed();setNotice('Live session confirmed complete. Mapped modules can now open.');}catch(p){setProblem(messageFrom(p));}}}><Check size={16}/>Confirm completed</Button>}</article>)}
        {!releases.data?.sessions.length&&<p className="pbs-muted">Schedule classes in Live sessions, then assign their batches here.</p>}
      </div>
    </Panel>

    <Panel title="Module release rules">
      <div className="pbs-live-stack">
        <p className="pbs-muted">{batchId?'Set module-wise or video-wise release rules for this batch. Unchanged items inherit course defaults.':'Course defaults apply to every batch unless you set a batch-specific rule. Video-wise rules override the parent module rule for that video.'} Scheduled modules and videos stay protected on the server.</p>
        <div className="pbs-role-control pbs-form-switch" role="group" aria-label="Release rule scope">
          <button type="button" aria-pressed={ruleScope==='both'} onClick={()=>setRuleScope('both')}>Module &amp; video rules</button>
          <button type="button" aria-pressed={ruleScope==='module'} onClick={()=>setRuleScope('module')}>Module-wise only</button>
          <button type="button" aria-pressed={ruleScope==='video'} onClick={()=>setRuleScope('video')}>Video-wise only</button>
        </div>
        {course?.modules.map(m=><div key={m.id} className="pbs-live-stack">
          {ruleScope!=='video'&&<ReleaseEditor key={`${m.id}:${batchId}:${releases.data?.rules.find(r=>r.moduleId===m.id&&r.batchId===batchId)?.revision||''}`} moduleId={m.id} title={m.title} batchId={batchId} rule={releases.data?.rules.find(r=>r.moduleId===m.id&&r.batchId===batchId)} sessions={releases.data?.sessions||[]} onSaved={changed}/>}
          {ruleScope!=='module'&&<div className="pbs-inset pbs-live-stack">
            <div className="pbs-section-top"><strong>{m.title} · Video-wise release rules</strong><small className="pbs-muted">{m.lessons.length} {m.lessons.length===1?'video':'videos'}</small></div>
            {!m.lessons.length&&<p className="pbs-muted pbs-small">No videos in this module yet.</p>}
            {m.lessons.map(lesson=>{
              const lRule=releases.data?.lessonRules?.find(r=>r.lessonId===lesson.id&&r.batchId===batchId);
              return <LessonReleaseEditor key={`${lesson.id}:${batchId}:${lRule?.revision||''}`} lessonId={lesson.id} title={lesson.title} duration={lesson.duration} batchId={batchId} rule={lRule} sessions={releases.data?.sessions||[]} onSaved={changed}/>;
            })}
          </div>}
        </div>)}
        {course&&!course.modules.length&&<p className="pbs-muted">Add modules in Courses &amp; videos to configure release rules.</p>}
      </div>
    </Panel>

    {editing&&courses.length>0&&<DialogForm title={editing==='new'?'Create batch':'Edit batch'} submit="Save batch" onClose={()=>setEditing(undefined)} wide onSubmit={async form=>{const old=editing==='new'?undefined:editing;const targetCourse=old?old.courseId:(value(form,'courseId')||courseId||courses[0].id);await send(old?`/admin/batches/${old.id}`:'/admin/batches',{courseId:targetCourse,revision:old?.revision||'',name:value(form,'name'),description:value(form,'description'),startsAt:new Date(value(form,'start')).toISOString(),endsAt:value(form,'end')?new Date(value(form,'end')).toISOString():'',deadline:new Date(value(form,'deadline')).toISOString(),capacity:Number(value(form,'capacity')),status:value(form,'status')},old?'PUT':'POST');await changed();setEditing(undefined);}}>
      {editing==='new'?<Field label="Course"><select name="courseId" defaultValue={dashCourseId||courseId||courses[0]?.id||''} required>{courses.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></Field>:<p className="pbs-muted">Course: <strong>{courseTitle(editing.courseId)}</strong></p>}
      <Input label="Batch name" name="name" defaultValue={editing==='new'?'':editing.name} maxLength={120} placeholder="Batch-02-Nov26" required/>
      <Field label="Batch details"><textarea name="description" rows={3} defaultValue={editing==='new'?'':editing.description} maxLength={1000}/></Field>
      <div className="pbs-form-grid"><Input label="Starts at" name="start" type="datetime-local" defaultValue={local(editing==='new'?'':editing.startsAt)} required/><Input label="Ends at (optional)" name="end" type="datetime-local" defaultValue={local(editing==='new'?'':editing.endsAt)}/><Input label="Enrollment deadline" name="deadline" type="datetime-local" defaultValue={local(editing==='new'?'':editing.deadline)} required/><Input label="Places" name="capacity" type="number" min={1} max={10000} defaultValue={editing==='new'?25:editing.capacity} required/></div>
      <Field label="Enrollment status"><select name="status" defaultValue={editing==='new'?'draft':editing.status}><option value="draft">Draft</option><option value="open">Open for enrollment</option><option value="closed">Closed</option></select></Field>
      <p className="pbs-muted pbs-small">Times use your device’s time zone. Draft batches stay private. Dates and remaining places appear in Explore courses after publishing.</p>
    </DialogForm>}
  </div>;
}
function ReleaseEditor({moduleId,title,batchId,rule,sessions,onSaved}:{moduleId:string;title:string;batchId:string;rule?:ModuleRelease;sessions:Releases['sessions'];onSaved:()=>Promise<void>}){
  const [mode,setMode]=useState<ModuleRelease['mode']|'inherit'>(rule?.mode||(batchId?'inherit':'open')),[error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  return <form className="pbs-release-row pbs-live-form" onSubmit={async event=>{event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setError('');try{await send(`/admin/modules/${moduleId}/release`,{batchId,revision:rule?.revision||'',mode,releaseAt:form.get('at')?new Date(String(form.get('at'))).toISOString():'',classId:String(form.get('session')||''),released:form.has('released')},'PUT');await onSaved();setNotice('Module release rule saved');}catch(e){setError(messageFrom(e));}finally{setBusy(false);}}}><h3><LockKeyhole size={16}/>{title}</h3><div className="pbs-form-grid"><Field label="Module opens when"><select value={mode} onChange={e=>setMode(e.target.value as typeof mode)}>{batchId&&<option value="inherit">Inherit course default</option>}<option value="open">Open immediately</option><option value="at">Scheduled date and time</option><option value="session">Admin confirms live session complete</option><option value="session_end">Scheduled live session ends</option><option value="manual">Admin releases manually (lock / unlock)</option></select></Field>{mode==='at'&&<Input label="Release time" name="at" type="datetime-local" defaultValue={local(rule?.releaseAt||'')} required/>}{mode.startsWith('session')&&<Field label="Mapped live session"><select name="session" defaultValue={rule?.classId||''} required><option value="">Choose a session</option>{sessions.filter(s=>!s.batchId||s.batchId===batchId).map(s=><option value={s.id} key={s.id}>{s.title} · {dateTimeLabel(s.startsAt)}</option>)}</select></Field>}</div>{mode==='manual'&&<label className="pbs-check"><input type="checkbox" name="released" defaultChecked={Boolean(rule?.released)}/>Release this module now</label>}<FormError error={error}/>{notice&&<p className="pbs-form-status" role="status">{notice}</p>}<div><button className="pbs-button pbs-button-outline" disabled={busy}>{busy?'Saving…':'Save module rule'}</button></div></form>;
}
function LessonReleaseEditor({lessonId,title,duration,batchId,rule,sessions,onSaved}:{lessonId:string;title:string;duration:string;batchId:string;rule?:LessonRelease;sessions:Releases['sessions'];onSaved:()=>Promise<void>}){
  const [mode,setMode]=useState<LessonRelease['mode']|'inherit'>(rule?.mode||'inherit'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  return <form className="pbs-release-row pbs-live-form" onSubmit={async event=>{event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setError('');try{await send(`/admin/lessons/${lessonId}/release`,{batchId,revision:rule?.revision||'',mode,releaseAt:form.get('at')?new Date(String(form.get('at'))).toISOString():'',classId:String(form.get('session')||''),released:form.has('released')},'PUT');await onSaved();setNotice('Video release rule saved');}catch(e){setError(messageFrom(e));}finally{setBusy(false);}}}><h4><Video size={15}/> {title}{duration?` · ${duration}`:''}</h4><div className="pbs-form-grid"><Field label="Video opens when"><select value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="inherit">{batchId?'Inherit course / module rule':'Follow module rule'}</option><option value="open">Open immediately</option><option value="at">Scheduled date and time</option><option value="session">Admin confirms live session complete</option><option value="session_end">Scheduled live session ends</option><option value="manual">Admin releases manually (lock / unlock)</option></select></Field>{mode==='at'&&<Input label="Release time" name="at" type="datetime-local" defaultValue={local(rule?.releaseAt||'')} required/>}{mode.startsWith('session')&&<Field label="Mapped live session"><select name="session" defaultValue={rule?.classId||''} required><option value="">Choose a session</option>{sessions.filter(s=>!s.batchId||s.batchId===batchId).map(s=><option value={s.id} key={s.id}>{s.title} · {dateTimeLabel(s.startsAt)}</option>)}</select></Field>}</div>{mode==='manual'&&<label className="pbs-check"><input type="checkbox" name="released" defaultChecked={Boolean(rule?.released)}/>Release this video now</label>}<FormError error={error}/>{notice&&<p className="pbs-form-status" role="status">{notice}</p>}<div><button className="pbs-button pbs-button-outline" disabled={busy}>{busy?'Saving…':'Save video rule'}</button></div></form>;
}
