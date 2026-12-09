export function fraction(offset, size) {
  return size > 0 ? Math.max(0, Math.min(1, offset / size)) : 0;
}

export function pixels(a, b, width, height) {
  if (!a || !b || a.x === b.x || a.y === b.y) return null;
  const x = Math.floor(Math.min(a.x,b.x) * width);
  const y = Math.floor(Math.min(a.y,b.y) * height);
  const right = Math.min(width, Math.ceil(Math.max(a.x,b.x) * width));
  const bottom = Math.min(height, Math.ceil(Math.max(a.y,b.y) * height));
  return right > x && bottom > y ? {x,y,w:right-x,h:bottom-y} : null;
}
