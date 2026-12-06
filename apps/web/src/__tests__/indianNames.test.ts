import { describe, expect, it } from "vitest";
import {
  INDIAN_FIRST_NAMES,
  INDIAN_SURNAMES,
  generateCustomerId,
  pickRandomIndianName,
} from "@/data/indianNames";

describe("Indian customer name & CUST-XXXXXX generator", () => {
  it("contains at least 100 unique Indian first names and 50 unique surnames", () => {
    const uniqueFirst = new Set(INDIAN_FIRST_NAMES.map((n) => n.trim().toLowerCase()));
    const uniqueSurnames = new Set(INDIAN_SURNAMES.map((n) => n.trim().toLowerCase()));

    expect(INDIAN_FIRST_NAMES.length).toBeGreaterThanOrEqual(100);
    expect(uniqueFirst.size).toBeGreaterThanOrEqual(100);

    expect(INDIAN_SURNAMES.length).toBeGreaterThanOrEqual(50);
    expect(uniqueSurnames.size).toBeGreaterThanOrEqual(50);
  });

  it("generates customer IDs matching CUST-XXXXXX format", () => {
    for (let i = 0; i < 25; i += 1) {
      const id = generateCustomerId();
      expect(id).toMatch(/^CUST-[A-Z0-9]{6}$/);
    }
  });

  it("picks a valid random full name from local lists and supports deterministic rng", () => {
    const first = pickRandomIndianName(() => 0);
    expect(first.firstName).toBe(INDIAN_FIRST_NAMES[0]);
    expect(first.surname).toBe(INDIAN_SURNAMES[0]);
    expect(first.fullName).toBe(`${INDIAN_FIRST_NAMES[0]} ${INDIAN_SURNAMES[0]}`);
    expect(first.customerId).toBe("CUST-000000");
    expect(first.formattedNameWithId).toBe(`${first.fullName} (${first.customerId})`);

    const second = pickRandomIndianName(() => 0.9999);
    expect(second.firstName).toBe(INDIAN_FIRST_NAMES[INDIAN_FIRST_NAMES.length - 1]);
    expect(second.surname).toBe(INDIAN_SURNAMES[INDIAN_SURNAMES.length - 1]);
    expect(second.customerId).toMatch(/^CUST-[A-Z0-9]{6}$/);
    expect(second.fullName).not.toBe(first.fullName);
  });
});
