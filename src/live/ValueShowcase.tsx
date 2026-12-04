import { Award, Briefcase, Gift, ShieldCheck } from 'lucide-react';
import './value-showcase.css';

const PLACED_COMPANIES = [
  { name: 'DAR', role: 'Dar Al-Handasah' },
  { name: 'WSP', role: 'Engineering & BIM' },
  { name: 'AECOM', role: 'Infrastructure' },
  { name: 'JACOBS', role: 'Digital Delivery' },
  { name: 'RAMBOLL', role: 'Buildings & Infra' },
  { name: 'ATKINSREALIS', role: 'Project Delivery' },
  { name: 'MOTT MACDONALD', role: 'Advisory & Design' },
  { name: 'L&T', role: 'Construction & EPC' },
  { name: 'ARUP', role: 'Built Environment' },
  { name: 'SHAPOORJI', role: 'Engineering & Infra' },
];

export function PbsValueShowcase({ compact = false }: { compact?: boolean }) {
  return (
    <section
      className={`pbs-value-showcase ${compact ? 'pbs-value-showcase--light' : ''}`}
      aria-label="Placements, mentors, pocket-friendly fee and welcome kit"
    >
      <div className="pbs-value-top">
        <div>
          <p className="pbs-value-eyebrow">Industry-Ready BIM &amp; Automation</p>
          <h2 className="pbs-value-heading">50+ Students Placed · 15+ Yrs Experienced Mentors · Pocket-Friendly Fee</h2>
          <p className="pbs-value-sub">
            Learn live industrial workflows with mentors bringing 15+ years of real project experience—at a pocket-friendly fee compared to high-priced courses, plus a Welcome Kit worth ₹2,000.
          </p>
        </div>
        <span className="pbs-welcome-pill">
          <Gift size={15} /> Welcome Kit Worth ₹2,000 Included
        </span>
      </div>

      <div className="pbs-value-kpis">
        <div className="pbs-value-kpi">
          <strong>50+</strong>
          <span>Students Placed</span>
          <small>DAR, WSP, AECOM &amp; other firms</small>
        </div>
        <div className="pbs-value-kpi">
          <strong>15+ Yrs</strong>
          <span>Experienced Mentors</span>
          <small>Live industrial project guidance</small>
        </div>
        <div className="pbs-value-kpi">
          <strong>₹2,000</strong>
          <span>Welcome Kit Offer</span>
          <small>Templates, files &amp; career kit</small>
        </div>
        <div className="pbs-value-kpi">
          <strong>Pocket-Friendly</strong>
          <span>Transparent Course Fee</span>
          <small>High value vs. ₹2.5L+ courses</small>
        </div>
      </div>

      <div className="pbs-hiring-block">
        <p className="pbs-hiring-title">
          <Briefcase size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          Where Our Learners Work &amp; Get Hired
        </p>
        <div className="pbs-hiring-logos">
          {PLACED_COMPANIES.map((firm) => (
            <div className="pbs-firm-badge" key={firm.name}>
              <strong>{firm.name}</strong>
              <small>{firm.role}</small>
            </div>
          ))}
        </div>
      </div>

      <div className="pbs-value-perks">
        <div className="pbs-perk-box">
          <strong><Award size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />15+ Years Industrial Mentorship</strong>
          <p>Practicing professionals with live industrial experience guide real Revit, MEP, Structure, Navisworks, and automation workflows.</p>
        </div>
        <div className="pbs-perk-box">
          <strong><ShieldCheck size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />Pocket-Friendly Fee</strong>
          <p>Focused, practical training without inflated ₹2,50,000+ program fees—built for serious engineers and students.</p>
        </div>
        <div className="pbs-perk-box">
          <strong><Gift size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />Welcome Kit Worth ₹2,000</strong>
          <p>Every learner gets our Welcome Kit valued at ₹2,000 with curated practice assets, project resources, and career prep.</p>
        </div>
      </div>
    </section>
  );
}
