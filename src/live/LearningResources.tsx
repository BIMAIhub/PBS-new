import { useEffect,useRef,useState } from 'react';
import { Download,ExternalLink as ExternalIcon,File,Plus,Upload } from 'lucide-react';
import type { Course } from './types';
import type { LearningResource } from './education-types';
import { messageFrom,send } from './api';
import { uploadDriveChunks,safeUploadText } from './upload-transport';
import { Button,DialogForm,Empty,Field,FormError,Input,Panel,Status,useApiResource,value } from './ui';

export type ScopeChoice={scope:'course'|'module'|'lesson';moduleId:string;lessonId:string};
export function ScopeFields({course,choice,onChange}:{course:Course;choice:ScopeChoice;onChange:(c:ScopeChoice)=>void}) {
  return <><Field label="Applies to"><select value={choice.scope} onChange={e=>onChange({scope:e.target.value as ScopeChoice['scope'],moduleId:'',lessonId:''})}><option value="course">Entire course</option><option value="module">One module</option><option value="lesson">One video</option></select></Field>{choice.scope!=='course'&&<Field label="Module"><select required value={choice.moduleId} onChange={e=>onChange({...choice,moduleId:e.target.value,lessonId:''})}><option value="">Choose module</option>{course.modules.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></Field>}{choice.scope==='lesson'&&<Field label="Video"><select required value={choice.lessonId} onChange={e=>onChange({...choice,lessonId:e.target.value})}><option value="">Choose video</option>{course.modules.find(m=>m.id===choice.moduleId)?.lessons.map(l=><option key={l.id} value={l.id}>{l.title}</option>)}</select></Field>}</>;
}
export function LearningFileUpload({courseId,kind='resource',onReady,onBusy}:{courseId:string;kind?:'resource'|'certificate';onReady:(f:{id:string;filename:string;size:number})=>void;onBusy?:(v:boolean)=>void}) {
  const [busy,setBusy]=useState(false),[progress,setProgress]=useState(0),[status,setStatus]=useState(''),[error,setError]=useState(''),abort=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>abort.current?.abort(),[]);
  async function upload(file:File){
    if(busy)return;setBusy(true);onBusy?.(true);setProgress(0);setError('');setStatus('Preparing OneDrive destination…');const controller=new AbortController();abort.current=controller;
    try{
      const session=await send<{uploadId:string;url:string;chunkSize:number}>('/admin/learning-files/upload',{courseId,kind,filename:file.name,size:file.size,contentType:file.type});
      const itemId=await uploadDriveChunks({url:session.url,file,chunkSize:session.chunkSize,signal:controller.signal,progress:n=>{setProgress(Math.round(n/file.size*100));setStatus('Uploading to OneDrive…');},event:message=>setStatus(safeUploadText(message))});
      setStatus('Verifying stored file…');const result=await send<{id:string;filename:string;size:number}>(`/admin/learning-files/${session.uploadId}/complete`,{itemId});onReady(result);setProgress(100);setStatus(`Stored in OneDrive: ${result.filename}`);
    }catch(e){setError(safeUploadText(messageFrom(e)));setStatus('Upload stopped. Select the file again to retry.');}finally{setBusy(false);onBusy?.(false);}
  }
  return <div className="pbs-inset"><Field label={kind==='certificate'?'Original certificate PDF (optional)':'Upload a practice file to OneDrive'}><input type="file" disabled={busy||!courseId} accept={kind==='certificate'?'.pdf':'.pdf,.zip,.rvt,.rfa,.dwg,.dxf,.ifc,.nwd,.nwc,.png,.jpg,.jpeg,.docx,.xlsx,.pptx,.txt,.csv'} onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value='';}}/></Field>{status&&<><p className="pbs-muted" role="status">{status}</p><progress max={100} value={progress} aria-label="File upload progress"/></>}{busy&&<Button quiet onClick={()=>abort.current?.abort()}>Cancel upload</Button>}<FormError error={error}/></div>;
}
export function ResourceLinks({resources}:{resources:LearningResource[]}) {
  return <div className="pbs-resource-list">{resources.map(r=><article className="pbs-record-row" key={r.id}><div><h3><File size={16}/>{r.title}</h3><p className="pbs-muted">{r.description}</p><small>{r.scope==='course'?'Course':r.moduleTitle}{r.lessonTitle?` / ${r.lessonTitle}`:''}{r.size?` · ${(r.size/1048576).toFixed(1)} MB`:''}</small></div><a className="pbs-button pbs-button-outline" href={r.downloadUrl} target="_blank" rel="noopener noreferrer"><Download size={16}/>Download</a></article>)}</div>;
}
export function ResourceLibrary({courseId,lessonId,moduleId,compact=false,extraLinks}:{courseId?:string;lessonId?:string;moduleId?:string;compact?:boolean;extraLinks?:{id:string;title:string;url:string}[]}) {
  const resource=useApiResource<{resources:LearningResource[]}>(`/student/learning-resources${courseId?`?courseId=${encodeURIComponent(courseId)}`:''}`);
  const rows=resource.data?.resources.filter(r=>!lessonId||r.scope==='course'||r.scope==='module'&&r.moduleId===moduleId||r.lessonId===lessonId)||[];
  const links=extraLinks||[];
  if (compact) {
    if (!rows.length && !links.length) return resource.error ? <FormError error={resource.error}/> : null;
    return <div className="pbs-compact-resources" aria-label="Lesson practice files">
      <span className="pbs-compact-resources-label"><File size={13}/> Resources</span>
      <div className="pbs-compact-resources-list">
        {rows.map(r=><span className="pbs-compact-resource-chip" key={r.id} title={[r.title,r.description].filter(Boolean).join(' — ')}>
          <span className="pbs-compact-resource-name">{r.title}</span>
          {r.size>0&&<span className="pbs-compact-resource-size">{(r.size/1048576).toFixed(1)} MB</span>}
          <a className="pbs-compact-download-btn" href={r.downloadUrl} target="_blank" rel="noopener noreferrer"><Download size={12}/>Download</a>
        </span>)}
        {links.map(link=><span className="pbs-compact-resource-chip" key={`link-${link.id}`} title={link.title}>
          <span className="pbs-compact-resource-name">{link.title}</span>
          <a className="pbs-compact-download-btn" href={link.url} target="_blank" rel="noopener noreferrer"><ExternalIcon size={12}/>Open</a>
        </span>)}
      </div>
    </div>;
  }
  return <Panel title={lessonId?'Lesson practice files':'Practice files & downloads'}><FormError error={resource.error}/>{rows.length?<ResourceLinks resources={rows}/>:<p className="pbs-muted">{resource.data?'No downloadable practice files are available here yet.':'Loading practice files…'}</p>}</Panel>;
}
export function ResourcePicker({courseId,selected,onChange}:{courseId:string;selected:string[];onChange:(ids:string[])=>void}) {
  const resource=useApiResource<{resources:LearningResource[]}>(`/admin/learning-resources?courseId=${encodeURIComponent(courseId)}`);
  return <fieldset className="pbs-inset"><legend>Attach question papers, PDFs or sample models</legend><FormError error={resource.error}/>{!resource.data?.resources.length&&<p className="pbs-muted">Add files in Practice resources, then attach them here.</p>}{resource.data?.resources.map(r=><label className="pbs-check" key={r.id}><input type="checkbox" checked={selected.includes(r.id)} onChange={e=>onChange(e.target.checked?[...selected,r.id]:selected.filter(id=>id!==r.id))}/>{r.title} · {r.scope}{!r.published?' (draft)':''}</label>)}</fieldset>;
}
export function ResourceManager({courses,initialCourseId}:{courses:Course[];initialCourseId?:string}) {
  const data=useApiResource<{resources:LearningResource[]}>('/admin/learning-resources'),[editing,setEditing]=useState<LearningResource|'new'>(),[courseId,setCourseId]=useState(initialCourseId||courses[0]?.id||''),[error,setError]=useState('');
  return <div className="pbs-live-stack"><Panel title="Practice resources" action={<Button disabled={!courses.length} onClick={()=>setEditing('new')}><Plus size={17}/>Add resource</Button>}><p className="pbs-muted">Downloadable models, PDFs and question papers at course, module or video level. Module and video release rules also protect their practice files.</p><FormError error={data.error||error}/>{!data.data?.resources.length&&<Empty title="Add your first practice file">Paste a OneDrive, Google Drive or direct HTTPS file link. Lesson video protection stays separate.</Empty>}{data.data?.resources.map(r=><article className="pbs-record-row" key={r.id}><div><h3>{r.title}</h3><p className="pbs-muted">{r.courseTitle} · {r.scope} · {r.moduleTitle||''} {r.lessonTitle||''}</p></div><Status value={r.published?'Published':'Draft'}/><Button quiet onClick={()=>{setCourseId(r.courseId);setEditing(r);}}>Edit</Button><Button quiet onClick={async()=>{if(!window.confirm(`Remove “${r.title}” from the portal?`))return;try{await send(`/admin/learning-resources/${r.id}`,{revision:r.revision},'DELETE');await data.refresh();}catch(e){setError(messageFrom(e));}}}>Remove</Button></article>)}</Panel>{editing&&<ResourceForm courses={courses} initialCourseId={courseId} resource={editing==='new'?undefined:editing} onClose={()=>setEditing(undefined)} onSaved={async()=>{await data.refresh();setEditing(undefined);}}/>}</div>;
}
function ResourceForm({courses,initialCourseId,resource,onClose,onSaved}:{courses:Course[];initialCourseId:string;resource?:LearningResource;onClose:()=>void;onSaved:()=>Promise<void>}) {
  const [courseId,setCourseId]=useState(initialCourseId),[choice,setChoice]=useState<ScopeChoice>({scope:resource?.scope||'course',moduleId:resource?.moduleId||'',lessonId:resource?.lessonId||''}),[file,setFile]=useState<{id:string;filename:string}|undefined>(resource?.fileId?{id:resource.fileId,filename:resource.filename}:undefined);
  const course=courses.find(c=>c.id===courseId);
  return <DialogForm title={resource?'Edit practice resource':'Add practice resource'} submit="Save resource" wide onClose={onClose} onSubmit={async form=>{await send('/admin/learning-resources',{id:resource?.id,revision:resource?.revision,courseId,...choice,title:value(form,'title'),description:value(form,'description'),kind:value(form,'kind'),fileId:file?.id||'',url:file?'':value(form,'url'),published:form.has('published')});await onSaved();}}>
    <Field label="Course"><select value={courseId} disabled={Boolean(resource)} onChange={e=>{setCourseId(e.target.value);setChoice({scope:'course',moduleId:'',lessonId:''});setFile(undefined);}}>{courses.map(c=><option value={c.id} key={c.id}>{c.title}</option>)}</select></Field>{course&&<ScopeFields course={course} choice={choice} onChange={setChoice}/>}
    <Input label="Resource title" name="title" defaultValue={resource?.title} maxLength={180} required/><Field label="Description"><textarea name="description" defaultValue={resource?.description} maxLength={2500} rows={3}/></Field><Field label="File type"><select name="kind" defaultValue={resource?.kind||'model'}><option value="model">Practice model / ZIP</option><option value="document">PDF / question paper</option><option value="reference">Reference material</option></select></Field>
    {file?<p className="pbs-form-status"><Upload size={17}/>{file.filename} <Button quiet onClick={()=>setFile(undefined)}>Replace with a link</Button></p>:<Input label="Resource HTTPS link" name="url" type="url" defaultValue={resource?.url} required note="Paste a OneDrive, Google Drive or direct file link (PDF, ZIP, Revit model, spreadsheet or document)."/>}
    <label className="pbs-check"><input name="published" type="checkbox" defaultChecked={resource?.published}/>Publish for enrolled students when its module or video is unlocked</label>
  </DialogForm>;
}
