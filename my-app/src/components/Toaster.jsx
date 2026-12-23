import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeToasts } from "../utils/toast";
import "../css/Toaster.css";

const MAX_VISIBLE = 3;
const EXIT_MS = 160;

const icons = {
  success: (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <path fill="currentColor" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.7-9.8-4.3 4.5a.8.8 0 0 1-1.1 0L6.3 10.6a.75.75 0 1 1 1.1-1l1.5 1.5 3.8-4a.75.75 0 0 1 1.1 1.1Z" />
    </svg>
  ),
  error: (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <path fill="currentColor" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm0-12c.41 0 .75.34.75.75v3.5a.75.75 0 0 1-1.5 0v-3.5c0-.41.34-.75.75-.75Zm0 8.25a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z" />
    </svg>
  ),
};

function ToastItem({ item, onRemove }) {
  const [leaving, setLeaving] = useState(false);
  const timer = useRef(0);
  const remaining = useRef(item.duration);
  const startedAt = useRef(0);
  const paused = useRef(false);

  const close = useCallback(() => {
    setLeaving(true);
    window.setTimeout(() => onRemove(item.id), EXIT_MS);
  }, [item.id, onRemove]);

  const start = useCallback(() => {
    paused.current = false;
    startedAt.current = Date.now();
    timer.current = window.setTimeout(close, remaining.current);
  }, [close]);

  // Pause while the pointer or keyboard focus is on the toast, so it can be read.
  const pause = () => {
    if (paused.current) return;
    paused.current = true;
    window.clearTimeout(timer.current);
    remaining.current -= Date.now() - startedAt.current;
  };

  const resume = () => {
    if (paused.current) start();
  };

  useEffect(() => {
    start();
    return () => window.clearTimeout(timer.current);
  }, [start]);

  return (
    <div
      className={`toast toast--${item.type}${leaving ? " is-leaving" : ""}`}
      role={item.type === "error" ? "alert" : "status"}
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
    >
      <span className="toast__icon">{icons[item.type]}</span>
      <p className="toast__message">{item.message}</p>
      <button type="button" className="toast__close" onClick={close} aria-label="Dismiss notification">
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
          <path fill="currentColor" d="M13.97 15.03a.75.75 0 1 0 1.06-1.06L11.06 10l3.97-3.97a.75.75 0 0 0-1.06-1.06L10 8.94 6.03 4.97a.75.75 0 0 0-1.06 1.06L8.94 10l-3.97 3.97a.75.75 0 1 0 1.06 1.06L10 11.06l3.97 3.97Z" />
        </svg>
      </button>
    </div>
  );
}

/**
 * Renders global toasts. position: "bottom-right" (default) or "top-center".
 * On small screens both become a full-width strip at the bottom, where thumbs are.
 */
export default function Toaster({ position = "bottom-right" }) {
  const [items, setItems] = useState([]);

  useEffect(
    () =>
      subscribeToasts((event) => {
        if (event.kind === "add") setItems((list) => [...list, event.item].slice(-MAX_VISIBLE));
        if (event.kind === "remove") setItems((list) => list.filter((t) => t.id !== event.id));
      }),
    []
  );

  const remove = useCallback((id) => setItems((list) => list.filter((t) => t.id !== id)), []);
  // Newest sits nearest the screen edge it comes from.
  const ordered = position === "top-center" ? [...items].reverse() : items;

  return (
    <section className={`toaster toaster--${position}`} aria-label="Notifications" aria-live="polite">
      {ordered.map((item) => (
        <ToastItem key={item.id} item={item} onRemove={remove} />
      ))}
    </section>
  );
}
