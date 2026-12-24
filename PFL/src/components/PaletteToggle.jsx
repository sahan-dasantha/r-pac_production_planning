import { useState } from "react";
import { applyPalette, currentPalette } from "../utils/theme";

// A small button in the header. It shows the two main colours of the palette you would switch TO.
function PaletteToggle() {
  const [palette, setPalette] = useState(currentPalette);

  function toggle() {
    const next = palette === "blue" ? "gold" : "blue";
    applyPalette(next);
    setPalette(next);
  }

  const label =
    palette === "blue"
      ? "Switch to the gold palette"
      : "Switch to the blue, red and white palette";

  return (
    <button
      type="button"
      className="palette-toggle"
      onClick={toggle}
      aria-label={label}
      title={label}
    >
      {palette === "blue" ? (
        <>
          <span className="palette-dot palette-dot-gold" />
          <span className="palette-dot palette-dot-brown" />
        </>
      ) : (
        <>
          <span className="palette-dot palette-dot-blue" />
          <span className="palette-dot palette-dot-red" />
        </>
      )}
    </button>
  );
}

export default PaletteToggle;
