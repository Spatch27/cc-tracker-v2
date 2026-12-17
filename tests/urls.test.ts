import { describe, expect, it } from "vitest";
import {
  normalizeExternalUrl,
  normalizeLinkedinUrl,
  toSafeExternalHref,
} from "@/lib/urls";

describe("External URL normalisation (Priority 5)", () => {
  it("normalises protocol-less LinkedIn URLs and shorthand slugs to https://", () => {
    expect(normalizeLinkedinUrl("www.linkedin.com/in/pharmacy2u-cmo")).toEqual({
      href: "https://www.linkedin.com/in/pharmacy2u-cmo",
      isInvalid: false,
      raw: "www.linkedin.com/in/pharmacy2u-cmo",
      warning: null,
    });
    expect(normalizeLinkedinUrl("linkedin.com/in/jane-doe")).toMatchObject({
      href: "https://linkedin.com/in/jane-doe",
      isInvalid: false,
    });
    expect(normalizeLinkedinUrl("in/jane-doe")).toMatchObject({
      href: "https://www.linkedin.com/in/jane-doe",
      isInvalid: false,
    });
    expect(normalizeLinkedinUrl("/in/jane-doe/")).toMatchObject({
      href: "https://www.linkedin.com/in/jane-doe/",
      isInvalid: false,
    });
  });

  it("validates http(s) URLs, prepends https to protocol-less domains, and rejects unsafe/incomplete strings", () => {
    expect(normalizeExternalUrl("https://committedcitizens.co.uk/test")).toMatchObject({
      href: "https://committedcitizens.co.uk/test",
      isInvalid: false,
    });
    expect(normalizeExternalUrl("pharmacy2u.co.uk")).toMatchObject({
      href: "https://pharmacy2u.co.uk/",
      isInvalid: false,
    });
    expect(toSafeExternalHref("javascript:alert(1)")).toBeNull();
    expect(normalizeExternalUrl("javascript:alert(1)")).toMatchObject({
      href: null,
      isInvalid: true,
      warning: "Invalid external URL protocol",
    });
    expect(normalizeExternalUrl("not a url")).toMatchObject({
      href: null,
      isInvalid: true,
      warning: "Incomplete or invalid URL",
    });
    expect(normalizeExternalUrl(null)).toEqual({
      href: null,
      isInvalid: false,
      raw: null,
      warning: null,
    });
  });
});
