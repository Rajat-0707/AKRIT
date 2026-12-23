// Three dots that fade in and out one after another: "Logging in..."
// Screen readers just hear the label, not the dots.
export default function LoadingDots() {
  return (
    <span className="loading-dots" aria-hidden="true">
      <span>.</span>
      <span>.</span>
      <span>.</span>
    </span>
  );
}
