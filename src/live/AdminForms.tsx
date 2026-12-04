import { useRef, useState } from 'react';
import { ImagePlus, Plus, RotateCcw, X } from 'lucide-react';
import type { AccessPackage, AccessDelivery, EnrollmentDecision } from './admissions-types';
export { StudentAccessDialog as TemporaryAccess } from './AccessSharing';
import { PortalDialog } from '../components/student-dashboard/PortalUI';
import { messageFrom, send } from './api';
import { BatchEnrollmentSelect } from './Batches';
import { useAdminUploads } from './AdminUploads';
import { compressCourseCoverFile, COURSE_COVER_PRESETS, coverLabel, resolveCourseCover } from './course-covers';
import type { Account, AssessmentQuestion, Course, CourseResource, Enrollment, Lesson, Module, Receipt, StudentRecord } from './types';
import { Button, DialogForm, Empty, Field, FormError, Input, money, paise, useApiResource, value } from './ui';

type Save = () => Promise<void>;
type FormProps = { onClose: () => void; onSaved: Save };

export function CourseForm({ course, onClose, onSaved }: FormProps & { course?: Course }) {
  const [title, setTitle] = useState(course?.title || '');
  const [category, setCategory] = useState(course?.category || '');
  const [coverImage, setCoverImage] = useState(course?.coverImage || '');
  const [coverError, setCoverError] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const previewSrc = resolveCourseCover({ title, category, coverImage });

  return <DialogForm title={course ? 'Edit course' : 'Create a course'} submit="Save course" submitDisabled={uploadingCover} onClose={onClose} wide
    onSubmit={async form => {
      await send(course ? `/admin/courses/${course.id}` : '/admin/courses', {
        title: value(form, 'title'), category: value(form, 'category'), instructor: value(form, 'instructor'),
        schedule: value(form, 'schedule'), description: value(form, 'description'), fee: paise(form, 'fee'),
        published: form.has('published'), coverImage,
      }, course ? 'PATCH' : 'POST');
      await onSaved();
    }}>
    <Input label="Course title" name="title" value={title} onChange={e => setTitle(e.target.value)} maxLength={160} required />
    <div className="pbs-form-grid">
      <Input label="Category" name="category" value={category} onChange={e => setCategory(e.target.value)} maxLength={80} placeholder="Revit, Navisworks or BIM management" required />
      <Input label="Course fee (₹)" name="fee" type="number" step=".01" min="0" defaultValue={(course?.fee ?? 0) / 100} required />
      <Input label="Instructor" name="instructor" defaultValue={course?.instructor} maxLength={120} />
      <Input label="Schedule" name="schedule" defaultValue={course?.schedule} maxLength={160} />
    </div>
    <Field label="Description"><textarea name="description" rows={4} maxLength={3000} defaultValue={course?.description} /></Field>
    <div className="pbs-inset pbs-cover-picker">
      <div className="pbs-cover-preview-row">
        <img className="pbs-cover-preview-img" src={previewSrc} alt="Selected course cover preview" />
        <div className="pbs-cover-preview-meta">
          <strong>Course cover image</strong>
          <p className="pbs-muted pbs-small">Selected: {coverLabel(coverImage, { title, category })}</p>
          <div className="pbs-actions">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" hidden onChange={async event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              setUploadingCover(true);
              setCoverError('');
              try {
                setCoverImage(await compressCourseCoverFile(file));
              } catch (problem) {
                setCoverError(messageFrom(problem));
              } finally {
                setUploadingCover(false);
              }
            }} />
            <Button quiet disabled={uploadingCover} onClick={() => fileRef.current?.click()}><ImagePlus size={15} /> {uploadingCover ? 'Processing…' : 'Upload custom image'}</Button>
            {coverImage && <Button quiet onClick={() => { setCoverImage(''); setCoverError(''); }}><RotateCcw size={15} /> Use auto default</Button>}
          </div>
          <p className="pbs-muted pbs-small">Leave on auto default for a course-wise PBS cover, pick one of the 10 themed designs below, or upload your own PNG/JPG/WebP.</p>
        </div>
      </div>
      <FormError error={coverError} />
      <div className="pbs-cover-gallery" role="radiogroup" aria-label="Course cover presets">
        {COURSE_COVER_PRESETS.map(preset => {
          const selected = coverImage === preset.url;
          return <button type="button" key={preset.id} className={`pbs-cover-option ${selected ? 'is-selected' : ''}`} aria-pressed={selected}
            onClick={() => { setCoverImage(preset.url); setCoverError(''); }}>
            <img src={preset.url} alt={preset.label} loading="lazy" />
            <span>{preset.label}</span>
          </button>;
        })}
      </div>
    </div>
    <label className="pbs-check"><input type="checkbox" name="published" defaultChecked={course?.published} /> Show in the enrollment catalog</label>
  </DialogForm>;
}

