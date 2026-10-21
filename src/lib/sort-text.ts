// Hermes constructs a native collator for every String.localeCompare call.
// Reuse the device's default collation while sorting thousands of names.
let collator: Intl.Collator | undefined;

export function compareText(left: string, right: string): number {
  if (left === right) return 0;
  collator ??= new Intl.Collator();
  return collator.compare(left, right);
}
