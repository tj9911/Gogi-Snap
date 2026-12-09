const tileSize = 384;
const mosaicBlock = 24;
const blurRadius = 12;
const svgNamespace = "http://www.w3.org/2000/svg";

function svg(name, attributes) {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function canvas(width, height) {
  const image = document.createElement("canvas");
  image.width = width;
  image.height = height;
  return image;
}

function mosaic(source, tile, context) {
  const {x, y, width, height} = tile;
  context.drawImage(source, x, y, width, height, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  for (let top = 0; top < height; top += mosaicBlock) {
    const bottom = Math.min(height, top + mosaicBlock);
    for (let left = 0; left < width; left += mosaicBlock) {
      const right = Math.min(width, left + mosaicBlock);
      const count = (bottom - top) * (right - left);
      let red = 0, green = 0, blue = 0;
      for (let row = top; row < bottom; row++) {
        let offset = 4 * (row * width + left);
        for (let column = left; column < right; column++, offset += 4) {
          red += data[offset];
          green += data[offset + 1];
          blue += data[offset + 2];
        }
      }
      context.fillStyle = "rgb(" + [red, green, blue].map(channel => Math.round(channel / count)).join(",") + ")";
      context.fillRect(left, top, right - left, bottom - top);
    }
  }
}

function blur(source, tile, context) {
  const {x, y, width, height} = tile;
  const pad = 3 * blurRadius;
  const left = Math.max(0, x - pad), top = Math.max(0, y - pad);
  const right = Math.min(source.naturalWidth, x + width + pad);
  const bottom = Math.min(source.naturalHeight, y + height + pad);
  const padded = canvas(right - left, bottom - top);
  const filtered = padded.getContext("2d");
  filtered.filter = "blur(" + blurRadius + "px)";
  filtered.drawImage(source, left, top, padded.width, padded.height, 0, 0, padded.width, padded.height);
  context.drawImage(padded, x - left, y - top, width, height, 0, 0, width, height);
  padded.width = padded.height = 1;

  // At the image border the filter samples transparency. Keep its color but cover the original fully.
  if (left === 0 || top === 0 || right === source.naturalWidth || bottom === source.naturalHeight) {
    const pixels = context.getImageData(0, 0, width, height);
    for (let alpha = 3; alpha < pixels.data.length; alpha += 4) pixels.data[alpha] = 255;
    context.putImageData(pixels, 0, 0);
  }
}

export class ImageEffects {
  #source;
  #tiles = new Map();
  #nextMask = 0;
  #scratch = canvas(1, 1);

  constructor(source) {
    this.#source = source;
  }

  create(type, width, anchor) {
    const id = "effect-stroke-" + ++this.#nextMask;
    const mask = svg("mask", {id, maskUnits: "userSpaceOnUse", "mask-type": "alpha"});
    const pathNode = svg("path", {
      fill: "none", stroke: "#fff", "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round"
    });
    mask.append(pathNode);
    const tilesNode = svg("g", {mask: "url(#" + id + ")"});
    const node = svg("g", {});
    node.append(mask, tilesNode);
    return {
      type, width, node, pathNode, mask, tilesNode, points: [anchor], tiles: new Set(),
      bounds: {left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity}
    };
  }

  addSegment(layer, from, to) {
    const source = this.#source;
    const radius = layer.width / 2 + 1;
    const left = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius));
    const top = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius));
    const right = Math.min(source.naturalWidth, Math.ceil(Math.max(from.x, to.x) + radius));
    const bottom = Math.min(source.naturalHeight, Math.ceil(Math.max(from.y, to.y) + radius));
    const b = layer.bounds;
    b.left = Math.min(left, b.left);
    b.top = Math.min(top, b.top);
    b.right = Math.max(right, b.right);
    b.bottom = Math.max(bottom, b.bottom);
    layer.mask.setAttribute("x", b.left);
    layer.mask.setAttribute("y", b.top);
    layer.mask.setAttribute("width", b.right - b.left);
    layer.mask.setAttribute("height", b.bottom - b.top);

    const dx = to.x - from.x, dy = to.y - from.y;
    const distanceSquared = dx * dx + dy * dy;
    const reach = Math.SQRT1_2 * tileSize + radius;
    for (let y = Math.floor(top / tileSize) * tileSize; y < bottom; y += tileSize) {
      for (let x = Math.floor(left / tileSize) * tileSize; x < right; x += tileSize) {
        const vx = x + tileSize / 2 - from.x, vy = y + tileSize / 2 - from.y;
        const along = distanceSquared ? Math.max(0, Math.min(1, (vx * dx + vy * dy) / distanceSquared)) : 0;
        if ((vx - along * dx) ** 2 + (vy - along * dy) ** 2 > reach ** 2) continue;
        const tile = this.#tile(layer.type, x, y);
        if (layer.tiles.has(tile)) continue;
        layer.tiles.add(tile);
        const image = svg("image", {x, y, width: tile.width, height: tile.height});
        layer.tilesNode.append(image);
        tile.url.then(url => { if (url) image.setAttribute("href", url); });
      }
    }
  }

  #tile(type, x, y) {
    const key = type + ":" + x + "," + y;
    let tile = this.#tiles.get(key);
    if (tile) return tile;
    const width = Math.min(tileSize, this.#source.naturalWidth - x);
    const height = Math.min(tileSize, this.#source.naturalHeight - y);
    const image = canvas(width, height);
    tile = {x, y, width, height, image};
    const context = image.getContext("2d", {willReadFrequently: true});
    if (type === "blur") blur(this.#source, tile, context);
    else mosaic(this.#source, tile, context);
    tile.url = new Promise(resolve => image.toBlob(blob => resolve(blob ? URL.createObjectURL(blob) : ""), "image/png"));
    this.#tiles.set(key, tile);
    return tile;
  }

  draw(context, layer, region) {
    const path = new Path2D(layer.pathNode.getAttribute("d"));
    const scratch = this.#scratch;
    for (const {x, y, width, height, image} of layer.tiles) {
      if (x >= region.right || x + width <= region.left || y >= region.bottom || y + height <= region.top) continue;
      scratch.width = width;
      scratch.height = height;
      const mask = scratch.getContext("2d");
      mask.drawImage(image, 0, 0);
      mask.globalCompositeOperation = "destination-in";
      mask.translate(-x, -y);
      if (layer.points.length === 1) {
        const {x: centerX, y: centerY} = layer.points[0];
        mask.beginPath();
        mask.arc(centerX, centerY, layer.width / 2, 0, Math.PI * 2);
        mask.fill();
      } else {
        mask.lineJoin = mask.lineCap = "round";
        mask.lineWidth = layer.width;
        mask.stroke(path);
      }
      context.drawImage(scratch, x, y);
    }
  }
}
