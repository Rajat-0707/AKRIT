import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { clearToken, getToken } from "../utils/auth";
import { toast } from "../utils/toast";

const Navbar = () => {
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [showServicesDropdown, setShowServicesDropdown] = useState(false);
  const [isAuthed, setIsAuthed] = useState(false);
  const [userName, setUserName] = useState("");
  const [userRole, setUserRole] = useState("");
  const [theme, setTheme] = useState(localStorage.getItem("theme") || "light");
  const [scrolled, setScrolled] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  // Shrink the header once the page scrolls; rAF keeps it to one update per frame.
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setScrolled(window.scrollY > 8);
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
    localStorage.setItem("theme", theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  };

  const isHome = location.pathname === "/";

  // Home-page sections (dashboard, find artists, about, contact) are reachable from
  // every page: scroll if we are already home, otherwise go home and let Home scroll
  // once the section has rendered (see Home.jsx).
  const goToSection = (id) => {
    setShowMobileMenu(false);
    const el = isHome ? document.getElementById(id) : null;
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      navigate("/", { state: { scrollTo: id } });
    }
  };

  const serviceCategories = [
    { id: "singer", name: "Vocalists", description: "Professional singers for events" },
    { id: "dance", name: "Dance Groups", description: "Choreographed performances" },
    { id: "choreographer", name: "Choreographers", description: "Creative movement directors" },
    { id: "teacher", name: "Vocal Coaches", description: "Professional training services" }
  ];

  const syncAuth = () => {
    const token = getToken();
    const userRaw = (() => { try { return localStorage.getItem("ac_user"); } catch { return null; } })();
    setIsAuthed(!!token);
    if (userRaw) {
      try {
        const u = JSON.parse(userRaw);
        setUserName(u?.name || "");
        setUserRole(u?.role || "");
      } catch {
        setUserName("");
        setUserRole("");
      }
    } else {
      setUserName("");
      setUserRole("");
    }
  };
 
  useEffect(() => {
    syncAuth();
    const onStorage = (e) => {
      if (e.key === "ac_jwt" || e.key === "ac_user") {
        syncAuth();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
 
  useEffect(() => {
    syncAuth();
  }, [location.pathname]);

  const doLogout = () => {
    const ok = window.confirm("Are you sure you want to log out?");
    if (!ok) return;
    clearToken();
    try { localStorage.removeItem("ac_user"); } catch {}
    setIsAuthed(false);
    setUserName("");
    setUserRole("");
    toast.success("You have been logged out");
    navigate("/login");
  };

  return (
    <nav className={`navbar${scrolled ? " navbar--scrolled" : ""}`} aria-label="Main">
      <Link to="/" className="navbar-title" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
        <img className="navbar-mark" src="/logo-mark.png" width="32" height="32" alt="" />
        Akrit
      </Link>

      <div className="navbar-menu desktop-menu">
        {isAuthed && userRole !== 'artist' ? (
          <>
            <button
              className={`nav-item ${isHome ? 'active' : ''}`}
              onClick={() => goToSection("find-artists")}
            >
              Find Artists
            </button>
            <Link 
              to="/my-requests"
              className={`nav-item ${location.pathname === '/my-requests' ? 'active' : ''}`}
            >
              My Requests
            </Link>
          </>
        ) : !isAuthed ? (
          <Link 
            to="/"
            className={`nav-item ${isHome ? "active" : ""}`}
            onClick={(e) => {
              if (isHome) {
                e.preventDefault();
                window.scrollTo({ top: 0, behavior: "smooth" });
              }
            }}
          >
            Home
          </Link>
        ) : null}
        {isAuthed && userRole === 'artist' && (
          <>
            <button
              className={`nav-item ${isHome || location.pathname.startsWith('/dashboard') ? 'active' : ''}`}
              onClick={() => goToSection("artist-dashboard")}
            >
              Dashboard
            </button>
            <Link
              to="/received-bookings"
              className={`nav-item ${location.pathname === '/received-bookings' ? 'active' : ''}`}
            >
              View Bookings
            </Link>
          </>
        )}
 
        <a
          href="/#about"
          className="nav-item"
          onClick={(e) => { e.preventDefault(); goToSection("about"); }}
        >
          About Us
        </a>
        <a
          href="/#contact"
          className="nav-item"
          onClick={(e) => { e.preventDefault(); goToSection("contact"); }}
        >
          Contact Us
        </a>

        <div className="dropdown"
             onMouseLeave={() => setShowServicesDropdown(false)}>
          <button
            className={`nav-item ${location.pathname.startsWith('/services') ? 'active' : ''} flex items-center`}
            onClick={() => setShowServicesDropdown((s) => !s)}
            onMouseEnter={() => setShowServicesDropdown(true)}
            aria-expanded={showServicesDropdown}
            aria-haspopup="true"
            aria-controls="services-dropdown"
            style={{ display: isAuthed && userRole === 'artist' ? 'none' : 'flex' }}
          >
            Services
            <span className="dropdown-arrow ml-1">▼</span>
          </button>
          <div
            id="services-dropdown"
            className={`dropdown-menu ${showServicesDropdown ? 'show' : ''}`}
            role="menu"
          >
            {serviceCategories.map((category) => (
              <Link
                key={category.id}
                to={`/services/${category.id}`}
                className="dropdown-item"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowServicesDropdown(false);
                }}
                role="menuitem"
              >
                <div className="font-medium">{category.name}</div>
                <div className="text-sm text-muted">{category.description}</div>
              </Link>
            ))}
          </div>
        </div>

        {isAuthed ? (
          <>
            {userName && userRole !== 'artist' && <span className="nav-item nav-greeting" style={{ opacity: 0.8 }}>Hi, {userName}</span>}
            <button className="nav-item" onClick={doLogout}>Logout</button>
          </>
        ) : (
          <Link to="/login" className="nav-item">Login</Link>
        )}
        <button
          className="nav-item theme-toggle"
          onClick={toggleTheme}
          aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
          title={theme === "light" ? "Dark mode" : "Light mode"}
        >
          {theme === "light" ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
          )}
        </button>
      </div>

      <button
        className="mobile-menu-button"
        onClick={() => setShowMobileMenu((s) => !s)}
        aria-label={showMobileMenu ? "Close menu" : "Open menu"}
        aria-expanded={showMobileMenu}
      >
        <span className={`hamburger-line ${showMobileMenu ? "active" : ""}`}></span>
        <span className={`hamburger-line ${showMobileMenu ? "active" : ""}`}></span>
        <span className={`hamburger-line ${showMobileMenu ? "active" : ""}`}></span>
      </button>

      <div className={`mobile-menu ${showMobileMenu ? "active" : ""}`}>
          {isAuthed ? (
            <>
              {userRole !== 'artist' && (
                <>
                  <button
                    className="mobile-nav-item"
                    onClick={() => goToSection("find-artists")}
                  >
                    Find Artists
                  </button>
                  <Link 
                    className="mobile-nav-item" 
                    to="/my-requests" 
                    onClick={() => setShowMobileMenu(false)}
                  >
                    My Requests
                  </Link>
                </>
              )}
              {userRole === 'artist' && (
                <>
                  <button
                    className="mobile-nav-item"
                    onClick={() => goToSection("artist-dashboard")}
                  >
                    Dashboard
                  </button>
                  <Link
                    className="mobile-nav-item"
                    to="/received-bookings"
                    onClick={() => setShowMobileMenu(false)}
                  >
                    View Bookings
                  </Link>
                </>
              )}
            </>
          ) : (
            <Link className="mobile-nav-item" to="/" onClick={() => setShowMobileMenu(false)}>Home</Link>
          )}
          <Link className="mobile-nav-item" to="/services/singer" onClick={() => setShowMobileMenu(false)} style={{ display: isAuthed && userRole === 'artist' ? 'none' : 'block' }}>Services</Link>
 
          <button
            className="mobile-nav-item"
            onClick={() => goToSection("about")}
          >
            About Us
          </button>
          <button
            className="mobile-nav-item"
            onClick={() => goToSection("contact")}
          >
            Contact Us
          </button>
          {isAuthed ? (
            <button className="mobile-nav-item" onClick={() => { setShowMobileMenu(false); doLogout(); }}>Logout</button>
          ) : (
            <Link className="mobile-nav-item" to="/login" onClick={() => setShowMobileMenu(false)}>Login</Link>
          )}
          <button className="mobile-nav-item" onClick={() => { toggleTheme(); setShowMobileMenu(false); }} aria-label="Toggle theme" style={{ border: "none", background: "none", cursor: "pointer", fontFamily: "inherit" }}>
            {theme === "light" ? "Dark mode" : "Light mode"}
          </button>
        </div>
    </nav>
  );
};

export default Navbar;
