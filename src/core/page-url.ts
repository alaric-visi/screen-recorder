import { fail } from "./errors";

/** Turns what the user typed into an address to load, or throws a message for them. */
export function parsePageUrl(input: string, ownOrigin: string): string {
  const raw = input.trim();
  let url: URL | undefined;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    // Reported below.
  }
  if (!url || !/^https?:$/.test(url.protocol)) fail("Enter a web address, such as example.com.");
  // With allow-scripts and allow-same-origin, a page from this origin could remove its own sandbox.
  if (url.origin === ownOrigin) {
    fail("Pages from this site can't be loaded here, because they could break out of the frame's sandbox.");
  }
  return url.href;
}

export function hostLabel(pageUrl: string) {
  try {
    return new URL(pageUrl).hostname.replace(/^www\./, "") || "recording";
  } catch {
    return "recording";
  }
}
