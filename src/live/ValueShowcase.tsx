import { Gift } from 'lucide-react';
import { HIRING_COMPANIES, type CompanyLogo } from './company-logos';
import { ExploreFeedbackAndCertificate } from './PastFeedback';
import './value-showcase.css';

const ROW_ONE = HIRING_COMPANIES.slice(0, 7);
const ROW_TWO = HIRING_COMPANIES.slice(7);

function LogoChip({ company, decorative = false }: { company: CompanyLogo; decorative?: boolean }) {
  return (
    <span className="pbs-logo-item" title={decorative ? undefined : company.name}>
      <img
        src={company.src}
        alt={decorative ? '' : company.name}
        loading="lazy"
        decoding="async"
        onError={(event) => {
          const img = event.currentTarget;
          if (!img.dataset.fallbackApplied) {
            img.dataset.fallbackApplied = '1';
            img.src = company.fallbackSrc;
          }
        }}
      />
    </span>
  );
}

export function PbsValueShowcase({ compact = false }: { compact?: boolean }) {
  return (
    <section
      className={`pbs-editorial-showcase ${compact ? 'pbs-editorial-showcase--compact' : ''}`}
      aria-label="Placements, mentors, pocket-friendly fee and welcome kit"
    >
      <div className="pbs-editorial-head">
        <div className="pbs-editorial-head-copy">
          <p className="pbs-editorial-kicker">Industry Outcomes &amp; Live Mentorship</p>
          <h2 className="pbs-editorial-title">
            50+ Placed in Global AEC Firms. Pocket-Friendly Fee.
          </h2>
          <p className="pbs-editorial-lead">
            Learn directly from 15+ years experienced BIM professionals with live industrial project delivery—at a fraction of ₹2,50,000+ program fees.
          </p>
        </div>
        <div className="pbs-welcome-ribbon">
          <Gift size={16} />
          <span>
            Free Welcome Kit <strong>Worth ₹2,000</strong> Included
          </span>
        </div>
      </div>

      <div className="pbs-editorial-stats">
        <div className="pbs-editorial-stat">
          <strong>50+</strong>
          <span>Students Placed</span>
          <small>DAR, WSP, AECOM, Stantec &amp; more</small>
        </div>
        <div className="pbs-editorial-stat">
          <strong>15+ Yrs</strong>
          <span>Experienced Mentors</span>
          <small>Live industrial project expertise</small>
        </div>
        <div className="pbs-editorial-stat">
          <strong>₹2,000</strong>
          <span>Welcome Kit Free</span>
          <small>Branded Box, Bottle, Bag &amp; Pen Drive</small>
        </div>
        <div className="pbs-editorial-stat">
          <strong>Pocket Fee</strong>
          <span>Zero Overpriced Bloat</span>
          <small>Save massively vs. ₹2.5L+ courses</small>
        </div>
      </div>

      <div className="pbs-marquee-wrap">
        <div className="pbs-marquee-caption">
          <p>Our Alumni &amp; Learners Work At Leading AEC Companies</p>
          <span>14+ global &amp; Indian engineering firms</span>
        </div>

        <div className="pbs-marquee-stage" aria-label="Hiring companies logo showcase">
          <div className="pbs-marquee-track">
            <div className="pbs-marquee-group">
              {ROW_ONE.map((company) => (
                <LogoChip company={company} key={company.id} />
              ))}
            </div>
            <div className="pbs-marquee-group" aria-hidden="true">
              {ROW_ONE.map((company) => (
                <LogoChip company={company} key={`${company.id}-dup`} decorative />
              ))}
            </div>
          </div>

          <div className="pbs-marquee-track pbs-marquee-track--reverse">
            <div className="pbs-marquee-group">
              {ROW_TWO.map((company) => (
                <LogoChip company={company} key={company.id} />
              ))}
            </div>
            <div className="pbs-marquee-group" aria-hidden="true">
              {ROW_TWO.map((company) => (
                <LogoChip company={company} key={`${company.id}-dup`} decorative />
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="pbs-editorial-pillars">
        <article className="pbs-editorial-pillar">
          <span className="pbs-pillar-num">01 · LIVE INDUSTRIAL MENTORSHIP</span>
          <h3>15+ Years Experienced Industry Mentors</h3>
          <p>
            No theory-only trainers. Learn real production standards, Revit MEP/Arch/Struct workflows, Navisworks coordination, and automation from practicing BIM leads.
          </p>
        </article>
        <article className="pbs-editorial-pillar">
          <span className="pbs-pillar-num">02 · POCKET-FRIENDLY FEE</span>
          <h3>High-ROI Pricing vs. ₹2,50,000+ Courses</h3>
          <p>
            Keep your career investment smart. Transparent, pocket-friendly fees with live guidance, real project reviews, and placement preparation.
          </p>
        </article>
        <article className="pbs-editorial-pillar">
          <span className="pbs-pillar-num">03 · WELCOME KIT WORTH ₹2,000</span>
          <h3>Full Branded Welcome Kit Gift Box</h3>
          <p>
            Every enrolled student receives our official PBS Welcome Kit box containing a branded insulated steel bottle, laptop backpack/bag, and USB pen drive with templates &amp; families.
          </p>
        </article>
      </div>

      {!compact && <ExploreFeedbackAndCertificate />}
    </section>
  );
}
