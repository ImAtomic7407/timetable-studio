import { describe, expect, it } from "vitest";
import { looksLikeCard } from "./cardText";

describe("looksLikeCard", () => {
  it("takes a staff card and a student's code", () => {
    expect(looksLikeCard("CTS1:abc.def")).toBe(true);
    expect(looksLikeCard("0123456789ABCDEFGHJKMNPQRST")).toBe(true);
    expect(looksLikeCard(" 0123456789abcdefghjkmnpqrst ")).toBe(true);
  });

  it("leaves anything else alone", () => {
    expect(looksLikeCard("")).toBe(false);
    expect(looksLikeCard("hello")).toBe(false);
    expect(looksLikeCard("0123456789ABCDEFGH")).toBe(false);
    expect(looksLikeCard("0123456789ABCDEFGHJKMNPQRS-")).toBe(false);
  });
});
