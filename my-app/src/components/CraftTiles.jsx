import { Link } from "react-router-dom";
import "../css/Home.css";

// The four service categories the API knows (service ids match /services/:serviceId).
// Each tile shows the craft's instrument or space, not a person: the home page stays
// about the stage; the people are on each category page.
const CRAFTS = [
  {
    id: "singer",
    name: "Vocalists",
    line: "Ghazals to Bollywood sets, for receptions and sangeets",
    img: "/images/craft-vocalists.webp",
    alt: "A vintage microphone in a beam of stage light",
  },
  {
    id: "dance",
    name: "Dance groups",
    line: "Classical, folk and contemporary troupes for the main stage",
    img: "/images/craft-dance.webp",
    alt: "A mirror ball throwing rays of light across a dark room",
  },
  {
    id: "choreographer",
    name: "Choreographers",
    line: "Family performances and first dances, set and rehearsed",
    img: "/images/craft-choreographers.webp",
    alt: "An empty rehearsal hall, its floor reflecting two windows",
  },
  {
    id: "teacher",
    name: "Vocal coaches",
    line: "Riyaaz and lessons, one to one or for a group",
    img: "/images/craft-coaches.webp",
    alt: "Piano keys in low violet light",
  },
];

const CraftTiles = () => (
  <section className="crafts" aria-labelledby="crafts-title">
    <div className="crafts__head section-header">
      <p className="eyebrow">Browse by craft</p>
      <h2 id="crafts-title" className="section-title">Who are you looking for?</h2>
    </div>

    <ul className="crafts__grid">
      {CRAFTS.map((c, i) => (
        <li key={c.id} className="craft-tile-item">
          <Link to={`/services/${c.id}`} className="craft-tile">
            <img src={c.img} alt={c.alt} loading="lazy" decoding="async" width="600" height="800" />
            <span className="craft-tile__body">
              <span className="craft-tile__index" aria-hidden="true">0{i + 1}</span>
              <span className="craft-tile__name">{c.name}</span>
              <span className="craft-tile__line">{c.line}</span>
              <span className="craft-tile__cta">
                See artists
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="5" y1="12" x2="19" y2="12" />
                  <polyline points="12 5 19 12 12 19" />
                </svg>
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  </section>
);

export default CraftTiles;