export function DuplicateCourseForm({ course, onClose, onSaved }: FormProps & { course: Course }) {
  const defaultTitle = `${course.title} (Copy)`.slice(0, 160);
  const videoCount = course.modules.reduce((sum, mod) => sum + mod.lessons.length, 0);
  return <DialogForm title="Duplicate full course" detail={course.title} submit="Duplicate course" onClose={onClose}
    onSubmit={async form => {
      await send(`/admin/courses/${course.id}/duplicate`, { title: value(form, 'title') });
      await onSaved();
    }}>
    <Input label="New course title" name="title" defaultValue={defaultTitle} maxLength={160} required />
    <div className="pbs-inset">
      <p><strong>Included in the copy:</strong> Course details, cover image, public course page, {course.modules.length} {course.modules.length === 1 ? 'module' : 'modules'}, {videoCount} {videoCount === 1 ? 'video' : 'videos'}, default module &amp; video release rules, practice resources, assignments, MCQ tests, final assessment and course certificate design.</p>
      <p className="pbs-muted"><strong>Kept separate:</strong> Student enrollments, payments, batches, live sessions, submissions, watch progress and issued certificates are not copied. The duplicate starts as a Draft so you can review it before publishing.</p>
    </div>
  </DialogForm>;
}

export function ModuleForm({ course, module, onClose, onSaved }: FormProps & { course: Course; module?: Module }) {
  return <DialogForm title={module ? 'Edit module' : 'Add a module'} detail={course.title} submit={module ? 'Save module' : 'Add module'} onClose={onClose}
    onSubmit={async form => { await send(`/admin/courses/${course.id}/modules${module ? `/${module.id}` : ''}`, { title: value(form, 'title'), ...(module ? { expectedTitle: module.title } : {}) }, module ? 'PATCH' : 'POST'); await onSaved(); }}>
    <Input label="Module title" name="title" defaultValue={module?.title} maxLength={160} required />
  </DialogForm>;
}

