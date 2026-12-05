import { useState } from 'react';
import {
  ArrowDownToLine, ArrowRight, BookOpen, BriefcaseBusiness, CircleHelp, ClipboardList, Copy,
  Activity, Award, CalendarDays, Cloud, FilePenLine, LifeBuoy, Mail, Megaphone, Paintbrush, Pencil, Smartphone, Tag, Trash2, LayoutDashboard, CreditCard, FileText, IndianRupee, KeyRound, LogOut, MessageSquare, Plus, Search, UserCog, UserRound, Users, Video
} from 'lucide-react';
import { PortalDialog } from '../components/student-dashboard/PortalUI';
import { WorkspaceChrome, type WorkspaceNavGroup } from '../components/student-dashboard/WorkspaceChrome';
import { AdminProfileForm, HelpDialog, MessageForm, MessagesPanel, PasswordForm } from './AccountForms';
import {
  AssessmentForm, CourseForm, CourseLinkForm, DeleteCourseLinkForm, DuplicateCourseForm, EditAgreedFeeForm, EnrollStudentForm, ModuleForm, RecordPaymentForm, ReviewEnrollmentForm,
  TemporaryAccess, VideoForm, type CreatedStudent
} from './AdminForms';
import { Classroom } from './Classroom';
import { DocumentDialog, ReceiptList, type DocumentInfo } from './Documents';
import { send } from './api';
import type { AccessPackage, AccessDelivery } from './admissions-types';
import { AccessControlForm, type AccessControlDialog } from './AccessControls';
import { ShareAccessButton } from './AccessSharing';
import { AdminCourseFeedback } from './CourseFeedback';
import { ActivityLog, AdminOverview, GrantAccessButton, PaymentLedger, PaymentSettingsForm } from './AcademyAdmin';
import { CertificateStudio } from './Certificates';
import { Integrations } from './Integrations';
import { OffersAdmin } from './OffersAdmin';
import { AdminBrochureButton } from './Brochure';
import { LeadsAdmin,PastStudentsAdmin } from './AdmissionsTools';
import { ResourceManager } from './LearningResources';
import type { CourseLead } from './education-types';
import { MailCenter } from './MailCenter';
import { BatchStudio } from './Batches';
import { NoticesAdmin } from './AcademyExperience';
import { DataReset } from './DataReset';
import { AdminUploadProvider } from './AdminUploads';
import { DeleteModuleForm, ModuleEditor, MoveVideoForm, RemoveVideoForm } from './ModuleEditor';
import { CurriculumAdmin } from './CurriculumAdmin';
import { NotificationCenter } from './Notifications';
import { initialWorkspacePage, MobileAppPage } from './MobileApp';
import { BrandingAdmin } from './BrandingAdmin';
import { LiveClassesAdmin } from './LiveClassesAdmin';
import { StaffManager } from './StaffManager';
import { AdminActivityMonitor } from './AdminActivity';
import { LeadDeletePanel, PastFeedbackAdmin, SampleCertificateAdmin } from './PastFeedback';
import { AdminHelpdeskAiSettings, AlwaysOnNotificationsPanel } from './Helpdesk';
import { resolveCourseCover } from './course-covers';
import type { AdminAcademyData } from './academy-types';
import type { Account, AdminWorkspaceData, Assignment, Course, CourseResource, Enrollment, Lesson, Module, Receipt, StudentRecord } from './types';
import { Button, dateLabel, DialogForm, Empty, ExternalLink, Field, FormError, Input, money, Panel, Status, useApiResource, value } from './ui';

type Page = 'leads' | 'past-students' | 'resources' | 'overview' | 'staff' | 'activity-monitor' | 'students' | 'courses' | 'sessions' | 'enrollments' | 'payments' | 'projects' | 'placements' | 'messages' | 'certificates' | 'integrations' | 'activity' | 'offers' | 'curriculum' | 'branding' | 'course-feedback' | 'mail' | 'batches' | 'notices' | 'data-reset' | 'mobile-app';
const groups: WorkspaceNavGroup<Page>[] = [
  { label: 'Administration', pages: [
    { id: 'overview', label: 'Academy overview', icon: LayoutDashboard },
    { id: 'staff', label: 'Staff & roles', icon: UserCog },
    { id: 'activity-monitor', label: 'Activity, attendance & tickets', icon: LifeBuoy },
    { id: 'leads', label: 'Brochure leads', icon: UserRound },
    { id: 'students', label: 'Students', icon: Users },
    { id: 'courses', label: 'Courses & videos', icon: BookOpen },
    { id: 'resources', label: 'Practice resources', icon: ArrowDownToLine },
    { id: 'batches', label: 'Batches & releases', icon: CalendarDays },
    { id: 'sessions', label: 'Live sessions', icon: Video },
    { id: 'curriculum', label: 'Assignments', icon: FilePenLine },
    { id: 'offers', label: 'Offers & referrals', icon: Tag },
    { id: 'enrollments', label: 'Enrollments', icon: ClipboardList },
    { id: 'payments', label: 'Payments & receipts', icon: CreditCard },
  ] },
  { label: 'Academic records', pages: [
    { id: 'past-students', label: 'Past & offline students', icon: Award },
    { id: 'projects', label: 'Projects & reviews', icon: FileText },
    { id: 'placements', label: 'Placements', icon: BriefcaseBusiness },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'notices', label: 'News & notices', icon: Megaphone },
    { id: 'mail', label: 'Email campaigns', icon: Mail },
    { id: 'certificates', label: 'Certificates', icon: Award },
    { id: 'course-feedback', label: 'Student feedback', icon: MessageSquare },
  ] },
  { label: 'Academy settings', pages: [
    { id: 'mobile-app', label: 'PBS app & alerts', icon: Smartphone },
    { id: 'branding', label: 'Branding & appearance', icon: Paintbrush },
    { id: 'integrations', label: 'OneDrive, email & AI', icon: Cloud },
    { id: 'activity', label: 'Activity log', icon: Activity },
    { id: 'data-reset', label: 'Reset student data', icon: Trash2 },
  ] },
];

