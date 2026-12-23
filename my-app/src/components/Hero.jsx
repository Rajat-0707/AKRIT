import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { getUser } from "../utils/auth";
import "../css/Home.css";

// No people on the home page: the stage itself sets the mood. Organisers see a light
// cutting through haze (the show about to start); artists see their microphone, waiting.
const HERO_IMAGES = {
  visitor: {
    src: "/images/hero-stage-800.webp",
    srcSet: "/images/hero-stage-800.webp 800w, /images/hero-stage-1400.webp 1400w",
    alt: "A stage light cutting a violet beam through haze",
  },
  artist: {
    src: "/images/hero-mic-800.webp",
    srcSet: "/images/hero-mic-800.webp 800w, /images/hero-mic-1400.webp 1400w",
    alt: "A microphone on a stand, lit by two spotlights",
  },
};

const scrollToId = (id) => {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
};

const Hero = () => {
  const [user, setUser] = useState(null);

  useEffect(() => {
    setUser(getUser());
  }, []);

  const isArtist = user?.role === "artist";
  const image = isArtist ? HERO_IMAGES.artist : HERO_IMAGES.visitor;

  const handleScrollDown = () => {
    window.scrollBy({ top: window.innerHeight * 0.85, behavior: "smooth" });
  };

  return (
    <section className="stage-hero" aria-labelledby="hero-title">
      <div className="stage-hero__media">
        <img
          src={image.src}
          srcSet={image.srcSet}
          sizes="(max-width: 860px) 100vw, 52vw"
          alt={image.alt}
          fetchPriority="high"
          decoding="async"
        />
      </div>

      <div className="stage-hero__inner">
        <p className="stage-hero__eyebrow">
          {isArtist ? "Your stage on Akrit" : "Singers · Dance groups · Choreographers · Vocal coaches"}
        </p>

        <h1 id="hero-title" className="hero-title">
          {isArtist ? (
            <>Manage your <em>artist profile</em></>
          ) : (
            <>Book the artists who <em>make the night.</em></>
          )}
        </h1>

        <p className="hero-description">
          {isArtist
            ? "Update your profile, manage bookings, and grow your artistic career with our platform."
            : "Weddings, sangeets, corporate evenings and festivals. Find performers near you, see their work, compare prices and send a booking request in minutes."}
        </p>

        <div className="hero-buttons">
          {!user ? (
            <>
              <Link to="/auth" className="btn btn-purple btn-lg">Find an artist</Link>
              <Link to="/auth/artist" className="btn btn-on-stage btn-lg">Join as an artist</Link>
            </>
          ) : isArtist ? (
            <button type="button" className="btn btn-purple btn-lg" onClick={() => scrollToId("artist-dashboard")}>
              View my profile
            </button>
          ) : (
            <button type="button" className="btn btn-purple btn-lg" onClick={() => scrollToId("find-artists")}>
              Browse artists
            </button>
          )}
        </div>
      </div>

      <button
        type="button"
        className="scroll-down-indicator"
        onClick={handleScrollDown}
        aria-label="Scroll down"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
    </section>
  );
};

export default Hero;
