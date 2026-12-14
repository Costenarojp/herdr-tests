import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { subtotal, discount, shipping, formatPrice } from "../src/cart.js";

describe("subtotal", () => {
  it("adds price times quantity", () => {
    assert.equal(subtotal([{ price: 10, quantity: 2 }, { price: 5, quantity: 1 }]), 25);
  });
  it("is zero for an empty cart", () => {
    assert.equal(subtotal([]), 0);
  });
});

describe("discount", () => {
  it("takes 10% off with TEN", () => {
    assert.equal(discount(200, "TEN"), 20);
  });
  it("takes half off with HALF", () => {
    assert.equal(discount(200, "HALF"), 100);
  });
  it("ignores unknown codes", () => {
    assert.equal(discount(200, "NOPE"), 0);
  });
});

describe("shipping", () => {
  it("charges below 100", () => {
    assert.equal(shipping(99.99), 9.9);
  });
  it("is free from 100", () => {
    assert.equal(shipping(100), 0);
  });
  it("is free above 100", () => {
    assert.equal(shipping(250), 0);
  });
});

describe("formatPrice", () => {
  it("shows two decimals", () => {
    assert.equal(formatPrice(3), "$3.00");
  });
  it.skip("uses the locale's currency", () => {});
});
