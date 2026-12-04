import { useEffect } from 'react';
import { BrochureButton } from './Brochure';
import { CourseBatchesInfo } from './Batches';
import { PublicCourseReviews } from './LearnerVoices';
import { PbsValueShowcase } from './ValueShowcase';
import { BookOpen, Check, CheckCircle2, Clock, Layers, ShieldCheck, Users } from 'lucide-react';
import type { CourseSummary } from './types';
import type { CourseOutline } from './experience-types';
import { resolveCourseCover } from './course-covers';
import { Button, FormError, money, useApiResource } from './ui';

export function CourseInformation({ courseId, onApply }: { courseId: string; onApply: (course: CourseSummary) => void }) {
  const { data, error, refresh } = useApiResource<CourseOutline>(`/catalog/${encodeURIComponent(courseId)}`);
  useEffect(() => { const update = () => { if (document.visibilityState === 'visible') void refresh(); }; const timer = setInterval(update, 60_000); return () => clearInterval(timer); }, [refresh]);
  return <><FormError error={error} />{!data && !error && <div className="pbs-catalog-loading" role="status">Loading course information…</div>}{data && <div className="pbs-course-information">
    <div className="pbs-course-detail-main"><p className="pbs-course-category">{data.category}</p><h1>{data.title}</h1><p className="pbs-course-lead">{data.description}</p><div className="pbs-course-detail-facts">{data.page.level && <span><Layers size={17} />{data.page.level}</span>}{data.page.duration && <span><Clock size={17} />{data.page.duration}</span>}<span><BookOpen size={17} />{data.modules.length} modules</span><span><Users size={17} />{data.approvedEnrollments || 0} approved enrollments</span></div>
      <PbsValueShowcase compact />
      {data.page.outcomes.length > 0 && <section className="pbs-detail-section"><h2>What you will learn</h2><ul className="pbs-learning-outcomes">{data.page.outcomes.map(outcome => <li key={outcome}><Check size={17} /><span>{outcome}</span></li>)}</ul></section>}
      <CourseBatchesInfo courseId={courseId}/><section className="pbs-detail-section"><h2>Course curriculum</h2>{!data.modules.length && <p className="pbs-muted">PBS is preparing the detailed curriculum.</p>}{data.modules.map((module, index) => <details className="pbs-curriculum-module" key={module.id} open={index === 0}><summary><span className="pbs-curriculum-number">{String(index + 1).padStart(2, '0')}</span><strong>{module.title}</strong><span>{module.lessons.length ? `${module.lessons.length} lessons` : 'Outline'}</span></summary><div><p>{module.summary}</p>{module.objectives.length > 0 && <ul>{module.objectives.map(item => <li key={item}>{item}</li>)}</ul>}{module.lessons.map((lesson, i) => <p className="pbs-public-lesson" key={i}><BookOpen size={15} />{lesson.title}<small>{lesson.duration}</small></p>)}</div></details>)}<p className="pbs-muted pbs-small">Videos appear in your classroom as PBS publishes them. An outline does not indicate that a recording is already available.</p></section>
      {data.page.audience && <section className="pbs-detail-section"><h2>Who this course is for</h2><p>{data.page.audience}</p></section>}
      {data.page.requirements.length > 0 && <section className="pbs-detail-section"><h2>Before you begin</h2><ul>{data.page.requirements.map(item => <li key={item}>{item}</li>)}</ul></section>}
      {data.community?.placementAssistance && <section className="pbs-detail-section pbs-placement-support"><h2>Placement assistance</h2><p>{data.community.placementNote}</p></section>}<PublicCourseReviews feedback={data.feedback} />
    </div>
    <aside className="pbs-course-apply-card"><img src={resolveCourseCover(data)} alt={`${data.title} course artwork`} /><div>{data.price.discount > 0 && <p className="pbs-course-offer"><CheckCircle2 size={16} />{data.price.promotionTitle} · {data.price.percent}% off</p>}<div className="pbs-course-detail-price"><strong>{money(data.price.total)}</strong>{data.price.discount > 0 && <del>{money(data.fee)}</del>}</div><p className="pbs-muted">{data.price.discount > 0 ? `You save ${money(data.price.discount)}` : 'Course fee in INR'}</p><Button disabled={data.paused} onClick={() => onApply({ ...data, published: true })}>{data.paused ? 'Enrollment paused' : 'Apply for this course'}</Button><BrochureButton courseId={data.id} title={data.title}/>{data.paused && <p className="pbs-muted" role="status">{data.pauseReason || 'PBS has temporarily paused this course. Check back for updates.'}</p>}<p className="pbs-muted pbs-small">Your application and any payment reference are reviewed by PBS before access is approved.</p><ul className="pbs-course-inclusions"><li><ShieldCheck size={17} />Personal student workspace</li><li><Users size={17} />Course discussions and instructor feedback</li><li><Layers size={17} />Certificate after lessons and assessment</li>{data.community?.placementAssistance && <li><Users size={17} />Placement assistance</li>}</ul>{data.schedule && <p className="pbs-muted">{data.schedule}</p>}</div></aside>
  </div>}</>;
}
