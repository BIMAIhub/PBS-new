import {useEffect,useState} from 'react';
import {messageFrom,send} from './api';
import {Button,DialogForm,FormError,Input,PasswordInput,money,value} from './ui';

type CourseDataSummary={
  tickets:number;
  instructorMessages:number;
  completions:number;
  assignments:number;
  quizzes:number;
  liveAttendance:number;
  certificates:number;
  feedback:number;
  posts:number;
  assignmentFiles:number;
};

type Preview={
  enrollments:{id:string;studentId?:string;courseId?:string;name:string;email:string;courseTitle:string;status:string;total:number;paid:number}[];
  receipts:number;
  paid:number;
  reminders:number;
  courseGrants:number;
  courseData?:CourseDataSummary;
  blocked:string;
  reviewToken:string;
};

export type EnrollmentRemovalResult={
  removed:{enrollments:number;receipts:number;paid:number};
  purgedCourseData?:boolean;
  permissionCleanupPending:number;
};

export function RemoveEnrollments({
  ids,
  defaultPurgeCourseData = false,
  title,
  onClose,
  onSaved,
}:{
  ids:string[];
  defaultPurgeCourseData?:boolean;
  title?:string;
  onClose:()=>void;
  onSaved:(result:EnrollmentRemovalResult)=>Promise<void>;
}){
  const [purgeCourseData,setPurgeCourseData]=useState(defaultPurgeCourseData);
  const [preview,setPreview]=useState<Preview>();
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const key=JSON.stringify([...ids].sort());

  async function load(nextPurge=purgeCourseData){
    setLoading(true);setError('');setPreview(undefined);
    try{
      setPreview(await send<Preview>('/admin/enrollments/removal-preview',{ids:JSON.parse(key),purgeCourseData:nextPurge}));
    }catch(e){
      setError(messageFrom(e));
    }finally{
      setLoading(false);
    }
  }

  useEffect(()=>{
    let active=true;
    setPreview(undefined);setError('');setLoading(true);
    void send<Preview>('/admin/enrollments/removal-preview',{ids:JSON.parse(key),purgeCourseData})
      .then(data=>{if(active)setPreview(data);})
      .catch(e=>{if(active)setError(messageFrom(e));})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[key,purgeCourseData]);

  const single=ids.length===1;
  const confirmPhrase=purgeCourseData&&single?'DELETE COURSE':'REMOVE ENROLLMENTS';
  const dialogTitle=title||(single&&purgeCourseData?'Delete assigned course & all records':'Remove enrollments & payment history');
  const submitLabel=single&&purgeCourseData?'Delete assigned course permanently':'Remove selected enrollments';
  const cd=preview?.courseData;

  return <DialogForm
    title={dialogTitle}
    submit={submitLabel}
    submitDisabled={loading||!preview||Boolean(preview.blocked)}
    wide
    onClose={onClose}
    onSubmit={async form=>{
      const result=await send<EnrollmentRemovalResult>('/admin/enrollments',{
        ids:JSON.parse(key),
        purgeCourseData,
        reviewToken:preview!.reviewToken,
        current:String(form.get('current')||''),
        confirmation:value(form,'confirmation'),
      },'DELETE');
      await onSaved(result);
    }}
  >
    <FormError error={error}/>
    <p className="pbs-muted">
      Permanently removes the selected course {single?'assignment':'enrollments'}, agreed fees, outstanding balances, <strong>all payment history &amp; receipts</strong>, submitted payment references, follow-up notes, reminders, batch links, and <strong>all course &amp; OneDrive access</strong>. This cannot be undone and does not refund bank transfers.
    </p>

    <label className="pbs-check">
      <input
        type="checkbox"
        checked={purgeCourseData}
        onChange={e=>setPurgeCourseData(e.target.checked)}
      />
      <span>Also permanently delete all course issues/support tickets, instructor Q&amp;A, lesson progress, live attendance, assignments, quizzes, feedback &amp; certificates for this course</span>
    </label>

    <p className="pbs-muted pbs-small">
      {purgeCourseData
        ?'The student’s login account, password and any other enrolled courses remain untouched. Everything linked to the deleted course (payments, access, issues and learning records) will be wiped.'
        :'Student accounts, passwords, saved learning progress and already-issued certificates stay as they are. Other enrollments and shared course materials are kept.'}
    </p>

    {loading&&<p role="status">Loading the selected records…</p>}

    {preview&&<>
      <div className="pbs-inset">
        <strong>{preview.enrollments.length} {preview.enrollments.length===1?'assigned course':'enrollments'} · {preview.receipts} payment {preview.receipts===1?'receipt':'receipts'} · {money(preview.paid)} verified paid</strong>
        <p>{preview.reminders} fee reminders · {preview.courseGrants} OneDrive access {preview.courseGrants===1?'grant':'grants'}</p>
        {purgeCourseData&&cd&&(
          <p className="pbs-muted pbs-small" style={{marginTop:6}}>
            Course data to delete: {cd.tickets} support {cd.tickets===1?'issue/ticket':'issues/tickets'} · {cd.instructorMessages+cd.posts} Q&amp;A/posts · {cd.completions} completed lessons · {cd.liveAttendance} live attendance · {cd.assignments} assignments ({cd.assignmentFiles} files) · {cd.quizzes} quizzes/tests · {cd.certificates} certificates · {cd.feedback} reviews
          </p>
        )}
      </div>
      <div className="pbs-live-stack">
        {preview.enrollments.map(e=><article className="pbs-inset" key={e.id}>
          <strong>{e.name}</strong>
          <p>{e.email} · {e.courseTitle}</p>
          <p className="pbs-muted pbs-small">Agreed fee {money(e.total)} · Verified paid {money(e.paid)}</p>
        </article>)}
      </div>
      {preview.blocked&&<p className="pbs-form-error">{preview.blocked}</p>}
      <Input label={`Type ${confirmPhrase} to confirm`} name="confirmation" required autoComplete="off"/>
      <PasswordInput label="Confirm with your admin password" name="current" required autoComplete="current-password"/>
    </>}
    <Button quiet disabled={loading} onClick={()=>void load()}>Refresh review</Button>
  </DialogForm>;
}