type Dialog = AccessControlDialog
  | { kind: 'payment-settings' }
  | { kind: 'course'; course?: Course }
  | { kind: 'duplicate-course'; course: Course }
  | { kind: 'assessment' | 'preview'; course: Course }
  | { kind: 'module'; course: Course; module?: Module }
  | { kind: 'delete-module'; course: Course; module: Module }
  | { kind: 'move-video' | 'remove-video'; course: Course; module: Module; lesson: Lesson }
  | { kind: 'video'; course: Course; moduleId?: string; lesson?: Lesson }
  | { kind: 'link'; course: Course; type: 'session' | 'resource'; resource?: CourseResource }
  | { kind: 'delete-link'; course: Course; resource: CourseResource }
  | { kind: 'enroll'; student?: StudentRecord; courseId?: string; lead?:CourseLead }
  | { kind: 'record' | 'edit-student' | 'reset' | 'placement'; student: StudentRecord }
  | { kind: 'review' | 'payment' | 'reject-payment' | 'edit-fee'; enrollment: Enrollment }
  | { kind: 'document'; document: DocumentInfo }
  | { kind: 'temp'; access: AccessPackage; delivery?: AccessDelivery; receipt?: Receipt }
  | { kind: 'feedback'; assignment: Assignment }
  | { kind: 'message'; student: { id: string; name: string }; subject?: string }
  | { kind: 'profile' | 'password' | 'help' };

function AdminStats({ data }: { data: AdminWorkspaceData }) {
  const active = data.students.filter(student => (!student.accountStatus || student.accountStatus === 'active') && student.enrollments.some(enrollment => enrollment.status === 'approved')).length;
  const due = data.enrollments.filter(enrollment => enrollment.status === 'approved')
    .reduce((sum, enrollment) => sum + enrollment.total - enrollment.paid, 0);
  const received = data.receipts.reduce((sum, receipt) => sum + receipt.amount, 0);
  return <dl className="pbs-learning-stats pbs-admin-stats">
    <div><dt><Users /> Active students</dt><dd>{active}</dd></div>
    <div><dt><IndianRupee /> Payments received</dt><dd>{money(received)}</dd></div>
    <div><dt><CreditCard /> Outstanding balance</dt><dd>{money(due)}</dd></div>
  </dl>;
}

function Roster({ data, open, onCreateCourse }: { data: AdminWorkspaceData; open: (dialog: Dialog) => void; onCreateCourse: () => void }) {
  const [query, setQuery] = useState('');
  const [accountFilter, setAccountFilter] = useState('current');
  const search = query.trim().toLowerCase();
  const students = data.students.filter(student => (accountFilter === 'current' ? student.accountStatus !== 'deleted' : (student.accountStatus || 'active') === accountFilter) && [student.name, student.email, student.id, student.rollNumber]
    .some(field => field.toLowerCase().includes(search)));
  return <div className="pbs-live-stack">
    <AdminStats data={data} />
    <Panel title="Student roster" action={data.courses.length
      ? <Button onClick={() => open({ kind: 'enroll' })}><Plus size={18} /> Enroll student</Button>
      : <Button onClick={onCreateCourse}><Plus size={18} /> Create course</Button>}>
      <label className="pbs-live-search pbs-roster-search"><Search size={18} /><input type="search" aria-label="Find a student"
        placeholder="Find by name, email or student ID" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <Field label="Account status"><select value={accountFilter} onChange={event => setAccountFilter(event.target.value)}><option value="current">Current students</option><option value="active">Active accounts</option><option value="inactive">Inactive accounts</option><option value="deleted">Deleted students</option></select></Field>
      {students.length ? <div className="pbs-table-scroll">
        <table className="pbs-table">
          <thead><tr><th>Student</th><th>Student ID</th><th>Courses</th><th>Live attendance</th><th>Balance</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{students.map(student => {
            const active = student.enrollments.filter(enrollment => enrollment.status === 'approved');
            const balance = active.reduce((sum, enrollment) => sum + enrollment.total - enrollment.paid, 0);
            return <tr key={student.id}>
              <td><strong>{student.name}</strong><small>{student.email}</small><Status value={student.accountStatus || 'active'} /></td>
              <td>{student.id}</td><td>{active.length}</td><td><strong>{student.livePoints} points</strong><small>{student.attendedSessions} sessions confirmed</small></td><td>{money(balance)}</td>
              <td><button className="pbs-text-button" type="button" onClick={() => open({ kind: 'record', student })}>Open record <ArrowRight /></button></td>
            </tr>;
          })}</tbody>
        </table>
      </div> : <Empty title={query || accountFilter !== 'current' ? 'No matching students' : 'No students yet'}>
        {query ? 'Try a different name or email.' : 'Students appear after they apply or you enroll them directly.'}
      </Empty>}
    </Panel>
  </div>;
}