const videoTitle = (file: File) => file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').slice(0,160);
export function VideoForm({ course, moduleId, lesson, onClose, onSaved }: FormProps & { course: Course; moduleId?: string; lesson?: Lesson }) {
  const uploads = useAdminUploads();
  const [source,setSource] = useState<'file'|'onedrive'|'link'|'keep'>(lesson?'keep':'onedrive');
  const [selected,setSelected] = useState<File[]>([]),[title,setTitle] = useState(lesson?.title||'');
  const uploading = source==='file'||source==='onedrive', multiple=uploading&&selected.length>1;
  return <DialogForm title={lesson?'Edit video lesson':'Add video lessons'} detail={course.title}
    submit={uploading?`Start ${multiple?selected.length+' ':''}background upload${multiple?'s':''}`:lesson?'Save lesson':'Add lesson'} submitDisabled={uploading&&selected.length>5} onClose={onClose} wide
    onSubmit={async form=>{
      const module=lesson?moduleId:value(form,'module');if(!module)throw new Error('Choose a course module.');
      if(uploading){
        const files=form.getAll('file').filter((f):f is File=>f instanceof File&&f.size>0);
        if(!files.length||files.length>5)throw new Error('Choose one to five MP4 or WebM videos.');
        uploads.enqueue(files.map((file,i)=>({file,source,courseId:course.id,courseTitle:course.title,moduleId:module,moduleTitle:course.modules.find(m=>m.id===module)?.title||'Course module',title:files.length>1?value(form,`videoTitle${i}`):value(form,'title'),duration:value(form,files.length>1?`videoDuration${i}`:'duration'),description:value(form,'description'),...(lesson?{replaceId:lesson.id}:{})})));
        onClose();return;
      }
      await send(`/admin/courses/${course.id}/modules/${module}/lessons`,{title:value(form,'title'),duration:value(form,'duration'),description:value(form,'description'),...(lesson?{replaceId:lesson.id}:{}),url:source==='link'?value(form,'url'):''});
      await onSaved();
    }}>
    {!lesson&&<Field label="Module"><select name="module" defaultValue={moduleId||course.modules[0]?.id} required>{course.modules.map(module=><option key={module.id} value={module.id}>{module.title}</option>)}</select></Field>}
    <div className="pbs-role-control pbs-form-switch" role="group" aria-label="Video source">
      {lesson&&<button type="button" aria-pressed={source==='keep'} onClick={()=>setSource('keep')}>Keep current video</button>}
      <button type="button" aria-pressed={source==='onedrive'} onClick={()=>setSource('onedrive')}>Upload to OneDrive</button>
      <button type="button" aria-pressed={source==='file'} onClick={()=>setSource('file')}>Private PBS storage</button>
      <button type="button" aria-pressed={source==='link'} onClick={()=>setSource('link')}>Paste link</button>
    </div>
    {uploading?<Input label={lesson?'Replacement video':'Video files'} name="file" type="file" multiple={!lesson} accept="video/mp4,video/webm,.mp4,.webm" required
      onChange={e=>{const files=Array.from(e.currentTarget.files||[]);setSelected(files);if(files.length===1&&!title)setTitle(videoTitle(files[0]));}}
      note={lesson?'Choose the replacement MP4 or WebM.':'Select up to five MP4 or WebM videos. Uploads continue while you browse PBS; keep this tab open.'}/>:source==='link'?<Input label="Video URL" name="url" type="url" defaultValue={lesson?.playback.source} required note="Paste an individual video file link. Connected OneDrive recordings play inside PBS."/>:null}
    {uploading&&selected.length>5&&<p className="pbs-form-error" role="alert">Select up to five videos per batch.</p>}
    {multiple?<div className="pbs-upload-file-list">{selected.map((file,i)=><section className="pbs-upload-file-row" key={`${file.name}:${file.lastModified}`}><small>{i+1}. {file.name} · {(file.size/1024**2).toFixed(1)} MB</small><div className="pbs-form-grid"><Input label="Lesson title" name={`videoTitle${i}`} defaultValue={videoTitle(file)} maxLength={160} required/><Input label="Duration (optional)" name={`videoDuration${i}`} placeholder="e.g. 24 min" maxLength={40}/></div></section>)}</div>:<div className="pbs-form-grid"><Input label="Lesson title" name="title" value={title} onChange={e=>setTitle(e.target.value)} maxLength={160} required/><Input label="Duration (optional)" name="duration" defaultValue={lesson?.duration} placeholder="e.g. 24 min" maxLength={40}/></div>}
    <Field label={multiple?'Notes for these lessons':'Lesson notes'}><textarea name="description" rows={3} maxLength={3000} defaultValue={lesson?.description}/></Field>
    {uploading&&<p className="pbs-muted pbs-small">The upload panel shows transfer progress, verification, retry controls and downloadable logs. You can minimize it without stopping your videos.</p>}
  </DialogForm>;
}

export function CourseLinkForm({ course, kind, resource, onClose, onSaved }: FormProps & { course: Course; kind: 'resource' | 'session'; resource?: CourseResource }) {
  const session = kind === 'session';
  const editing = !session && Boolean(resource);
  return <DialogForm title={session ? 'Schedule a live session' : editing ? 'Edit course resource' : 'Add a course resource'} detail={course.title} submit={editing ? 'Save resource' : 'Save'} onClose={onClose}
    onSubmit={async form => {
      if (editing && resource) {
        await send(`/admin/courses/${course.id}/links/${resource.id}`, {
          title: value(form, 'title'), url: value(form, 'url'),
        }, 'PATCH');
      } else {
        await send(`/admin/courses/${course.id}/links`, {
          kind, title: value(form, 'title'), url: value(form, 'url'),
          startsAt: session ? new Date(value(form, 'start')).toISOString() : undefined,
        });
      }
      await onSaved();
    }}>
    <Input label={session ? 'Session title' : 'Resource title'} name="title" defaultValue={resource?.title} maxLength={160} required />
    {session && <Input label="Starts at" name="start" type="datetime-local" required note="Enter the time in your current time zone." />}
    <Input label={session ? 'Meeting link' : 'Resource link'} name="url" type="url" defaultValue={resource?.url} required />
  </DialogForm>;
}

export function DeleteCourseLinkForm({ course, resource, onClose, onSaved }: FormProps & { course: Course; resource: CourseResource }) {
  return <DialogForm title="Delete course resource" detail={course.title} submit="Delete resource" onClose={onClose}
    onSubmit={async () => {
      await send(`/admin/courses/${course.id}/links/${resource.id}`, undefined, 'DELETE');
      await onSaved();
    }}>
    <p>Remove <strong>{resource.title}</strong> from this course?</p>
    <p className="pbs-muted">Students will no longer see this link under Additional course links. The external destination itself is not modified.</p>
  </DialogForm>;
}

