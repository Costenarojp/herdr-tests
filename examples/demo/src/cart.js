// A tiny shopping cart, with two bugs left in on purpose for the demo.
export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
}

export function discount(total, code) {
  if (code === "TEN") return total * 0.1;
  if (code === "HALF") return total * 0.2; // bug: should be half
  return 0;
}

export function shipping(total) {
  return total > 100 ? 0 : 9.9; // bug: free shipping starts at 100, inclusive
}

export function formatPrice(value) {
  return `$${value.toFixed(2)}`;
}
