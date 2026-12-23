import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiBase, fetchJSON } from "../utils/api";
import { getAvatarSrc, getInitialsAvatarSVG } from "../utils/avatar";

// API service ids → how people say them
const CRAFT_LABEL = {
  singer: "Vocalist",
  dance: "Dance group",
  choreographer: "Choreographer",
  teacher: "Vocal coach",
};

const titleCase = (s = "") => s.replace(/\b\w/g, (c) => c.toUpperCase());
const inr = (n) => `₹${Number(n).toLocaleString("en-IN")}`;

function priceLabel(min, max) {
  if (min != null && max != null) return `${inr(min)} – ${inr(max)}`;
  if (min != null) return `From ${inr(min)}`;
  if (max != null) return `Up to ${inr(max)}`;
  return "Price on request";
}

const FeaturedArtists = () => {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const data = await fetchJSON(`${apiBase()}/api/artists?limit=8`);
        if (!mounted) return;
        setItems(Array.isArray(data.items) ? data.items : []);
      } catch (e) {
        if (!mounted) return;
        setError(e.message || "Could not load artists");
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  return (
    <section className="talent" aria-labelledby="talent-title">
      <div className="talent__head">
        <div>
          <p className="eyebrow">Featured artists</p>
          <h2 id="talent-title" className="section-title">Meet the artists</h2>
          <p className="talent__lede">Singers, dancers, choreographers and coaches who have joined Akrit.</p>
        </div>
        <Link to="/search" className="talent__all">
          See all artists
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </Link>
      </div>

      {error && !loading ? (
        <p className="talent__state">We could not load artists right now. Please refresh to try again.</p>
      ) : !loading && items.length === 0 ? (
        <p className="talent__state">No artists have joined yet. <Link to="/auth/artist">Be the first</Link>.</p>
      ) : (
        <ul className="talent__grid" aria-busy={loading}>
          {loading
            ? Array.from({ length: 4 }, (_, i) => <SkeletonCard key={i} />)
            : items.map((artist) => <TalentCard key={artist.id} artist={artist} />)}
        </ul>
      )}
    </section>
  );
};

function TalentCard({ artist }) {
  const [imgErr, setImgErr] = useState(false);
  const craft = CRAFT_LABEL[artist.service] || titleCase(artist.service || "Artist");
  const city = titleCase(artist.location || "");
  const hasRating = artist.rating != null && artist.reviews > 0;

  return (
    <li>
      <Link to={`/artists/${artist.id}`} state={{ artist }} className="talent-card">
        <div className="talent-card__top">
          <img
            src={imgErr ? getInitialsAvatarSVG(artist.name) : getAvatarSrc(artist)}
            alt=""
            className="talent-card__avatar"
            width="56"
            height="56"
            loading="lazy"
            decoding="async"
            onError={() => !imgErr && setImgErr(true)}
          />
          {artist.availability === "available" && <span className="talent-card__status">Available</span>}
          <svg className="talent-card__arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" /></svg>
        </div>

        <h3 className="talent-card__name">
          <span>{artist.name}</span>
          {artist.verified && (
            <svg className="talent-card__verified" width="16" height="16" viewBox="0 0 20 20" role="img" aria-label="Verified">
              <path fill="currentColor" d="M10 1.5 12.2 3l2.6-.2.9 2.5 2.3 1.3-.5 2.6.9 2.5-2 1.7-.4 2.6-2.6.5-1.7 2-2.5-.9-2.5.9-1.7-2-2.6-.5-.4-2.6-2-1.7.9-2.5-.5-2.6 2.3-1.3.9-2.5L7.8 3 10 1.5Zm3.3 6.2a.75.75 0 0 0-1.1-1L8.9 10 7.8 8.9a.75.75 0 1 0-1.1 1.1l1.7 1.6c.3.3.8.3 1.1 0l3.8-3.9Z" />
            </svg>
          )}
        </h3>
        <p className="talent-card__meta">
          {craft}
          {city && <><span aria-hidden="true"> · </span>{city}</>}
        </p>

        {artist.bio && <p className="talent-card__bio">{artist.bio}</p>}

        <div className="talent-card__foot">
          <span className="talent-card__price">{priceLabel(artist.budget_min, artist.budget_max)}</span>
          {hasRating ? (
            <span className="talent-card__rating">
              <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true"><path fill="currentColor" d="m10 1.8 2.5 5.2 5.7.8-4.1 4 1 5.6L10 14.8l-5.1 2.6 1-5.6-4.1-4 5.7-.8L10 1.8Z" /></svg>
              {Number(artist.rating).toFixed(1)}
              <span className="talent-card__reviews">({artist.reviews})</span>
            </span>
          ) : (
            <span className="talent-card__new">New</span>
          )}
        </div>
      </Link>
    </li>
  );
}

function SkeletonCard() {
  return (
    <li aria-hidden="true">
      <div className="talent-card talent-card--skeleton">
        <span className="skel skel--avatar" />
        <span className="skel skel--line" style={{ width: "60%" }} />
        <span className="skel skel--line" style={{ width: "40%" }} />
        <span className="skel skel--line skel--foot" />
      </div>
    </li>
  );
}

export default FeaturedArtists;
