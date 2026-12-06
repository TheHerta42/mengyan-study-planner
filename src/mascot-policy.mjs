// A native desktop companion owns the floating surface for the whole app.
// The browser version retains its own mascot and device preference.
export function pageMascotVisible({enabled=true,hasDesktopCompanion=false}={}) {
  return Boolean(enabled)&&!hasDesktopCompanion;
}
