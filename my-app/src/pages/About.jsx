import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";

const About = () => {
  return (
    <div className="app-container">
      <Navbar />

      <main className="about-page">
        <header className="about-banner">
          <img
            src="/images/about-curtain.webp"
            alt="A violet stage curtain, closed, under low light"
            width="1600"
            height="800"
            fetchPriority="high"
            decoding="async"
          />
          <div className="about-banner__text">
            <p className="eyebrow">About Akrit</p>
            <h1>Every event deserves exceptional artistry</h1>
          </div>
        </header>

        <section className="about-section">
          <div className="section-container about-columns">
            <article>
              <h2>Our mission</h2>
              <p>
                Akrit was founded with a simple yet powerful vision: to create a seamless
                platform where professional artists can showcase their talents and connect
                with clients who value quality performances. We believe that every event
                deserves exceptional artistry, and every talented performer deserves
                meaningful opportunities.
              </p>
            </article>

            <article>
              <h2>What we offer</h2>
              <p>
                For event organizers: access to verified professional performers, an easy
                booking system, and quality assurance for your events.
              </p>
              <p>
                For artists: a professional profile showcase, direct client connections, and
                opportunities to grow your artistic career.
              </p>
            </article>

            <article>
              <h2>Our values</h2>
              <p>
                We are committed to excellence, authenticity, and fostering genuine
                connections within the artistic community. Every artist on our platform is
                carefully verified to ensure the highest standards of professionalism and
                talent.
              </p>
            </article>
          </div>

          <div className="section-container about-cta">
            <Link to="/auth" className="btn btn-purple btn-lg">Get started</Link>
            <Link to="/" className="btn btn-ghost btn-lg">Back to home</Link>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
};

export default About;
