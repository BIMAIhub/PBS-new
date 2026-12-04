import { drawPdfBrand,fitPdfImage } from './pdf-image.js';
import { installPdfFonts } from './pdf-fonts.js';
import type { CourseBrochure } from './education-types.js';
import type { DocumentStamp } from './document-types.js';
import { drawPdfStamp } from './pdf-stamp.js';

const HIRING_FIRMS = [
  { name: 'DAR', sub: 'Dar Al-Handasah' },
  { name: 'WSP', sub: 'Global Engineering' },
  { name: 'AECOM', sub: 'Infrastructure & BIM' },
  { name: 'JACOBS', sub: 'Digital Delivery' },
  { name: 'RAMBOLL', sub: 'Buildings & Design' },
  { name: 'ATKINSREALIS', sub: 'Project Advisory' },
  { name: 'MOTT MACDONALD', sub: 'Advisory & Design' },
  { name: 'L&T', sub: 'Construction & EPC' },
  { name: 'ARUP', sub: 'Sustainable Design' },
  { name: 'SHAPOORJI', sub: 'Engineering & Infra' },
];

export async function buildBrochurePdf(course:CourseBrochure,origin:string,stamp:DocumentStamp,logo?:string) {
  const {jsPDF}=await import('jspdf'),pdf=new jsPDF({unit:'mm',format:'a4',orientation:'portrait',compress:true,putOnlyUsedFonts:true});
  await installPdfFonts(pdf);
  const brand=course.brand,navy='#0A1D30',navyMid='#102E4C',paper='#F4F7FA',cream='#EFE7D5',blue=brand.primaryColor||'#176BB7',gold=brand.accentColor||'#D4A94D',margin=18,width=174,bottom=248;
  const url=`${origin}/courses/${encodeURIComponent(course.id)}`,lessonCount=course.modules.reduce((sum,module)=>sum+module.lessons.length,0);
  const recipient=course.recipient;
  let y=0;

  const clean=(value:string)=>value.replace(/₹/g,'INR ').replace(/[–—•]/g,'-');
  const date=(value:string)=>new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeZone:'Asia/Kolkata'}).format(new Date(value));
  const amount=(value:number)=>`INR ${(value/100).toLocaleString('en-IN',{maximumFractionDigits:2})}`;
  const isHex=(v:string)=>/^#[0-9a-f]{6}$/i.test(v);
  function fill(hex:string){const c=isHex(hex)?hex:'#0A1D30';pdf.setFillColor(Number.parseInt(c.slice(1,3),16),Number.parseInt(c.slice(3,5),16),Number.parseInt(c.slice(5,7),16));}
  function stroke(hex:string){const c=isHex(hex)?hex:'#D4A94D';pdf.setDrawColor(Number.parseInt(c.slice(1,3),16),Number.parseInt(c.slice(3,5),16),Number.parseInt(c.slice(5,7),16));}

  function label(value:string,x:number,at:number,size:number,color:string,bold=false,align:'left'|'center'|'right'='left'){
    pdf.setFont('helvetica',bold?'bold':'normal');pdf.setFontSize(size);pdf.setTextColor(color);
    pdf.text(clean(value),x,at,{align});
  }
  function fitted(value:string,x:number,top:number,w:number,h:number,size:number,color:string,bold=false){
    pdf.setFont('helvetica',bold?'bold':'normal');pdf.setTextColor(color);let lines:string[]=[];
    do{pdf.setFontSize(size);lines=pdf.splitTextToSize(clean(value),w);if(lines.length*size*.35278*1.2<=h)break;size-=.5;}while(size>6);
    pdf.text(lines,x,top+size*.35278,{lineHeightFactor:1.2});
  }
  function base(){fill(paper);pdf.rect(0,0,210,297,'F');fill(blue);pdf.rect(0,0,4.5,297,'F');fill(gold);pdf.rect(4.5,0,1,297,'F');}
  function header(){
    base();fill(navy);pdf.rect(5.5,0,204.5,34,'F');drawPdfBrand(pdf,margin,6,24,21,logo);
    fitted(brand.academyName,48,8,144,9,11.5,paper,true);
    fitted(recipient?`${course.title}  |  For ${recipient.name}`:course.title,48,20,144,9,8,'#C7D8E8');
    stroke(gold);pdf.setLineWidth(.7);pdf.line(margin,34,margin+28,34);y=46;
  }
  function cover(){
    base();
    fill(navy);pdf.rect(5.5,0,204.5,112,'F');
    fill(navyMid);pdf.rect(128,0,82,112,'F');
    stroke(gold);pdf.setLineWidth(.4);pdf.line(128,0,128,112);

    drawPdfBrand(pdf,margin,10,24,22,logo);
    fitted(brand.academyName,46,12,80,9,12,paper,true);
    fitted(brand.tagline||'Practical BIM learning',46,24,80,8,7.5,'#C7D8E8');

    label(course.category||'Professional BIM Program',margin,43,8.5,gold,true);
    fitted(course.title,margin,49,108,42,22,paper,true);
    label(`${course.modules.length} modules  |  ${lessonCount} lessons`,margin,101,8.5,'#C7D8E8');

    // Right cover pillar: Welcome Kit INR 2,000 highlight
    label('FREE WELCOME KIT',135,16,7.5,gold,true);
    label('WORTH INR 2,000',135,25,13,paper,true);
    label('INCLUDED FREE',135,33,7.5,gold,true);
    const perks=['BIM templates & families','Practice datasets & sheets','Career & interview checklist','Verified credential path'];
    perks.forEach((p,idx)=>{label(`+ ${p}`,135,44+idx*8,7.2,'#E3ECF5');});
    fill(blue);pdf.roundedRect(135,81,66,18,2,2,'F');
    label('Pocket-Friendly Fee',140,89,8,paper,true);
    label('vs. INR 2.5L+ programs',140,95,6.8,'#D8E9F8');

    y=120;
    if(recipient){
      fill(cream);pdf.roundedRect(margin,y,width,22,2,2,'F');
      fill(gold);pdf.rect(margin,y,2,22,'F');
      label('PREPARED EXCLUSIVELY FOR',margin+6,y+6,7,'#5A4A24',true);
      label(recipient.name,margin+6,y+13,11.5,navy,true);
      const meta=[recipient.email,recipient.phone,recipient.qualification].filter(Boolean).join('  |  ');
      if(meta)label(meta,margin+6,y+19,7.5,'#304D63');
      const stampText=recipient.requestedAt?`Issued ${date(recipient.requestedAt)}`:'Personalized copy';
      label(stampText,margin+width-4,y+13,7.5,'#536A7B',false,'right');
      y+=27;
    }

    // 4-card outcome strip
    const cards=[
      {num:'50+',title:'Students Placed',sub:'DAR, WSP, AECOM & more'},
      {num:'15+ Yrs',title:'Live Mentors',sub:'Real industry experience'},
      {num:'INR 2,000',title:'Welcome Kit Free',sub:'Included with enrollment'},
      {num:'Pocket Fee',title:'High Value ROI',sub:'Fraction of market fees'},
    ];
    const gap=3.33,cardW=(width-gap*3)/4,cardH=26;
    cards.forEach((c,i)=>{
      const x=margin+i*(cardW+gap);
      fill(i===2?cream:'#E6EDF3');pdf.roundedRect(x,y,cardW,cardH,2,2,'F');
      stroke(i===1||i===2?gold:blue);pdf.setLineWidth(.5);pdf.line(x,y,x+cardW,y);
      label(c.num,x+cardW/2,y+9,11.5,i===2?navy:blue,true,'center');
      label(c.title,x+cardW/2,y+15.5,7.5,navy,true,'center');
      label(c.sub,x+cardW/2,y+21,6.3,'#536A7B',false,'center');
    });
    y+=cardH+6;
  }
  function ensure(height:number){if(y+height>bottom){pdf.addPage();header();}}
  function write(value:string,size=10,bold=false,color='#304D63',indent=0){
    if(!value)return;pdf.setFont('helvetica',bold?'bold':'normal');pdf.setFontSize(size);
    const lines=pdf.splitTextToSize(clean(value),width-indent) as string[],leading=size*.35278*1.35;
    for(const line of lines){ensure(leading);label(line,margin+indent,y,size,color,bold);y+=leading;}y+=3;
  }
  function section(value:string){ensure(26);y+=6;stroke(gold);pdf.setLineWidth(.7);pdf.line(margin,y-6,margin+11,y-6);write(value,14,true,blue);y+=1;}
  function facts(){
    const entries=[['Level',course.page.level||'Foundation to Pro'],['Format & Pace',course.page.duration||course.schedule||'Practical & guided'],['Curriculum',`${course.modules.length} modules  |  ${lessonCount} lessons`]];
    pdf.setFont('helvetica','bold');pdf.setFontSize(9);const cell=width/3,lines=entries.map(([,v])=>pdf.splitTextToSize(clean(v),cell-8) as string[]),height=Math.max(...lines.map(v=>v.length))*4+14;
    ensure(height+4);fill('#E6EDF3');pdf.roundedRect(margin,y-3,width,height,2,2,'F');
    entries.forEach(([name],index)=>{const x=margin+index*cell+4;label(name,x,y+2.5,7,'#536A7B');lines[index].forEach((line,n)=>label(line,x,y+9.5+n*4,8.8,navy,true));});y+=height+5;
  }
  function fee(){
    const hasDiscount=Boolean(course.price.discount);
    const offer=hasDiscount?`Regular fee ${amount(course.fee)}  |  ${course.price.promotionTitle}  |  Save ${amount(course.price.discount)}`:'Pocket-friendly fee designed for students & working engineers + FREE Welcome Kit worth INR 2,000.';
    const lines=pdf.splitTextToSize(clean(offer),width-14) as string[],height=33+lines.length*3.6;
    ensure(height+6);fill(cream);pdf.roundedRect(margin,y-3,width,height,2,2,'F');fill(gold);pdf.rect(margin,y-3,2,height,'F');
    label('POCKET-FRIENDLY COURSE FEE  (INCLUDES FREE WELCOME KIT WORTH INR 2,000)',margin+6,y+3.5,7.2,'#5A4A24',true);
    label(amount(course.price.total),margin+6,y+16.5,20,blue,true);
    label('vs. INR 2,50,000+ typical programs',margin+width-6,y+14,8,'#536A7B',true,'right');
    lines.forEach((line,i)=>label(line,margin+6,y+24.5+i*3.6,7.8,'#304D63'));y+=height+7;
  }
  function hiringAndMentorsSection(){
    section('50+ Students Placed, 15+ Yrs Mentors & Welcome Kit');
    write('Guided by 15+ years experienced industry professionals with live industrial project delivery, practical BIM workflows, and a pocket-friendly fee structure compared to expensive market bootcamps.',9.5);

    // 10 Company Logo Badges (2 rows x 5 cols)
    const cols=5,cGap=3,cW=(width-cGap*(cols-1))/cols,cH=15;
    ensure(cH*2+cGap+10);
    HIRING_FIRMS.forEach((firm,idx)=>{
      const col=idx%cols,row=Math.floor(idx/cols),x=margin+col*(cW+cGap),ry=y+row*(cH+cGap);
      fill(idx%2===0?navy:navyMid);pdf.roundedRect(x,ry,cW,cH,1.8,1.8,'F');
      stroke(gold);pdf.setLineWidth(.35);pdf.roundedRect(x,ry,cW,cH,1.8,1.8,'S');
      label(firm.name,x+cW/2,ry+6.8,7.8,gold,true,'center');
      label(firm.sub,x+cW/2,ry+12,5.6,'#D8E6F3',false,'center');
    });
    y+=cH*2+cGap+6;

    // Welcome Kit & Value box
    ensure(28);
    fill('#E6EDF3');pdf.roundedRect(margin,y,width,24,2,2,'F');fill(blue);pdf.rect(margin,y,2,24,'F');
    label('Welcome Kit Offer — Worth INR 2,000 (Free with Enrollment)',margin+6,y+6,8.5,navy,true);
    label('Includes curated practice files, standard templates, project guides & career roadmap at a pocket-friendly fee.',margin+6,y+12.5,8,'#304D63');
    label('Mentors bring 15+ years of real-world AEC delivery experience across buildings, infrastructure & coordination.',margin+6,y+18.5,8,'#304D63');
    y+=29;
  }

  cover();facts();fee();hiringAndMentorsSection();
  section('Course overview');write(course.description,10);
  section('Your learning plan');if(course.page.audience)write(course.page.audience,10);
  for(const item of course.page.outcomes)write(`- ${item}`,10,false,'#304D63',2);
  if(course.instructor)write(`Mentor / Instructor: ${course.instructor}`,9,true,blue);
  if(course.batches.length){section('Upcoming batches');for(const batch of course.batches){ensure(24);write(batch.name,11,true,blue);write(`Starts ${date(batch.startsAt)} | Apply by ${date(batch.deadline)}\n${batch.seatsLeft} places available at the time of this request.`,9);}}
  if(course.page.requirements.length){section('Before you begin');for(const item of course.page.requirements)write(`- ${item}`,9,false,'#304D63',2);}
  section('Course curriculum');
  for(const [index,module] of course.modules.entries()){
    ensure(34);write(`${String(index+1).padStart(2,'0')}  ${module.title}`,12,true,blue);
    if(module.summary)write(module.summary,10);for(const item of module.objectives)write(`- ${item}`,9,false,'#304D63',2);
    for(const [n,lesson] of module.lessons.entries())write(`${String(n+1).padStart(2,'0')}  ${lesson.title}${lesson.duration?` (${lesson.duration})`:''}`,9,false,'#304D63',4);
    y+=2;
  }
  section('Start your learning with PBS');
  write(`This brochure${recipient?` for ${recipient.name}`:''} includes our Welcome Kit offer worth INR 2,000 and pocket-friendly fee structure. Open the course page to check current batches and apply.`,9.5);
  write(`Questions? ${brand.supportEmail}`,10,true,blue);
  write('Fees, offers and seat availability reflect the brochure request date. Published lessons and live-session schedules appear in the student workspace.',8);
  const qr=await(await import('qrcode')).toDataURL(url,{margin:1,width:180,errorCorrectionLevel:'M'}),pages=pdf.getNumberOfPages();
  for(let i=1;i<=pages;i++){
    pdf.setPage(i);drawPdfStamp(pdf,stamp,177,268,12.5);
    if(i===pages){fitPdfImage(pdf,qr,margin,258,18,18);pdf.link(margin,258,18,18,{url});label('Explore this course',margin+24,264,9,blue,true);label('Scan or tap to view current details',margin+24,271,7,'#536A7B');pdf.link(margin+24,259,99,16,{url});}
    else{label('50+ Placed  |  15+ Yrs Mentors',margin,265,8,navy,true);label('Pocket-Friendly Fee + INR 2,000 Welcome Kit',margin,271,7,'#536A7B');}
    stroke(gold);pdf.setLineWidth(.3);pdf.line(margin,284,192,284);
    label(recipient?`${brand.supportEmail}  |  For ${recipient.name}`:brand.supportEmail,margin,290,7,'#536A7B');
    label(`${i} / ${pages}`,182,290,7,'#536A7B');
  }
  pdf.setProperties({title:`${course.title} - Course brochure`,author:brand.academyName,creator:brand.academyName});return pdf;
}