export function AssessmentForm({ course, onClose, onSaved }: FormProps & { course: Course }) {
  const saved = useApiResource<{ questions: AssessmentQuestion[]; passingScore: number }>(`/admin/courses/${course.id}/assessment`);
  if (course.assessmentAvailable && !saved.data) {
    return <PortalDialog title="Course assessment" onClose={onClose}><p className="pbs-muted">{saved.error || 'Loading assessment…'}</p></PortalDialog>;
  }
  return <AssessmentEditor course={course} initial={saved.data} onClose={onClose} onSaved={onSaved} />;
}

function AssessmentEditor({ course, initial, onClose, onSaved }: FormProps & {
  course: Course; initial?: { questions: AssessmentQuestion[]; passingScore: number };
}) {
  const blank = () => ({ prompt: '', options: ['', '', '', ''], answer: 0, key: crypto.randomUUID() });
  const [questions, setQuestions] = useState(() => initial?.questions.map(question => ({ ...question, key: crypto.randomUUID() })) || [blank()]);
  const set = (index: number, update: Partial<AssessmentQuestion>) =>
    setQuestions(current => current.map((question, position) => position === index ? { ...question, ...update } : question));
  return <DialogForm title="Course assessment" detail={course.title} submit="Publish assessment" onClose={onClose} wide
    onSubmit={async form => {
      await send(`/admin/courses/${course.id}/assessment`, {
        passingScore: Number(value(form, 'passingScore')),
        questions: questions.map(({ key: _key, ...question }) => question),
      }, 'PUT');
      await onSaved();
    }}>
    <Input label="Passing score (%)" name="passingScore" type="number" min="1" max="100" defaultValue={initial?.passingScore || 70} required />
    {questions.map((question, index) => <fieldset className="pbs-inset pbs-live-form" key={question.key}>
      <legend>Question {index + 1}</legend>
      <Input label="Prompt" value={question.prompt} onChange={event => set(index, { prompt: event.target.value })} required maxLength={600} />
      <div className="pbs-form-grid">{question.options.map((option, position) => <Input label={`Option ${position + 1}`} key={position}
        value={option} onChange={event => set(index, { options: question.options.map((text, i) => i === position ? event.target.value : text) })}
        maxLength={300} required />)}</div>
      <Field label="Correct option"><select value={question.answer} onChange={event => set(index, { answer: Number(event.target.value) })}>
        {question.options.map((_, i) => <option key={i} value={i}>Option {i + 1}</option>)}
      </select></Field>
      {questions.length > 1 && <Button quiet onClick={() => setQuestions(current => current.filter(item => item.key !== question.key))}><X size={16} /> Remove question</Button>}
    </fieldset>)}
    <Button quiet disabled={questions.length >= 50} onClick={() => setQuestions(current => [...current, blank()])}><Plus size={17} /> Add question</Button>
  </DialogForm>;
}

export interface CreatedStudent {
  student: Account;
  enrollment: Enrollment;
  receipt?: Receipt;
  temporaryPassword?: string;
  access?: AccessPackage;
  delivery?: AccessDelivery;
}

