// PQuantum "Terminal" trait tables.
// Every slot is drawn from fixed seed bytes (seed = 32 bytes, s[0] is the most significant byte).
// A slot value is chosen by walking the cumulative weights: first entry whose running sum exceeds the draw.
// Weights of a slot sum to its `of` (65536 for the tier, 256 for everything else), so there is no modulo bias.
var PQ_TRAITS = {
  // tier: draw = s[0]*256 + s[1]
  tier: {
    bytes: [0, 1], of: 65536,
    values: [
      // bg / fg / accent are the only colours of a monochrome tier. dim text = fg at 50 % opacity.
      { name: "Slate",    weight: 30147, bg: "#14161a", fg: "#c9ced6", accent: "#ffffff" },
      { name: "Phosphor", weight: 17695, bg: "#04110a", fg: "#3ee67a", accent: "#c8ffd9" },
      { name: "Amber",    weight:  9830, bg: "#130b02", fg: "#ffad14", accent: "#ffe3a6" },
      { name: "Paper",    weight:  5243, bg: "#e9e3d3", fg: "#1c1a17", accent: "#c4321f" },
      { name: "Cobalt",   weight:  2294, bg: "#0a2a9c", fg: "#e6ecff", accent: "#ffd84a" },
      { name: "Spectrum", weight:   327, bg: "#0c0a13", fg: "#ebe7f4", accent: "#ffffff" }
    ]
  },
  // Spectrum only: eight band colours for the readout and the seed dump, plus prompt and ok.
  spectrum: {
    bands: ["#ff5c7a", "#ff8552", "#ffb545", "#e6d94a", "#7fdc6a", "#3fd0b6", "#4aa8ff", "#9a7bff"],
    prompt: "#ff5c7a", ok: "#7fdc6a"
  },
  readout:  { bytes: [2], of: 256, values: [
      { name: "Bits",    weight: 102 },   // 32 x 8 slot matrix, the seed bit for bit
      { name: "Bytes",   weight:  70 },   // 32 level bars, one per byte
      { name: "Nibbles", weight:  54 },   // histogram of the 64 hex digits
      { name: "Strip",   weight:  30 } ]  // all 256 bits as one barcode strip
  },
  chrome:   { bytes: [3], of: 256, values: [
      { name: "Bare",  weight: 87 },
      { name: "Rule",  weight: 72 },
      { name: "Bar",   weight: 51 },
      { name: "Frame", weight: 31 },
      { name: "Double", weight: 15 } ]
  },
  effect:   { bytes: [4], of: 256, values: [
      { name: "None",      weight: 184 },
      { name: "Scanlines", weight:  44 },
      { name: "Glow",      weight:  20 },
      { name: "CRT",       weight:   8 } ]   // scanlines + glow
  },
  polarity: { bytes: [5], of: 256, values: [
      { name: "Normal",  weight: 243 },
      { name: "Reverse", weight:  13 } ]
  },
  cursor:   { bytes: [6], of: 256, values: [
      { name: "Block",     weight: 141 },
      { name: "Underline", weight:  56 },
      { name: "Bar",       weight:  33 },
      { name: "Hollow",    weight:  26 } ]
  },
  prompt:   { bytes: [7], of: 256, values: [
      { name: "$", weight: 102 },
      { name: ">", weight:  56 },
      { name: "#", weight:  36 },
      { name: "%", weight:  26 },
      { name: "]", weight:  18 },
      { name: ":", weight:  10 },
      { name: "?", weight:   8 } ]
  }
};
if (typeof module !== "undefined") module.exports = PQ_TRAITS;
