export type GeolocationErrorKind =
  | "permission-denied"
  | "timeout"
  | "position-unavailable"
  | "unknown"

export function geolocationErrorKind(code: number): GeolocationErrorKind {
  if (code === 1) return "permission-denied"
  if (code === 2) return "position-unavailable"
  if (code === 3) return "timeout"
  return "unknown"
}