export function EnrollStudentForm({ courses, student, initialCourseId, prefill, onExisting, onCreateCourse, onClose, onSaved }: {
  courses: Course[]; student?: StudentRecord; initialCourseId?: string; prefill?: {name:string;email:string;phone:string}; onExisting: (enrollment: Enrollment) => void;
  onCreateCourse: () => void; onClose: () => void; onSaved: (result: CreatedStudent) => Promise<void>;
}) {
  const assignable = courses.filter(course => !course.paused && !student?.enrollments.some(enrollment => enrollment.courseId === course.id && enrollment.status !== 'rejected'));
  const [courseId, setCourseId] = useState(initialCourseId || assignable[0]?.id || courses[0]?.id || '');
  const selected = courses.find(course => course.id === courseId);
  const existing = student?.enrollments.find(item => item.courseId === courseId && item.status !== 'rejected');
  const inactive = student?.accountStatus && student.accountStatus !== 'active';
  const [amount, setAmount] = useState('');
  if (!courses.length) return <PortalDialog title="Assign a course" onClose={onClose}><Empty title="Create your first course">There are no courses in this workspace yet. Create one to start enrolling students.<Button onClick={onCreateCourse}>Create course</Button></Empty></PortalDialog>;
  return <DialogForm title={student ? 'Assign or manage a course' : 'Enroll a student'} detail={student ? student.name : 'Use the email the student will sign in with.'} submit={existing ? 'Already assigned' : 'Enroll student'} submitDisabled={Boolean(existing || selected?.paused || inactive || !selected)} wide onClose={onClose}
    onSubmit={async form => {
      const result = await send<CreatedStudent>('/admin/students', {
        name: value(form, 'name'), email: value(form, 'email'), phone: value(form, 'phone'), rollNumber: value(form, 'roll'),
        courseId,batchId:value(form,'batchId'), total: paise(form, 'total'), amount: paise(form, 'amount'), reference: value(form, 'reference'), method: value(form, 'method'),
        sendEmail: form.has('sendEmail'),
      });
      await onSaved(result);
    }}>
    <div className="pbs-form-grid">
      <Input label="Full name" name="name" defaultValue={student?.name||prefill?.name} readOnly={Boolean(student)} maxLength={120} required />
      <Input label="Student email" name="email" type="email" defaultValue={student?.email||prefill?.email} readOnly={Boolean(student)} required />
      <Input label="Phone" name="phone" type="tel" defaultValue={student?.phone||prefill?.phone} readOnly={Boolean(student)} />
      <Input label="Roll number" name="roll" defaultValue={student?.rollNumber} readOnly={Boolean(student)} placeholder="Assigned automatically if blank" />
    </div>
    <Field label="Course"><select name="course" required value={courseId} onChange={event => setCourseId(event.target.value)}>
      {courses.map(course => { const enrollment = student?.enrollments.find(item => item.courseId === course.id && item.status !== 'rejected'); return <option key={course.id} value={course.id}>{course.title}{course.paused ? ' · Paused' : enrollment?.status === 'approved' ? ' · Already enrolled' : enrollment?.status === 'pending' ? ' · Awaiting approval' : !course.published ? ' · Draft' : ''}</option>; })}
    </select></Field>
    <BatchEnrollmentSelect key={courseId} courseId={courseId} admin/>{inactive && <p className="pbs-form-error">This student is {student.accountStatus}. Reactivate the account from the student record before assigning a course.</p>}
    {selected?.paused && <div className="pbs-inset"><strong>Course paused</strong><p className="pbs-muted">{selected.pauseReason} Resume the course from Courses & videos to allow new enrollments.</p></div>}
    {existing ? <div className="pbs-inset pbs-live-form"><strong>{existing.status === 'pending' ? 'An application already exists' : 'This course is already assigned'}</strong><p className="pbs-muted">Agreed fee {money(existing.total)} · Verified paid {money(existing.paid)} · Balance {money(existing.total - existing.paid)}</p><p className="pbs-muted">{existing.status === 'pending' ? 'Review the current application to approve access. This keeps its offer and payment reference together.' : 'Open the student record to manage access, record a payment or issue documents.'}</p><Button onClick={() => onExisting(existing)}>{existing.status === 'pending' ? 'Review application' : 'Manage assigned course'}</Button></div> : <>
    <div className="pbs-form-grid">
      <Input key={courseId} label="Agreed fee (₹)" name="total" type="number" step=".01" min="0" defaultValue={(selected?.fee ?? 0) / 100} required />
      <Input label="Initial payment (₹)" name="amount" type="number" step=".01" min="0" value={amount} onChange={event => setAmount(event.target.value)} />
    </div>
    {Number(amount) > 0 && <PaymentDetails />}
    <label className="pbs-check"><input type="checkbox" name="sendEmail" defaultChecked /> Email the approved access details through my connected Microsoft account</label>
    </>}
  </DialogForm>;
}

function PaymentDetails({ reference, method = 'UPI' }: { reference?: string; method?: string }) {
  return <div className="pbs-form-grid">
    <Field label="Payment method"><select name="method" defaultValue={method}><option>UPI</option><option>Bank transfer</option><option>Cash</option><option>Card</option><option>Cheque</option></select></Field>
    <Input label="Payment reference" name="reference" defaultValue={reference} maxLength={80} minLength={4} required />
  </div>;
}

