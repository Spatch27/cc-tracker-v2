export interface ExternalUrlResult {
  href: string | null;
  isInvalid: boolean;
  raw: string | null;
  warning: string | null;
}

const DISALLOWED_PROTOCOL_RE = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Normalizes and validates an external HTTP(S) URL for safe rendering.
 * Preserves valid protocol-less domains/URLs (e.g. `www.linkedin.com/in/foo`) by
 * prepending `https://`, while rejecting dangerous protocols or incomplete paths.
 */
export function normalizeExternalUrl(
  raw: string | null | undefined,
): ExternalUrlResult {
  if (typeof raw !== "string") {
    return { href: null, isInvalid: false, raw: null, warning: null };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { href: null, isInvalid: false, raw: null, warning: null };
  }

  let candidate = trimmed;

  if (DISALLOWED_PROTOCOL_RE.test(trimmed)) {
    if (!/^https?:\/\//i.test(trimmed)) {
      return {
        href: null,
        isInvalid: true,
        raw: trimmed,
        warning: "Invalid external URL protocol",
      };
    }
  } else if (trimmed.startsWith("//")) {
    candidate = `https:${trimmed}`;
  } else {
    const beforeSlash = trimmed.split(/[/?#]/, 1)[0] ?? "";
    if (!beforeSlash.includes(".") || /\s/.test(trimmed)) {
      return {
        href: null,
        isInvalid: true,
        raw: trimmed,
        warning: "Incomplete or invalid URL",
      };
    }
    candidate = `https://${trimmed}`;
  }

  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      !parsed.hostname ||
      !parsed.hostname.includes(".") ||
      /\s/.test(parsed.href)
    ) {
      return {
        href: null,
        isInvalid: true,
        raw: trimmed,
        warning: "Incomplete or invalid URL",
      };
    }
    return {
      href: parsed.href,
      isInvalid: false,
      raw: trimmed,
      warning: null,
    };
  } catch {
    return {
      href: null,
      isInvalid: true,
      raw: trimmed,
      warning: "Incomplete or invalid URL",
    };
  }
}

/**
 * Normalizes a LinkedIn profile/company URL, including shorthand paths such as
 * `in/jane-doe`, `/in/jane-doe`, or `www.linkedin.com/in/jane-doe`.
 */
export function normalizeLinkedinUrl(
  raw: string | null | undefined,
): ExternalUrlResult {
  if (typeof raw !== "string") {
    return { href: null, isInvalid: false, raw: null, warning: null };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { href: null, isInvalid: false, raw: null, warning: null };
  }

  const normalizedSlugPath = trimmed.replace(/^\/+/, "");
  if (
    /^(in|company|pub)\/[^\s]+$/i.test(normalizedSlugPath)
  ) {
    return normalizeExternalUrl(
      `https://www.linkedin.com/${normalizedSlugPath}`,
    );
  }

  return normalizeExternalUrl(trimmed);
}

export function toSafeExternalHref(
  raw: string | null | undefined,
): string | null {
  return normalizeExternalUrl(raw).href;
}
