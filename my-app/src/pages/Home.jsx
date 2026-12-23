import { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Navbar from "../components/Navbar";
import Hero from "../components/Hero";
import CraftTiles from "../components/CraftTiles";
import FeaturedArtists from "../components/FeaturedArtists";
import Footer from "../components/Footer";
import AboutUs from "../components/ui/AboutUs";
import ContactUs from "../components/ui/ContactUs";
import ArtistDashboard from "./ArtistDashboard";
import FindArtists from "../components/FindArtists";
import { getUser } from "../utils/auth";

// Sections alternate between the two paper tones (bg-1 / .section-band) instead of
// being split by <hr> lines.
const Home = () => {
  // Read the user synchronously so the right layout (artist vs client) renders on
  // the first paint, instead of flashing the client layout first.
  const [user] = useState(() => getUser());
  const location = useLocation();
  const navigate = useNavigate();
  const scrollTo = location.state?.scrollTo;

  // Arriving from another page via the navbar ("Dashboard", "About Us"...): wait
  // until that section exists, scroll to it, then drop the request from history
  // so a refresh or Back does not scroll again.
  useEffect(() => {
    if (!scrollTo) return;
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const el = document.getElementById(scrollTo);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        navigate(location.pathname, { replace: true, state: null });
      } else if (tries++ < 120) {
        frame = requestAnimationFrame(attempt); // up to ~2s
      }
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [scrollTo, location.pathname, navigate]);

  return (
    <div className="app-container">
      <Navbar />

      <main>
        {user?.role === 'artist' ? (
          <>
            <Hero />

            <section id="artist-dashboard" className="hero-section">
              <ArtistDashboard showLayout={false} />
            </section>

            <div id="about" className="section-band"><AboutUs /></div>
            <div id="contact"><ContactUs /></div>
          </>
        ) : (
          <>
            <Hero />

            {user && (
              <section id="find-artists" className="section-band">
                <FindArtists />
              </section>
            )}

            <CraftTiles />

            <div className="section-band"><FeaturedArtists /></div>

            <div id="about"><AboutUs /></div>
            <div id="contact" className="section-band"><ContactUs /></div>
          </>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default Home;
