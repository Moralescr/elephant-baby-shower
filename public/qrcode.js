/**
 * Compact Pure-JS QR Code SVG Generator (Byte mode, Error Correction Level L, Versions 1-6)
 */
(function (global) {
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = (x << 1) ^ (x & 128 ? 0x11d : 0);
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    return a && b ? EXP[LOG[a] + LOG[b]] : 0;
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const msg = new Uint8Array(data.length + ecLen);
    msg.set(data);
    for (let i = 0; i < data.length; i++) {
      const coef = msg[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          msg[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return msg.slice(data.length);
  }

  const VERSIONS = [
    null,
    { totalData: 19, ecLen: 7, align: [] },
    { totalData: 34, ecLen: 10, align: [6, 18] },
    { totalData: 55, ecLen: 15, align: [6, 22] },
    { totalData: 80, ecLen: 20, align: [6, 26] },
    { totalData: 108, ecLen: 26, align: [6, 30] },
    { totalData: 136, ecLen: 18, blocks: 2, align: [6, 34] }
  ];

  function encodeUTF8(str) {
    return new TextEncoder().encode(str);
  }

  function generateMatrix(text) {
    const bytes = encodeUTF8(text);
    let ver = 1;
    while (ver < VERSIONS.length && bytes.length + 2 > VERSIONS[ver].totalData) {
      ver++;
    }
    if (ver >= VERSIONS.length) ver = VERSIONS.length - 1;
    const vInfo = VERSIONS[ver];

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);
    for (let i = 0; i < 4 && bits.length < vInfo.totalData * 8; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataWords = new Uint8Array(vInfo.totalData);
    for (let i = 0; i < bits.length / 8; i++) {
      let byte = 0;
      for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
      dataWords[i] = byte;
    }
    let padIdx = bits.length / 8;
    let toggle = true;
    while (padIdx < vInfo.totalData) {
      dataWords[padIdx++] = toggle ? 0xec : 0x11;
      toggle = !toggle;
    }

    let finalCodewords;
    if (vInfo.blocks === 2) {
      const half = vInfo.totalData / 2;
      const b1 = dataWords.slice(0, half);
      const b2 = dataWords.slice(half);
      const ec1 = rsEncode(b1, vInfo.ecLen);
      const ec2 = rsEncode(b2, vInfo.ecLen);
      finalCodewords = [];
      for (let i = 0; i < half; i++) finalCodewords.push(b1[i], b2[i]);
      for (let i = 0; i < vInfo.ecLen; i++) finalCodewords.push(ec1[i], ec2[i]);
    } else {
      const ec = rsEncode(dataWords, vInfo.ecLen);
      finalCodewords = [...dataWords, ...ec];
    }

    const size = 17 + ver * 4;
    const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));

    function setMod(r, c, val) {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        grid[r][c] = val ? 1 : 0;
        reserved[r][c] = 1;
      }
    }

    function placeFinder(row, col) {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const isBorder = r === -1 || r === 7 || c === -1 || c === 7;
          const isOuter = r === 0 || r === 6 || c === 0 || c === 6;
          const isInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          setMod(row + r, col + c, !isBorder && (isOuter || isInner));
        }
      }
    }

    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    const align = vInfo.align;
    for (let r of align) {
      for (let c of align) {
        if (reserved[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const onEdge = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setMod(r + dr, c + dc, onEdge);
          }
        }
      }
    }

    for (let i = 8; i < size - 8; i++) {
      if (!reserved[6][i]) setMod(6, i, i % 2 === 0);
      if (!reserved[i][6]) setMod(i, 6, i % 2 === 0);
    }

    setMod(size - 8, 8, 1);
    for (let i = 0; i < 9; i++) {
      if (!reserved[8][i]) reserved[8][i] = 1;
      if (!reserved[i][8]) reserved[i][8] = 1;
    }
    for (let i = 0; i < 8; i++) {
      if (!reserved[8][size - 1 - i]) reserved[8][size - 1 - i] = 1;
      if (!reserved[size - 1 - i][8]) reserved[size - 1 - i][8] = 1;
    }

    const allBits = [];
    for (const byte of finalCodewords) {
      for (let b = 7; b >= 0; b--) allBits.push((byte >> b) & 1);
    }
    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? size - 1 - vert : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (!reserved[r][c]) {
            const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
            grid[r][c] = (r + c) % 2 === 0 ? bit ^ 1 : bit;
          }
        }
      }
      upward = !upward;
    }

    const fmt = 0x77c4;
    const fmtCoords1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    for (let i = 0; i < 15; i++) {
      const bit = (fmt >> i) & 1;
      const [r, c] = fmtCoords1[i];
      grid[r][c] = bit;
      if (i < 8) grid[8][size - 1 - i] = bit;
      else grid[size - 15 + i][8] = bit;
    }

    return grid;
  }

  function renderQrSvg(text) {
    const matrix = generateMatrix(text);
    const n = matrix.length;
    const margin = 2;
    const total = n + margin * 2;
    let paths = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c] === 1) {
          paths += `M${c + margin},${r + margin}h1v1h-1z`;
        }
      }
    }
    return `<svg viewBox="0 0 ${total} ${total}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" role="img" aria-label="Código QR para ${text}">
      <rect width="${total}" height="${total}" fill="#ffffff" rx="1.5"/>
      <path d="${paths}" fill="#3d3442"/>
    </svg>`;
  }

  global.renderQrSvg = renderQrSvg;
})(window);

