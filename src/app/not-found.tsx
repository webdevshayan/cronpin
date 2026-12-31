export default function NotFound() {
  return (
    <>
      <p className="mono-label">404</p>
      <h1 className="display" style={{ fontSize: "clamp(2.6rem, 7vw, 4rem)" }}>
        Nothing here.
      </h1>
      <p className="tagline">
        The page does not exist, the monitor belongs to someone else, or the status page is
        disabled — all three look identical from the outside, on purpose.
      </p>
    </>
  );
}