function CourseManager({ courses, open, onSessions, onChanged,onResources }: { courses: Course[]; open: (dialog: Dialog) => void; onSessions: (courseId: string, create: boolean) => void; onChanged: () => Promise<void>;onResources:(id:string)=>void }) {
  return <Panel title="Course library" action={<Button onClick={() => open({ kind: 'course' })}><Plus size={18} /> Create course</Button>}>
    {!courses.length && <Empty title="Create your first course">Add a course, create a module and upload a lesson.</Empty>}
    {courses.map(course => <article className="pbs-course-admin" key={course.id}>
      <div className="pbs-section-top">
        <div className="pbs-course-admin-lead">
          <img className="pbs-course-admin-thumb" src={resolveCourseCover(course)} alt={`${course.title} cover`} loading="lazy" />
          <div><p className="pbs-muted">{course.category}</p><h3>{course.title}</h3><p className="pbs-muted">{money(course.fee)} · {course.modules.length} modules</p></div>
        </div>
        <div className="pbs-actions"><Status value={course.published ? 'Published' : 'Draft'} />{course.paused && <Status value="Paused" />}</div>
      </div>
      {course.paused && <p className="pbs-muted">{course.pauseReason || 'Course access and new enrollments are paused.'}</p>}
      <div className="pbs-actions">
        <Button quiet onClick={() => open({ kind: 'pause-course', course })}>{course.paused ? 'Resume course' : 'Pause course'}</Button>
        <Button disabled={course.paused} onClick={() => open({ kind: 'enroll', courseId: course.id })}>Enroll student</Button>
        <Button quiet onClick={() => open({ kind: 'course', course })}>Edit course</Button>
        <Button quiet onClick={() => open({ kind: 'duplicate-course', course })}><Copy size={16} /> Duplicate course</Button>
        <AdminBrochureButton courseId={course.id}/><Button quiet onClick={()=>onResources(course.id)}>Practice files</Button>
        <Button quiet onClick={() => open({ kind: 'module', course })}>Add module</Button>
        <Button disabled={!course.modules.length} onClick={() => open({ kind: 'video', course })}><Video size={18} /> Add video</Button>
        {course.published && <a className="pbs-button pbs-button-outline" href={`/courses/${encodeURIComponent(course.id)}`} target="_blank" rel="noopener noreferrer">View public course page</a>}
      </div>
      <details className="pbs-course-details">
        <summary>Curriculum and materials</summary>
        <div className="pbs-course-modules">
          <ModuleEditor course={course} onChanged={onChanged} actions={{
            edit: module => open({ kind: 'module', course, module }),
            remove: module => open({ kind: 'delete-module', course, module }),
            video: (module, lesson) => open({ kind: 'video', course, moduleId: module.id, lesson }),
            move: (module, lesson) => open({ kind: 'move-video', course, module, lesson }),
            removeVideo: (module, lesson) => open({ kind: 'remove-video', course, module, lesson }),
          }}/>
          <div className="pbs-actions">
            <Button quiet onClick={() => open({ kind: 'link', course, type: 'resource' })}>Add resource</Button>
            <Button quiet onClick={() => onSessions(course.id, true)}>Schedule live session</Button>
            <Button quiet onClick={() => onSessions(course.id, false)}>Live attendance</Button>
            <Button quiet onClick={() => open({ kind: 'assessment', course })}>{course.assessmentAvailable ? 'Edit assessment' : 'Add assessment'}</Button>
            <Button quiet disabled={!course.modules.some(module => module.lessons.length)} onClick={() => open({ kind: 'preview', course })}>Preview classroom</Button>
          </div>
          {(course.resources.length > 0 || course.sessions.length > 0) && <div className="pbs-inset pbs-live-stack">
            {course.resources.map(resource => <div className="pbs-section-top" key={resource.id}>
              <ExternalLink href={resource.url}>{resource.title}</ExternalLink>
              <div className="pbs-actions">
                <button type="button" className="pbs-text-button" onClick={() => open({ kind: 'link', course, type: 'resource', resource })}><Pencil size={14} /> Edit</button>
                <button type="button" className="pbs-text-button" onClick={() => open({ kind: 'delete-link', course, resource })}><Trash2 size={14} /> Delete</button>
              </div>
            </div>)}
          </div>}
        </div>
      </details>
    </article>)}
  </Panel>;
}

