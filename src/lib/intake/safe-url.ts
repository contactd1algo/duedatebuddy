/**
 * Calendar feed URLs are user-supplied and fetched by the server, so block the
 * obvious server-side request forgery targets (localhost, private ranges,
 * metadata endpoints). Production should also resolve DNS and re-check.
 */
export function assertPublicFeedUrl(raw: string): string {
  const url = new URL(raw.trim().replace(/^webcal:\/\//i, "https://"));
  if (url.protocol !== "https:") throw new Error("Feed URL must use https:// or webcal://");
  const host = url.hostname.toLowerCase();
  const privateHost =
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^0\./.test(host) ||
    host.startsWith("[");
  if (privateHost) throw new Error("That feed URL isn't allowed.");
  return url.toString();
}
