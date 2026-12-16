import { describe, expect, it } from "vitest";
import {
  getDefaultLogBuyingSignal,
  getProposalDiffRows,
  getSnapshotDisplayFields,
  hasRealFolkRecordId,
  isCreatePersonProposalRecord,
  isLikelySameBrandCompanyMove,
  isNewPlaceholderId,
} from "@/lib/governance/review-diff";
import { matchesProposalOwnerFilter } from "@/lib/governance/review-context";

describe("Review Queue diff helper", () => {
  it("only shows actually proposed fields when a full base snapshot is present", () => {
    const result = getProposalDiffRows({
      baseSnapshotJson: {
        email: "jo_monro@stannah.co.uk",
        fullName: "Jo Monro",
        jobTitle: "Head of Marketing and Customer Experience",
        updatedAt: "2026-12-15T11:07:12.889Z",
        linkedinUrl: "https://www.linkedin.com/in/jomonro",
        folkPersonId: "per_3a0ad7d3-48d4-490f-8d43-198c9dcfd978",
      },
      proposedChangesJson: {
        description:
          "15 Dec 2026: Head of Marketing & Customer Experience, Stannah Group.",
      },
    });

    expect(result.unchangedFieldCount).toBe(4);
    expect(result.rows).toEqual([
      {
        field: "description",
        beforeValue: undefined,
        hasProposedValue: true,
        proposedValue:
          "15 Dec 2026: Head of Marketing & Customer Experience, Stannah Group.",
        isClearingValue: false,
      },
    ]);
  });

  it("flags explicit clearing of non-empty values", () => {
    const result = getProposalDiffRows({
      baseSnapshotJson: {
        jobTitle: "CMO",
        emails: ["cmo@example.com"],
        description: "Existing notes",
      },
      proposedChangesJson: {
        jobTitle: null,
        emails: [],
        description: "   ",
      },
    });

    expect(result.unchangedFieldCount).toBe(0);
    expect(result.rows.map((r) => [r.field, r.isClearingValue])).toEqual([
      ["jobTitle", true],
      ["emails", true],
      ["description", true],
    ]);
  });

  it("does not flag clearing when the before value was already empty or missing", () => {
    const result = getProposalDiffRows({
      baseSnapshotJson: {
        jobTitle: null,
        emails: [],
      },
      proposedChangesJson: {
        jobTitle: null,
        emails: [],
        description: null,
      },
    });

    expect(result.rows.every((r) => r.isClearingValue === false)).toBe(true);
  });

  it("filters out underscore-prefixed internal keys", () => {
    const result = getProposalDiffRows({
      baseSnapshotJson: {
        _internalBase: "hidden",
        fullName: "Alex Robertson",
      },
      proposedChangesJson: {
        _operation: "person_company_move",
        _companyName: "McArthurGlen",
        jobTitle: "CMO",
      },
    });

    expect(result.rows.map((r) => r.field)).toEqual(["jobTitle"]);
    expect(result.unchangedFieldCount).toBe(1);
    expect(
      getSnapshotDisplayFields({
        _internal: "hidden",
        fullName: "Alex Robertson",
        updatedAt: "2026-12-15T11:00:00Z",
        createdAt: "2026-12-01T10:00:00Z",
      }),
    ).toEqual(["fullName"]);
  });

  it("falls back to snapshot keys when proposedChangesJson has no public keys", () => {
    const result = getProposalDiffRows({
      baseSnapshotJson: {
        fullName: "Jo Monro",
        email: "jo_monro@stannah.co.uk",
      },
      proposedChangesJson: {
        _operation: "broken_folk_link",
      },
    });

    expect(result.rows).toEqual([
      {
        field: "fullName",
        beforeValue: "Jo Monro",
        hasProposedValue: false,
        proposedValue: undefined,
        isClearingValue: false,
      },
      {
        field: "email",
        beforeValue: "jo_monro@stannah.co.uk",
        hasProposedValue: false,
        proposedValue: undefined,
        isClearingValue: false,
      },
    ]);
  });

  it("recognizes placeholder IDs like 'new', 'new:slug', 'new_person', and '_operation: create_person'", () => {
    expect(isNewPlaceholderId("new")).toBe(true);
    expect(isNewPlaceholderId("NEW")).toBe(true);
    expect(isNewPlaceholderId("new:alex-robertson")).toBe(true);
    expect(isNewPlaceholderId("new_person")).toBe(true);
    expect(isNewPlaceholderId("new-1")).toBe(true);
    expect(isNewPlaceholderId("create")).toBe(true);
    expect(isNewPlaceholderId("per_123")).toBe(false);
    expect(isNewPlaceholderId(null)).toBe(false);

    expect(hasRealFolkRecordId("per_123")).toBe(true);
    expect(hasRealFolkRecordId("new")).toBe(false);
    expect(hasRealFolkRecordId(null)).toBe(false);

    expect(
      isCreatePersonProposalRecord({
        targetSystem: "folk",
        entityType: "person",
        folkRecordId: null,
        entityId: "new",
        proposedChangesJson: { fullName: "New CMO" },
      }),
    ).toBe(true);

    expect(
      isCreatePersonProposalRecord({
        targetSystem: "folk",
        entityType: "person",
        folkRecordId: "new",
        entityId: "new",
        proposedChangesJson: { fullName: "New CMO" },
      }),
    ).toBe(true);

    expect(
      isCreatePersonProposalRecord({
        targetSystem: "folk",
        entityType: "person",
        folkRecordId: "per_123",
        entityId: "per_123",
        proposedChangesJson: { _operation: "create_person", fullName: "Existing" },
      }),
    ).toBe(false);
  });

  it("identifies same-brand Folk duplicate/subsidiary company moves cleanly", () => {
    expect(isLikelySameBrandCompanyMove("Hiscox UK", "Hiscox")).toBe(true);
    expect(isLikelySameBrandCompanyMove("Just Group PLC", "Just")).toBe(true);
    expect(isLikelySameBrandCompanyMove("The Adaptivist Group", "Adaptivist")).toBe(true);
    expect(isLikelySameBrandCompanyMove("Liberty", "Liberty London")).toBe(true);

    expect(isLikelySameBrandCompanyMove("McArthurGlen", "Newcastle United")).toBe(false);
    expect(isLikelySameBrandCompanyMove("Barclays", "Barclaycard")).toBe(false);
    expect(isLikelySameBrandCompanyMove(null, "Hiscox")).toBe(false);
  });

  it("defaults buying signal logging off for existing Gold contact mapping and same-brand moves", () => {
    expect(
      getDefaultLogBuyingSignal({
        baseSnapshotJson: {},
        proposedChangesJson: { _operation: "new_gold_list_contact" },
      }),
    ).toBe(false);

    expect(
      getDefaultLogBuyingSignal({
        baseSnapshotJson: { companyName: "McArthurGlen" },
        proposedChangesJson: {
          _operation: "person_company_move",
          companyName: "Newcastle United",
        },
      }),
    ).toBe(true);

    expect(
      getDefaultLogBuyingSignal({
        baseSnapshotJson: { companyName: "Hiscox UK" },
        proposedChangesJson: {
          _operation: "person_company_move",
          companyName: "Hiscox",
        },
      }),
    ).toBe(false);
  });

  it("filters Review Queue proposals cleanly by founder ownership while preserving shared items", () => {
    expect(matchesProposalOwnerFilter(["user_tim"], "all")).toBe(true);
    expect(matchesProposalOwnerFilter(["user_tim"], "user_tim")).toBe(true);
    expect(matchesProposalOwnerFilter(["user_tim"], "user_ben")).toBe(false);
    expect(matchesProposalOwnerFilter(["user_tim", "user_ben"], "user_ben")).toBe(true);
    expect(matchesProposalOwnerFilter([], "user_ben")).toBe(true);
    expect(matchesProposalOwnerFilter(undefined, "user_ben")).toBe(true);
  });
});