function EnrollmentList({ enrollments, open, payment = false }: { enrollments: Enrollment[]; open: (dialog: Dialog) => void; payment?: boolean }) {
  return <Panel title={payment ? 'Balances and payment review' : 'Enrollment applications'}>
    {!enrollments.length && <Empty title={payment ? 'No balances to review' : 'No applications yet'}>
      {payment ? 'Approved enrollments appear here with their balances.' : 'Applications appear here when students apply.'}
    </Empty>}
    {enrollments.map(enrollment => <article className="pbs-record-row" key={enrollment.id}>
      <div><h3>{enrollment.studentName}</h3><p>{enrollment.courseTitle}</p>
        <p className="pbs-muted">{enrollment.email} · {dateLabel(enrollment.submittedAt)}</p>
        {enrollment.notes && <p className="pbs-muted pbs-small">{enrollment.notes}</p>}
        {enrollment.requestedPayment > 0 && <p className="pbs-muted">{money(enrollment.requestedPayment)} reported · {enrollment.reference}</p>}
        {payment && <p className="pbs-muted">{money(enrollment.total - enrollment.paid)} due · {money(enrollment.paid)} received</p>}
      </div>
      <div className="pbs-actions">
        {!payment && <Status value={enrollment.status} />}
        {enrollment.status === 'pending' && <Button onClick={() => open({ kind: 'review', enrollment })}>Review</Button>}
        {payment && enrollment.total > enrollment.paid && <Button onClick={() => open({ kind: 'payment', enrollment })}>Record payment</Button>}
        {payment && enrollment.requestedPayment > 0 && <Button quiet onClick={() => open({ kind: 'reject-payment', enrollment })}>Decline reference</Button>}
      </div>
    </article>)}
  </Panel>;
}


function StudentRecordPanel({ student, open, onClose, onSaved }: { student: StudentRecord; open: (dialog: Dialog) => void; onClose: () => void; onSaved: () => Promise<unknown> }) {
  return <PortalDialog title={student.name} className="pbs-dialog-wide" onClose={onClose}>
    <div className="pbs-live-stack">
      <div className="pbs-section-top"><Status value={student.accountStatus || 'active'} />{student.accountReason && <p className="pbs-muted">{student.accountReason}</p>}</div>
      <dl className="pbs-facts">
        <div><dt>Email</dt><dd>{student.email}</dd></div>
        <div><dt>Student ID</dt><dd>{student.id}</dd></div>
        <div><dt>Roll number</dt><dd>{student.rollNumber}</dd></div>
        <div><dt>Lessons completed</dt><dd>{student.completedLessons}</dd></div>
      </dl>
      <div className="pbs-actions">
        {student.accountStatus === 'deleted' ? <Button onClick={() => open({ kind: 'restore-student', student })}>Restore student</Button> : <><Button quiet onClick={() => open({ kind: 'student-status', student })}>{student.accountStatus === 'inactive' ? 'Reactivate student' : 'Deactivate account'}</Button><Button quiet onClick={() => open({kind:'archive-student',student})}>Archive student</Button></>}<Button quiet onClick={()=>open({kind:'delete-student',student})}>Delete student permanently</Button>
        <Button disabled={student.accountStatus === 'deleted'} onClick={() => open({ kind: 'enroll', student })}>Assign course</Button>
        <Button quiet onClick={() => open({ kind: 'edit-student', student })}>Edit record</Button>
        <Button quiet onClick={() => open({ kind: 'reset', student })}>Reset password</Button>
        <Button quiet onClick={() => open({ kind: 'message', student })}>Message</Button>
        <Button quiet onClick={() => open({ kind: 'document', document: { kind: 'id', account: student, enrollments: student.enrollments } })}>Student ID</Button>
      </div>
      <div>
        <h3 className="pbs-subheading">Enrollments</h3>
        {!student.enrollments.length && <p className="pbs-muted">No courses assigned.</p>}
        {student.enrollments.map(enrollment => <div className="pbs-record-row" key={enrollment.id}>
          <div><strong>{enrollment.courseTitle}</strong><p className="pbs-muted">Agreed fee {money(enrollment.total)} · {money(enrollment.paid)} received · {money(enrollment.total - enrollment.paid)} outstanding</p><p className="pbs-muted">Applied {dateLabel(enrollment.submittedAt)}{enrollment.approvedAt ? ` · Approved ${dateLabel(enrollment.approvedAt)}` : ''}</p></div>
          <div className="pbs-actions"><Status value={enrollment.status} />{Boolean(enrollment.accessPaused || enrollment.coursePaused) && <Status value="Access paused" />}
            {enrollment.status === 'pending' && <Button onClick={() => open({ kind: 'review', enrollment })}>Review application</Button>}
            {enrollment.status !== 'rejected' && <Button quiet onClick={() => open({ kind: 'edit-fee', enrollment })}>Edit agreed fee</Button>}
            {enrollment.status === 'approved' && <Button quiet onClick={() => open({ kind: 'pause-enrollment', enrollment })}>{enrollment.accessPaused ? 'Resume student access' : 'Pause student access'}</Button>}
            {enrollment.status === 'approved' && <Button quiet onClick={() => open({ kind: 'document', document: { kind: 'statement', enrollment, receipts: student.receipts } })}>Fee statement</Button>}
            {enrollment.status === 'approved' && <Button quiet onClick={() => open({ kind: 'document', document: { kind: 'letter', account: student, enrollment } })}>Bonafide letter</Button>}
            {enrollment.status === 'approved' && enrollment.total > enrollment.paid && <Button onClick={() => open({ kind: 'payment', enrollment })}>Record payment</Button>}
            {enrollment.status === 'approved' && <GrantAccessButton enrollment={enrollment} onSaved={onSaved} />}
          </div>
        </div>)}
      </div>
      {(!student.accountStatus || student.accountStatus === 'active') && student.enrollments.some(item => item.status === 'approved') && <div className="pbs-actions"><ShareAccessButton studentId={student.id} /></div>}
      {student.receipts.length > 0 && <ReceiptList receipts={student.receipts} onOpen={receipt => open({ kind: 'document', document: { kind: 'receipt', receipt } })} />}
    </div>
  </PortalDialog>;
}

