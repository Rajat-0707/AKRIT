import { Link } from 'react-router-dom';
import "../../css/AboutUs.css";

// An empty stage and empty seats: the two sides Akrit connects, before
// either has been booked.
const AboutUs = () => {
  return (
    <section className="aboutus-section" aria-labelledby="about-title">
      <div className="aboutus-container">
        <div className="aboutus-left">
          <div className="aboutus-card aboutus-card--tall">
            <img
              src="/images/about-stage.webp"
              alt="A single spotlight on an empty stage"
              loading="lazy"
              decoding="async"
              width="700"
              height="933"
            />
          </div>
          <div className="aboutus-card aboutus-card--wide">
            <img
              src="/images/about-seats.webp"
              alt="Rows of empty theatre seats in violet light"
              loading="lazy"
              decoding="async"
              width="900"
              height="675"
            />
          </div>
          <div className="aboutus-badge">
            <div className="badge-title">Artist ↔ Organiser</div>
            <div className="badge-sub">one place to meet and book</div>
          </div>
        </div>
        <div className="aboutus-right">
          <p className="aboutus-eyebrow">About Akrit</p>
          <h2 id="about-title" className="aboutus-title">Where performers meet the people who book them</h2>
          <p className="aboutus-text">
            We connect verified professional artists with organizers who value quality and reliability.
            Discover profiles, portfolios, and seamless booking tailored for exceptional events.
          </p>
          <Link className="btn btn-purple aboutus-cta" to="/about">Read our story</Link>
        </div>
      </div>
    </section>
  );
};

export default AboutUs;
