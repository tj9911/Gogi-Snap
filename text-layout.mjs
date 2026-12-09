export const textFamily = 'Tahoma, "Leelawadee UI", sans-serif';
const words = new Intl.Segmenter("th", {granularity: "word"});
const graphemes = new Intl.Segmenter("th", {granularity: "grapheme"});
const measuring = document.createElement("canvas").getContext("2d");

export function textFont(layer) {
  return (layer.italic ? "italic " : "") + (layer.bold ? "700 " : "400 ") + layer.size + "px " + textFamily;
}

export function textOutline(color) {
  const rgb = Number.parseInt(color.slice(1), 16);
  const brightness = ((rgb >> 16) * 299 + ((rgb >> 8) & 255) * 587 + (rgb & 255) * 114) / 1000;
  return brightness >= 180 ? "#10202a" : "#ffffff";
}

export function textLayout(layer) {
  measuring.font = textFont(layer);
  const width = text => measuring.measureText(text).width;
  const lines = [];
  for (const paragraph of layer.text.split("\n")) {
    let line = "";
    for (const {segment: word} of words.segment(paragraph)) {
      if (width(line + word) <= layer.w) {
        line += word;
        continue;
      }
      if (line) {
        lines.push(line.trimEnd());
        line = "";
        if (!word.trim()) continue;
      }
      if (width(word) <= layer.w) {
        line = word;
        continue;
      }
      for (const {segment: character} of graphemes.segment(word)) {
        if (line && width(line + character) > layer.w) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
    }
    lines.push(line.trimEnd());
  }
  const lineHeight = 1.35 * layer.size;
  return {
    height: lineHeight * lines.length,
    outlineWidth: Math.max(1.5, layer.size * 0.09),
    underlineWidth: Math.max(1, layer.size * 0.07),
    lines: lines.map((text, i) => ({
      text,
      width: width(text),
      y: layer.y + layer.size + i * lineHeight,
      underlineY: layer.y + layer.size * 1.14 + i * lineHeight
    }))
  };
}
