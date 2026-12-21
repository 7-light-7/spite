// Small astronomy and formatting helpers shared by the page and the renderer

// Where the camera points and how much it takes in
export interface Look {
  ra: number // right ascension of the view centre, degrees
  dec: number // declination of the view centre, degrees
  fov: number // degrees of sky across the short edge of the window
}

export type Vec3 = [number, number, number]

export const rad = (deg: number) => (deg * Math.PI) / 180
export const deg = (rad: number) => (rad * 180) / Math.PI
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

// Unit vector for an RA/Dec in degrees: x towards RA 0, z towards the north pole (the backend's frame)
export function unit(ra: number, dec: number): Vec3 {
  const cosDec = Math.cos(rad(dec))
  return [cosDec * Math.cos(rad(ra)), cosDec * Math.sin(rad(ra)), Math.sin(rad(dec))]
}

export function raDecOf([x, y, z]: Vec3): { ra: number; dec: number } {
  return { ra: (deg(Math.atan2(y, x)) + 360) % 360, dec: deg(Math.asin(clamp(z, -1, 1))) }
}

// Dot radius in CSS pixels for an apparent magnitude. The star shader has the same formula.
export const BRIGHTEST_MAG = 2
export const SMALLEST_RADIUS = 0.35
export const LARGEST_RADIUS = 6.5 // Sirius would otherwise be a 13px disc; the spikes carry the rest
export function radiusFor(mag: number): number {
  // Each magnitude step is ~2.5x dimmer; shrink the dot gently with that
  return clamp(3.2 * Math.pow(10, -0.18 * (mag - BRIGHTEST_MAG)), SMALLEST_RADIUS, LARGEST_RADIUS)
}

// The camera's vertical field of view (degrees) for a field measured across the short edge
export function verticalFov(fov: number, aspect: number): number {
  return aspect >= 1 ? fov : deg(2 * Math.atan(Math.tan(rad(fov) / 2) / aspect))
}

// Degrees of sky from one side of the window to the other
export function fovAcross(fov: number, aspect: number): number {
  return deg(2 * Math.atan(Math.tan(rad(verticalFov(fov, aspect)) / 2) * aspect))
}

// Degrees from the view centre to the window's corners
export function fovToCorner(fov: number, aspect: number): number {
  return deg(Math.atan(Math.tan(rad(verticalFov(fov, aspect)) / 2) * Math.hypot(1, aspect)))
}

// Greenwich mean sidereal time in degrees: how far the sky has turned past Greenwich
export function siderealTime(date: Date): number {
  const daysSinceJ2000 = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / 86_400_000
  return (((280.46061837 + 360.98564736629 * daysSinceJ2000) % 360) + 360) % 360
}

export function formatLatLon(lat: number, lon: number): string {
  const lonSigned = ((lon + 540) % 360) - 180 // wrap into -180..180
  return `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lonSigned).toFixed(1)}°${lonSigned >= 0 ? 'E' : 'W'}`
}

export function formatRaDec(center: { ra: number; dec: number }): string {
  const totalMinutes = Math.round((center.ra / 15) * 60) % (24 * 60)
  const h = Math.floor(totalMinutes / 60)
  const m = String(totalMinutes % 60).padStart(2, '0')
  const sign = center.dec >= 0 ? '+' : '−'
  return `RA ${h}h${m}m Dec ${sign}${Math.abs(center.dec).toFixed(1)}°`
}