export function ReviewEnrollmentForm({ enrollment, onClose, onSaved }: {
  enrollment: Enrollment; onClose: () => void; onSaved: (result: EnrollmentDecision) => Promise<void>;
}) {
  const [decision, setDecision] = useState('approved');
  return <DialogForm title="Review enrollment" detail={`${enrollment.studentName} · ${enrollment.courseTitle}`} submit="Save decision" onClose={onClose}
    onSubmit={async form => {
      const result = await send<EnrollmentDecision>(`/admin/enrollments/${enrollment.id}/decision`, {
        decision, recordPayment: form.has('record'), notes: value(form, 'notes'), sendEmail: form.has('sendEmail'),
      });
      await onSaved(result);
    }}>
    <Field label="Decision"><select value={decision} onChange={event => setDecision(event.target.value)}>
      <option value="approved">Approve enrollment</option><option value="rejected">Decline application</option>
    </select></Field>
    {enrollment.requestedPayment > 0 && <div className="pbs-inset pbs-live-form">
      <strong>{money(enrollment.requestedPayment)} reported</strong>
      <p className="pbs-muted">Bank reference {enrollment.reference}</p>
      {decision === 'approved' && <label className="pbs-check">
        <input type="checkbox" name="record" /> I verified this payment. Record it and issue a receipt.
      </label>}
    </div>}
    {decision === 'approved' && <label className="pbs-check"><input type="checkbox" name="sendEmail" defaultChecked /> Email the student their approved access details</label>}
    <Field label="Decision notes"><textarea name="notes" maxLength={1000} rows={3} /></Field>
  </DialogForm>;
}

export function RecordPaymentForm({ enrollment, onClose, onSaved }: {
  enrollment: Enrollment; onClose: () => void; onSaved: (receipt: Receipt) => Promise<void>;
}) {
  return <DialogForm title="Record payment" detail={`${enrollment.studentName} · ${enrollment.courseTitle}`} submit="Record and issue receipt" onClose={onClose}
    onSubmit={async form => {
      const result = await send<{ receipt: Receipt }>(`/admin/enrollments/${enrollment.id}/payment`, {
        amount: paise(form, 'amount'), reference: value(form, 'reference'), method: value(form, 'method'),
      });
      await onSaved(result.receipt);
    }}>
    <p className="pbs-inset">Outstanding balance <strong>{money(enrollment.total - enrollment.paid)}</strong></p>
    <Input label="Amount received (₹)" name="amount" type="number" min=".01" max={(enrollment.total - enrollment.paid) / 100} step=".01"
      defaultValue={enrollment.requestedPayment ? enrollment.requestedPayment / 100 : ''} required />
    <PaymentDetails reference={enrollment.reference} />
    <label className="pbs-check"><input type="checkbox" name="verified" required /> I verified that PBS received this payment.</label>
  </DialogForm>;
}

export function EditAgreedFeeForm({ enrollment, onClose, onSaved }: {
  enrollment: Enrollment; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const [feeInput, setFeeInput] = useState((enrollment.total / 100).toFixed(2));
  const parsedPaise = Math.round(Number(feeInput) * 100);
  const validNumber = feeInput.trim() !== '' && Number.isFinite(parsedPaise) && parsedPaise >= 0;
  const nextBalance = validNumber ? parsedPaise - enrollment.paid : enrollment.total - enrollment.paid;
  return <DialogForm title="Update agreed fee" detail={`${enrollment.studentName} · ${enrollment.courseTitle}`} submit="Save agreed fee" onClose={onClose}
    onSubmit={async form => {
      await send(`/admin/enrollments/${enrollment.id}/fee`, {
        total: paise(form, 'total'),
        expectedTotal: enrollment.total,
        reason: value(form, 'reason'),
      }, 'PATCH');
      await onSaved();
    }}>
    <div className="pbs-inset">
      <p className="pbs-muted">Current agreed fee <strong>{money(enrollment.total)}</strong> · Verified paid <strong>{money(enrollment.paid)}</strong> · Current balance <strong>{money(enrollment.total - enrollment.paid)}</strong></p>
      {validNumber && <p className="pbs-muted">New outstanding balance: <strong>{nextBalance < 0 ? 'Below verified payments' : money(nextBalance)}</strong></p>}
    </div>
    <Input label="New agreed fee (₹)" name="total" type="number" step=".01" min={(enrollment.paid / 100).toFixed(2)} value={feeInput} onChange={event => setFeeInput(event.target.value)} required />
    <Field label="Reason for update (optional)" note="Recorded in the academy activity log."><textarea name="reason" rows={3} maxLength={500} placeholder="e.g. Discount applied, revised installment agreement or fee adjustment" /></Field>
    <p className="pbs-muted pbs-small">Previously issued payment receipts keep their original snapshot. The student’s balance, fee statement and payment ledger update immediately.</p>
  </DialogForm>;
}
