import { drawPdfBrand,fitPdfImage } from './pdf-image.js';
import { installPdfFonts } from './pdf-fonts.js';
import type { CourseBrochure } from './education-types.js';
import type { DocumentStamp } from './document-types.js';
import { drawPdfStamp } from './pdf-stamp.js';
import { HIRING_COMPANIES, loadCompanyLogoPngs } from './company-logos.js';

export async function buildBrochurePdf(course:CourseBrochure,origin:string,stamp:DocumentStamp,logo?:string) {
  const {jsPDF}=await import('jspdf'),pdf=new jsPDF({unit:'mm',format:'a4',orientation:'portrait',compress:true,putOnlyUsedFonts:true});
  await installPdfFonts(pdf);
  const logoPngs = await loadCompanyLogoPngs(origin).catch(() => ({} as Record<string, string>));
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

    y=119;
    if(recipient){
      fill(cream);pdf.rect(margin,y,width,21,'F');
      fill(gold);pdf.rect(margin,y,2,21,'F');
      label('PREPARED EXCLUSIVELY FOR',margin+6,y+5.8,6.8,'#5A4A24',true);
      label(recipient.name,margin+6,y+12.5,11.5,navy,true);
      const meta=[recipient.email,recipient.phone,recipient.qualification].filter(Boolean).join('  |  ');
      if(meta)label(meta,margin+6,y+18.2,7.3,'#304D63');
      const stampText=recipient.requestedAt?`Issued ${date(recipient.requestedAt)}`:'Personalized copy';
      label(stampText,margin+width-4,y+12.5,7.3,'#536A7B',false,'right');
      y+=26;
    }

    // Open editorial metric strip separated by subtle hairlines (no heavy boxes)
    const stats=[
      {num:'50+',title:'Students Placed',sub:'DAR, WSP, AECOM, Stantec'},
      {num:'15+ Yrs',title:'Live Mentors',sub:'Real industry experience'},
      {num:'INR 2,000',title:'Welcome Kit Free',sub:'Included with enrollment'},
      {num:'Pocket Fee',title:'Smart ROI',sub:'vs. INR 2.5L+ courses'},
    ];
    const colW=width/4;
    stroke(gold);pdf.setLineWidth(.45);pdf.line(margin,y,margin+width,y);
    stats.forEach((c,i)=>{
      const x=margin+i*colW;
      if(i>0){stroke('#C9D6E2');pdf.setLineWidth(.25);pdf.line(x,y+3,x,y+21);}
      label(c.num,x+colW/2,y+9.5,12,i===0||i===3?blue:navy,true,'center');
      label(c.title,x+colW/2,y+15.2,7.5,navy,true,'center');
      label(c.sub,x+colW/2,y+20,6.2,'#536A7B',false,'center');
    });
    stroke('#C9D6E2');pdf.setLineWidth(.3);pdf.line(margin,y+24,margin+width,y+24);
    y+=30;
  }
  function ensure(height:number){if(y+height>bottom){pdf.addPage();header();}}
  function write(value:string,size=10,bold=false,color='#304D63',indent=0){
    if(!value)return;pdf.setFont('helvetica',bold?'bold':'normal');pdf.setFontSize(size);
    const lines=pdf.splitTextToSize(clean(value),width-indent) as string[],leading=size*.35278*1.35;
    for(const line of lines){ensure(leading);label(line,margin+indent,y,size,color,bold);y+=leading;}y+=3;
  }
  function section(value:string){ensure(26);y+=5;stroke(gold);pdf.setLineWidth(.7);pdf.line(margin,y-5.5,margin+12,y-5.5);write(value,13.5,true,blue);y+=.5;}
  function facts(){
    const entries=[['Level',course.page.level||'Foundation to Pro'],['Format & Pace',course.page.duration||course.schedule||'Practical & guided'],['Curriculum',`${course.modules.length} modules  |  ${lessonCount} lessons`]];
    pdf.setFont('helvetica','bold');pdf.setFontSize(9);const cell=width/3,lines=entries.map(([,v])=>pdf.splitTextToSize(clean(v),cell-8) as string[]),height=Math.max(...lines.map(v=>v.length))*4+12;
    ensure(height+4);fill('#E9EFF5');pdf.rect(margin,y-2,width,height,'F');
    entries.forEach(([name],index)=>{const x=margin+index*cell+4;label(name,x,y+3,7,'#536A7B');lines[index].forEach((line,n)=>label(line,x,y+9.5+n*4,8.8,navy,true));});y+=height+5;
  }
  function feeComparison(){
    const hasDiscount=Boolean(course.price.discount);
    const offer=hasDiscount?`Regular fee ${amount(course.fee)}  |  ${course.price.promotionTitle}  |  Save ${amount(course.price.discount)}`:'Pocket-friendly fee designed for students & working engineers + FREE Welcome Kit worth INR 2,000.';
    const lines=pdf.splitTextToSize(clean(offer),width-14) as string[],height=33+lines.length*3.6;
    ensure(height+6);fill(cream);pdf.rect(margin,y-2,width,height,'F');fill(gold);pdf.rect(margin,y-2,2,height,'F');
    label('POCKET-FRIENDLY COURSE FEE  (INCLUDES FREE WELCOME KIT WORTH INR 2,000)',margin+6,y+4.5,7.2,'#5A4A24',true);
    label(amount(course.price.total),margin+6,y+17,20,blue,true);
    label('vs. INR 2,50,000+ typical market courses',margin+width-6,y+15,8,'#536A7B',true,'right');
    lines.forEach((line,i)=>label(line,margin+6,y+25+i*3.6,7.8,'#304D63'));y+=height+6;
  }
  function hiringAndMentorsSection(){
    section('50+ Placed Across Top Global & Indian AEC Firms');
    write('Our learners are placed across leading BIM & engineering companies including DAR, WSP, AECOM, Stantec, Zamil, Neilsoft, Pinnacle, Jacobs, Ramboll, AtkinsRealis, Mott MacDonald, L&T, Arup & Shapoorji Pallonji.',9.2);

    // Clean white gallery band with all 14 authentic company logos (3 tidy rows: 5 + 5 + 4)
    const rows=[HIRING_COMPANIES.slice(0,5),HIRING_COMPANIES.slice(5,10),HIRING_COMPANIES.slice(10)];
    const rowH=15,padY=5,bandH=rows.length*rowH+padY*2+4;
    ensure(bandH+6);
    fill('#FFFFFF');pdf.roundedRect(margin,y,width,bandH,2,2,'F');
    stroke('#D8E2EC');pdf.setLineWidth(.3);pdf.roundedRect(margin,y,width,bandH,2,2,'S');

    rows.forEach((rowItems,rIdx)=>{
      const count=rowItems.length,slotW=(width-10)/count,ry=y+padY+rIdx*rowH;
      rowItems.forEach((firm,cIdx)=>{
        const sx=margin+5+cIdx*slotW;
        const png=logoPngs[firm.id];
        if(png){
          fitPdfImage(pdf,png,sx+2,ry+1,slotW-4,rowH-3);
        }else{
          label(firm.name.toUpperCase(),sx+slotW/2,ry+rowH/2+1,7.5,firm.accent,true,'center');
        }
      });
    });
    y+=bandH+7;

    // Open 3-column editorial value pillars (no heavy boxes — clean top accent rules)
    ensure(32);
    const pillars=[
      {num:'01  MENTORSHIP',title:'15+ Yrs Industry Mentors',body:'Live industrial experience across Revit, MEP, Structure & BIM automation.'},
      {num:'02  POCKET FEE',title:'Fraction of Market Fees',body:'Practical job-ready training vs. overpriced INR 2.5L+ courses.'},
      {num:'03  WELCOME KIT',title:'Free Kit Worth INR 2,000',body:'Curated BIM templates, families, practice sheets & interview prep.'},
    ];
    const gap=6,pW=(width-gap*2)/3;
    pillars.forEach((p,idx)=>{
      const px=margin+idx*(pW+gap);
      stroke(idx===1?gold:blue);pdf.setLineWidth(.65);pdf.line(px,y,px+pW,y);
      label(p.num,px,y+5,6.8,idx===1?'#9E741F':blue,true);
      label(p.title,px,y+10.5,8.6,navy,true);
      fitted(p.body,px,y+13.5,pW,14,7.6,'#304D63');
    });
    y+=31;
  }

  cover();facts();feeComparison();hiringAndMentorsSection();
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