export function AdminWorkspace({ account, onAccount, onSignOut }: {
  account: Account; onAccount: (account: Account) => void; onSignOut: () => void;
}) {
  const [page, setPage] = useState<Page>(() => {
    const query = new URLSearchParams(location.search);
    return query.has('integration') ? 'integrations' : initialWorkspacePage(groups.flatMap(group => group.pages.map(page => page.id)), 'overview');
  });
  const [dialog, setDialog] = useState<Dialog>();
  const [notice, setNotice] = useState('');
  const [liveCourse, setLiveCourse] = useState(''), [createLive, setCreateLive] = useState(false);
  const [leadRefreshKey, setLeadRefreshKey] = useState(0);
  const [certRefreshTick, setCertRefreshTick] = useState(0);
  const { data, error, refresh } = useApiResource<AdminWorkspaceData>('/admin/workspace');
  const academy = useApiResource<AdminAcademyData>('/admin/academy');
  async function refreshAll() { await Promise.all([refresh(), academy.refresh()]); }
  const close = () => setDialog(undefined);
  const show = (next: Dialog) => { setNotice(''); setDialog(next); };
  const showReceipt = (receipt: Receipt) => show({ kind: 'document', document: { kind: 'receipt', receipt } });
  async function saved(message = 'Changes saved.') {
    await refreshAll();
    close();
    setNotice(message);
  }
  async function enroll(result: CreatedStudent) {
    await refreshAll();
    if (result.access) {
      show({ kind: 'temp', access: result.access, delivery: result.delivery, receipt: result.receipt });
    } else if (result.receipt) showReceipt(result.receipt);
    else { close(); setNotice('Student enrolled.'); }
  }
  const [mailAudience,setMailAudience]=useState<'leads'|undefined>(),[resourceCourse,setResourceCourse]=useState('');
  function navigate(next: Page) {
    if (next !== 'sessions') { setLiveCourse(''); setCreateLive(false); }
    setPage(next);
    setNotice('');
    window.scrollTo({ top: 0, behavior: 'instant' });
    void refreshAll();
  }
  return <AdminUploadProvider onCompleted={refreshAll}>
    <WorkspaceChrome groups={groups} activePage={page} onNavigate={navigate} userName={account.name} workspaceLabel="Administration"
      notifications={<NotificationCenter onNavigate={target => { if (groups.some(group => group.pages.some(item => item.id === target))) navigate(target as Page); }} />}
      onHelp={() => show({ kind: 'help' })}
      searchActions={[
        { label: 'Add instructor / coordinator', icon: UserCog, run: () => navigate('staff') },
        { label: 'PBS AI Helpdesk & Gemini key', icon: Cloud, run: () => navigate('integrations') },
        { label: 'Always-On app notifications', icon: Smartphone, run: () => navigate('mobile-app') },
        { label: 'Activity, attendance & tickets', icon: LifeBuoy, run: () => navigate('activity-monitor') },
        { label: 'Past student feedback & Top 5', icon: MessageSquare, run: () => navigate('course-feedback') },
        { label: 'Create course', icon: Plus, run: () => show({ kind: 'course' }) },
        { label: 'Enroll student', icon: Users, run: () => data?.courses.length ? show({ kind: 'enroll' }) : navigate('courses') },
      ]}
      accountActions={[
        { label: 'Edit admin profile', icon: UserRound, run: () => show({ kind: 'profile' }) },
        { label: 'Change password', icon: KeyRound, run: () => show({ kind: 'password' }) },
        { label: 'Export records', icon: ArrowDownToLine, run: () => { window.location.href = '/api/admin/export'; } },
        { label: 'PBS support', icon: CircleHelp, run: () => show({ kind: 'help' }) },
        { label: 'Sign out', icon: LogOut, run: onSignOut },
      ]}>
      {notice && <p className="pbs-form-status pbs-notice" role="status">{notice}</p>}
      <FormError error={error || academy.error} />
      {!data && !error && <p className="pbs-muted" role="status">Loading records…</p>}
      {academy.data && !academy.data.payment.paymentUpiId && ['overview', 'students', 'courses', 'enrollments'].includes(page) && <div className="pbs-inset pbs-payment-setup pbs-section-top"><div><strong>Enable scan-to-pay & UPI app payments</strong><p className="pbs-muted">Add your verified business UPI ID and payee name. Students can apply while payment setup is pending.</p></div><Button onClick={() => show({ kind: 'payment-settings' })}>Set up student payments</Button></div>}
      {data && page === 'overview' && <AdminOverview data={data} academy={academy.data} navigate={navigate} onEnroll={() => data.courses.length ? show({ kind: 'enroll' }) : show({ kind: 'course' })} />}
      {page === 'staff' && <StaffManager />}
      {page === 'activity-monitor' && <AdminActivityMonitor />}
      {data && page === 'leads' && (
        <div className="pbs-live-stack">
          <LeadsAdmin
            key={leadRefreshKey}
            onCampaign={()=>{setMailAudience('leads');navigate('mail');}}
            onEnroll={lead=>show({kind:'enroll',courseId:lead.courseId,student:data.students.find(s=>s.email.toLowerCase()===lead.email.toLowerCase()),lead})}
          />
          <LeadDeletePanel onDeleted={() => { setLeadRefreshKey((k) => k + 1); void refreshAll(); }} />
        </div>
      )}
      {data && page === 'past-students' && <PastStudentsAdmin courses={data.courses} onChanged={refreshAll}/>}
      {data && page === 'resources' && <ResourceManager courses={data.courses} initialCourseId={resourceCourse}/>}
      {data && page === 'students' && <Roster data={data} open={show} onCreateCourse={() => show({ kind: 'course' })} />}
      {data && page === 'courses' && <CourseManager courses={data.courses} onResources={id=>{setResourceCourse(id);navigate('resources');}} open={show} onChanged={refreshAll} onSessions={(courseId, create) => { navigate('sessions'); setLiveCourse(courseId); setCreateLive(create); }} />}
      {data && page === 'sessions' && <LiveClassesAdmin courses={data.courses} initialCourseId={liveCourse} createOnOpen={createLive} onChanged={refreshAll} />}
      {data && page === 'curriculum' && <CurriculumAdmin courses={data.courses} onSaved={refreshAll} />}
      {data && page === 'offers' && <OffersAdmin courses={data.courses} students={data.students} />}
      {data && page === 'mail' && <MailCenter students={data.students} initialAudience={mailAudience} adminId={account.id} />}
      {data && page === 'batches' && <BatchStudio courses={data.courses} enrollments={data.enrollments} onChanged={refreshAll}/>}
      {data && page === 'notices' && <NoticesAdmin courses={data.courses}/>}
      {page === 'data-reset' && <DataReset onReset={refreshAll}/>}
      {page === 'branding' && <BrandingAdmin />}
      {page === 'mobile-app' && <div className="pbs-live-stack"><AlwaysOnNotificationsPanel admin /><MobileAppPage admin /></div>}
      {data && page === 'enrollments' && <EnrollmentList enrollments={data.enrollments} open={show} />}
      {data && page === 'payments' && <div className="pbs-live-stack">
        {academy.data && <PaymentLedger data={data} academy={academy.data} open={(kind, enrollment) => show({ kind, enrollment })} onSaved={refreshAll} />}
        <ReceiptList receipts={data.receipts} onOpen={showReceipt} />
      </div>}
      {data && academy.data && page === 'certificates' && <div className="pbs-live-stack">
        <SampleCertificateAdmin refreshTick={certRefreshTick} />
        <CertificateStudio courses={data.courses} records={academy.data.certificates} onSaved={async () => { await refreshAll(); setCertRefreshTick((n) => n + 1); }} />
      </div>}
      {page === 'course-feedback' && <div className="pbs-live-stack"><PastFeedbackAdmin /><AdminCourseFeedback /></div>}
      {data && page === 'integrations' && <div className="pbs-live-stack"><AdminHelpdeskAiSettings /><Integrations courses={data.courses} enrollments={data.enrollments} onSaved={refreshAll} /></div>}
      {academy.data && page === 'activity' && <ActivityLog events={academy.data.events} />}
      {data && page === 'projects' && <Panel title="Project submissions">
        {!data.assignments.length && <Empty title="No submissions yet">Student projects appear here for review.</Empty>}
        {data.assignments.map(assignment => <article className="pbs-record-row" key={assignment.id}>
          <div><h3>{assignment.studentName}</h3><p>{assignment.courseTitle}</p>
            <p className="pbs-muted">{dateLabel(assignment.submittedAt)} · {assignment.reviewedAt ? 'Reviewed' : 'Awaiting feedback'}</p>
            <ExternalLink href={assignment.url}>Open submission</ExternalLink>
          </div>
          <Button quiet onClick={() => show({ kind: 'feedback', assignment })}>{assignment.reviewedAt ? 'Edit feedback' : 'Add feedback'}</Button>
        </article>)}
      </Panel>}
      {data && page === 'placements' && <Panel title="Placement records">
        {!data.students.length && <Empty title="No placement records">Enroll a student to start tracking placement.</Empty>}
        {data.students.map(student => <article className="pbs-record-row" key={student.id}>
          <div><h3>{student.name}</h3><p className="pbs-muted">{student.placement?.targetRole || student.email}</p></div>
          <div className="pbs-actions"><Status value={student.placement?.status || 'Unassigned'} />
            <Button quiet onClick={() => show({ kind: 'placement', student })}>Update placement</Button></div>
        </article>)}
      </Panel>}
      {data && page === 'messages' && <MessagesPanel messages={data.messages} admin
        onReply={message => show({ kind: 'message', student: { id: message.studentId, name: message.studentName }, subject: `Re: ${message.subject}`.slice(0, 140) })} />}
    </WorkspaceChrome>

    {dialog && ['student-status', 'delete-student', 'archive-student', 'restore-student', 'pause-course', 'pause-enrollment'].includes(dialog.kind) && <AccessControlForm control={dialog as AccessControlDialog} onClose={close} onSaved={saved} />}
    {dialog?.kind === 'payment-settings' && academy.data && <PaymentSettingsForm payment={academy.data.payment} onClose={close} onSaved={() => saved('Student payment destination saved.')} />}
    {dialog?.kind === 'course' && <CourseForm course={dialog.course} onClose={close} onSaved={() => { navigate('courses'); return saved('Course saved.'); }} />}
    {dialog?.kind === 'duplicate-course' && <DuplicateCourseForm course={dialog.course} onClose={close} onSaved={() => saved('Course duplicated as Draft.')} />}
    {dialog?.kind === 'module' && <ModuleForm course={dialog.course} module={dialog.module} onClose={close} onSaved={() => saved(dialog.module ? 'Module updated.' : 'Module added.')} />}
    {dialog?.kind === 'delete-module' && <DeleteModuleForm course={dialog.course} module={dialog.module} onClose={close} onSaved={() => saved('Module and its video lessons deleted.')} />}
    {dialog?.kind === 'move-video' && <MoveVideoForm course={dialog.course} module={dialog.module} lesson={dialog.lesson} onClose={close} onSaved={() => saved('Video moved.')} />}
    {dialog?.kind === 'remove-video' && <RemoveVideoForm course={dialog.course} module={dialog.module} lesson={dialog.lesson} onClose={close} onSaved={() => saved('Video removed from the course.')} />}
    {dialog?.kind === 'video' && <VideoForm course={dialog.course} moduleId={dialog.moduleId} lesson={dialog.lesson} onClose={close} onSaved={() => saved(dialog.lesson ? 'Video lesson updated.' : 'Video lesson added.')} />}
    {dialog?.kind === 'link' && <CourseLinkForm course={dialog.course} kind={dialog.type} resource={dialog.resource} onClose={close} onSaved={() => saved(dialog.resource ? 'Course resource updated.' : 'Course materials saved.')} />}
    {dialog?.kind === 'delete-link' && <DeleteCourseLinkForm course={dialog.course} resource={dialog.resource} onClose={close} onSaved={() => saved('Course resource deleted.')} />}
    {dialog?.kind === 'assessment' && <AssessmentForm course={dialog.course} onClose={close} onSaved={() => saved('Assessment published.')} />}
    {dialog?.kind === 'preview' && <Classroom course={dialog.course} completed={new Set()} onClose={close} />}
    {dialog?.kind === 'enroll' && data && <EnrollStudentForm courses={data.courses} student={dialog.student} initialCourseId={dialog.courseId} prefill={dialog.lead} onExisting={enrollment => enrollment.status === 'pending' ? show({ kind: 'review', enrollment }) : show({ kind: 'record', student: data.students.find(item => item.id === enrollment.studentId)! })} onCreateCourse={() => show({ kind: 'course' })} onClose={close} onSaved={enroll} />}
    {dialog?.kind === 'record' && <StudentRecordPanel student={data?.students.find(item => item.id === dialog.student.id) || dialog.student} open={show} onClose={close} onSaved={refreshAll} />}
    {dialog?.kind === 'review' && <ReviewEnrollmentForm enrollment={dialog.enrollment} onClose={close} onSaved={async result => {
      await saved('Enrollment reviewed.'); if (result.access) show({ kind: 'temp', access: result.access, delivery: result.delivery, receipt: result.receipt }); else if (result.receipt) showReceipt(result.receipt);
    }} />}
    {dialog?.kind === 'payment' && <RecordPaymentForm enrollment={dialog.enrollment} onClose={close} onSaved={async receipt => {
      await refreshAll(); showReceipt(receipt);
    }} />}
    {dialog?.kind === 'edit-fee' && <EditAgreedFeeForm enrollment={dialog.enrollment} onClose={close} onSaved={() => saved('Agreed fee updated.')} />}
    {dialog?.kind === 'reject-payment' && <DialogForm title="Decline payment reference" detail={dialog.enrollment.reference}
      onClose={close} submit="Decline reference" onSubmit={async form => {
        await send(`/admin/enrollments/${dialog.enrollment.id}/reject-payment`, { notes: value(form, 'notes') });
        await saved('Payment reference declined.');
      }}>
      <Field label="Reason"><textarea name="notes" maxLength={1000} rows={3} required /></Field>
    </DialogForm>}
    {dialog?.kind === 'reset' && <DialogForm title="Reset student password" detail={dialog.student.email} onClose={close}
      submit="Generate temporary password" onSubmit={async () => {
        const result = await send<{ temporaryPassword: string; access: AccessPackage; delivery?: AccessDelivery }>(`/admin/students/${dialog.student.id}/reset-password`);
        show({ kind: 'temp', access: result.access, delivery: result.delivery });
      }}><p className="pbs-muted">The student will be signed out and will need the new temporary password.</p></DialogForm>}
    {dialog?.kind === 'edit-student' && <DialogForm title="Edit student record" submit="Save record" onClose={close}
      onSubmit={async form => {
        await send(`/admin/students/${dialog.student.id}`, {
          name: value(form, 'name'), email: value(form, 'email'), phone: value(form, 'phone'), rollNumber: value(form, 'roll'),
        }, 'PATCH');
        await saved('Student record saved.');
      }}>
      <Input label="Full name" name="name" defaultValue={dialog.student.name} maxLength={120} required />
      <Input label="Student email" name="email" type="email" defaultValue={dialog.student.email} required />
      <Input label="Phone" name="phone" type="tel" defaultValue={dialog.student.phone} />
      <Input label="Roll number" name="roll" defaultValue={dialog.student.rollNumber} required />
    </DialogForm>}
    {dialog?.kind === 'placement' && <DialogForm title="Placement record" detail={dialog.student.name} submit="Save placement" onClose={close}
      onSubmit={async form => {
        await send(`/admin/students/${dialog.student.id}/placement`, { status: value(form, 'status'), targetRole: value(form, 'role'), notes: value(form, 'notes') }, 'PATCH');
        await saved('Placement record saved.');
      }}>
      <Field label="Placement status"><select name="status" defaultValue={dialog.student.placement?.status || 'In training'}>
        <option>In training</option><option>Ready for interviews</option><option>Interviewing</option><option>Placed</option>
      </select></Field>
      <Input label="Target role" name="role" defaultValue={dialog.student.placement?.targetRole} />
      <Field label="Notes"><textarea name="notes" maxLength={2000} rows={4} defaultValue={dialog.student.placement?.notes} /></Field>
    </DialogForm>}
    {dialog?.kind === 'feedback' && <DialogForm title="Project feedback" detail={dialog.assignment.courseTitle} submit="Publish feedback" onClose={close}
      onSubmit={async form => {
        await send(`/admin/assignments/${dialog.assignment.id}`, { feedback: value(form, 'feedback') }, 'PATCH');
        await saved('Feedback published.');
      }}>
      <ExternalLink href={dialog.assignment.url}>Open student submission</ExternalLink>
      {dialog.assignment.note && <p className="pbs-muted pbs-pre-wrap">{dialog.assignment.note}</p>}
      <Field label="Feedback"><textarea name="feedback" maxLength={4000} rows={5} defaultValue={dialog.assignment.feedback} required /></Field>
    </DialogForm>}
    {dialog?.kind === 'message' && <MessageForm student={dialog.student} initialSubject={dialog.subject} onClose={close} onSaved={() => saved('Message sent.')} />}
    {dialog?.kind === 'temp' && <TemporaryAccess access={dialog.access} delivery={dialog.delivery} receipt={dialog.receipt} onClose={close} onReceipt={showReceipt} />}
    {dialog?.kind === 'document' && <DocumentDialog document={dialog.document} onClose={close} />}
    {dialog?.kind === 'profile' && <AdminProfileForm account={account} onClose={close} onSaved={updated => { onAccount(updated); close(); setNotice('Admin profile updated.'); }} />}
    {dialog?.kind === 'password' && <PasswordForm account={account} onClose={close} onSaved={updated => { onAccount(updated); close(); setNotice('Password changed.'); }} />}
    {dialog?.kind === 'help' && <HelpDialog onClose={close} />}
  </AdminUploadProvider>;
}
