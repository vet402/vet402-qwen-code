/** Allowed vet402 API bases from environment (not from project files). */
export function isAllowedApiBase(base: string): boolean {
  try {
    const u = new URL(base)
    if (u.protocol === "https:" && u.hostname === "vet402.com" && (u.pathname === "" || u.pathname === "/") && !u.username && !u.password)
      return true
    if (
      u.protocol === "http:" &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost") &&
      !u.username &&
      !u.password
    )
      return true
    return false
  } catch {
    return false
  }
}