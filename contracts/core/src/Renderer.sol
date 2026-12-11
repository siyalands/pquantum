// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {IRenderer} from "./interfaces/IRenderer.sol";

/// @title Renderer
/// @notice The PQuantum art, "Terminal" (SPEC section 16): one terminal screen per token, built on-chain. The
/// screen shows the session in which the token's lock was broken and its 256-bit seed twice, as a hex dump and as
/// a readout computed from the same 32 bytes. `tokenURI` returns a `data:` URI with the JSON metadata and the SVG.
/// @dev Port of `art/terminal/generator.js`, which is the reference: for every input `tokenURI` equals
/// `PQTerminal.tokenURI(token)` and `contractURI` equals `PQTerminal.contractURI()` byte for byte (differential
/// tests in `test/Renderer.t.sol`, vectors written by `tools/gen_renderer_vectors.js`).
///
/// No owner, no setter, no storage, no upgrade path. The only reference is the immutable `PRIMES` data contract
/// (SPEC 4.3), from which the field prime of the token's level is read. Neither view reverts for any input.
///
/// How the text is built: one region of memory is reserved and the SVG, then the JSON, then the returned URI are
/// written into it front to back through a cursor `p`. Every `_x(p, ...)` helper appends at `p` and returns the
/// new cursor. Constant text of up to 32 bytes is passed as a `bytes32` and its length is taken from its last
/// non-zero byte; the output is printable ASCII, so no text ends in a zero byte.
contract Renderer is IRenderer {
    error BadPrimes();

    /// @dev Code hash of the prime table contract (runtime `0x00 || primes.bin`), as in `Collection`.
    bytes32 internal constant PRIMES_CODEHASH = 0xe0f16b1a85d22e366bfff0b46e3cc30e42e723c7a54ce761c67ee3b2b6240ef3;

    /// @notice The prime table contract of SPEC 4.3 (the same one the collection uses).
    address public immutable PRIMES;

    // ------------------------------------------------------------------------------------------ art data
    // Copied from art/terminal/data/traits.js. Entry i of a packed table is at bits [w*i, w*i + w).

    // Cumulative weights: a slot's value is the number of thresholds that are <= its draw.
    // Tier, 16 bits per threshold, draw from seed bytes 0..1.
    uint256 private constant W_TIER = 30147 | (47842 << 16) | (57672 << 32) | (62915 << 48) | (65209 << 64);
    // Readout, chrome, effect, polarity, cursor, prompt (draws from seed bytes 2..7): 8 bits per threshold,
    // each list closed by a zero byte.
    uint256 private constant W_SLOTS = 0x00_f8eedcc29e66_00_e6c58d_00_f3_00_f8e4b8_00_f1d29f57_00_e2ac66;

    // Palettes, 24 bits per tier: Slate, Phosphor, Amber, Paper, Cobalt, Spectrum.
    uint256 private constant PAL_BG = 0x0c0a13_0a2a9c_e9e3d3_130b02_04110a_14161a;
    uint256 private constant PAL_FG = 0xebe7f4_e6ecff_1c1a17_ffad14_3ee67a_c9ced6;
    uint256 private constant PAL_AC = 0xffffff_ffd84a_c4321f_ffe3a6_c8ffd9_ffffff;
    // Spectrum only: the eight band colours. Its prompt colour is band 0 and its "ok" colour is band 4.
    uint256 private constant BANDS = 0x9a7bff_4aa8ff_3fd0b6_7fdc6a_e6d94a_ffb545_ff8552_ff5c7a;

    // Words of the metadata and the prompt characters, 9 bytes per entry, zero padded.
    bytes private constant NAMES = "Slate\x00\x00\x00\x00Phosphor\x00Amber\x00\x00\x00\x00Paper\x00\x00\x00\x00Cobalt\x00\x00\x00Spectrum\x00"
        "Bits\x00\x00\x00\x00\x00Bytes\x00\x00\x00\x00Nibbles\x00\x00Strip\x00\x00\x00\x00"
        "Bare\x00\x00\x00\x00\x00Rule\x00\x00\x00\x00\x00Bar\x00\x00\x00\x00\x00\x00Frame\x00\x00\x00\x00Double\x00\x00\x00"
        "None\x00\x00\x00\x00\x00ScanlinesGlow\x00\x00\x00\x00\x00CRT\x00\x00\x00\x00\x00\x00"
        "Normal\x00\x00\x00Reverse\x00\x00"
        "Block\x00\x00\x00\x00UnderlineBar\x00\x00\x00\x00\x00\x00Hollow\x00\x00\x00"
        "$\x00\x00\x00\x00\x00\x00\x00\x00>\x00\x00\x00\x00\x00\x00\x00\x00#\x00\x00\x00\x00\x00\x00\x00\x00%\x00\x00\x00\x00\x00\x00\x00\x00]\x00\x00\x00\x00\x00\x00\x00\x00:\x00\x00\x00\x00\x00\x00\x00\x00?\x00\x00\x00\x00\x00\x00\x00\x00"
        "Sealed\x00\x00\x00Fallback\x00Blockhash"
        "Tier\x00\x00\x00\x00\x00Readout\x00\x00Chrome\x00\x00\x00Effect\x00\x00\x00Polarity\x00Cursor\x00\x00\x00Prompt\x00\x00\x00Seed\x00\x00\x00\x00\x00"
        "Level\x00\x00\x00\x00Epoch\x00\x00\x00\x00Minted\x00\x00\x00number\x00\x00\x00date\x00\x00\x00\x00\x00";
    // Index in NAMES of the first value of slot k (8 bits each): tier, readout, chrome, effect, polarity, cursor,
    // prompt, seed state.
    uint256 private constant NAME_BASE =
        0 | (6 << 8) | (10 << 16) | (15 << 24) | (19 << 32) | (21 << 40) | (25 << 48) | (32 << 56);
    uint256 private constant NAME_KEYS = 35; // the eight slot names
    uint256 private constant NAME_NUMBERS = 43; // "Level", "Epoch", "Minted", then "number", "date"

    // The faint slot track behind the readout, 72 bits per readout (Bits, Bytes, Nibbles), 12 bits per field:
    // offset from the top of the readout box, pattern width and height, then y, width and height of the slot.
    uint256 private constant TRACKS = (0 | (20 << 12) | (40 << 24) | (4 << 36) | (14 << 48) | (32 << 60))
        | ((0 | (20 << 12) | (320 << 24) | (0 << 36) | (14 << 48) | (320 << 60)) << 72)
        | ((8 | (40 << 12) | (24 << 24) | (2 << 36) | (34 << 48) | (20 << 60)) << 144);

    // Slots: index into the trait array, and the order of the metadata attributes.
    uint256 private constant TIER = 0;
    uint256 private constant READOUT = 1;
    uint256 private constant CHROME = 2;
    uint256 private constant EFFECT = 3;
    uint256 private constant POLARITY = 4;
    uint256 private constant CURSOR = 5;
    uint256 private constant PROMPT = 6;
    uint256 private constant SEED_STATE = 7; // not a slot: 0 sealed, 1 fallback seed, 2 block hash seed

    string private constant DESCRIPTION =
        "Each PQuantum token is minted by breaking a lock, an elliptic-curve discrete logarithm of the stated size. Its image is that break as a terminal screen, with the token seed as a hex dump and as a readout drawn from the same 32 bytes. Built entirely on-chain.";

    /// @dev Memory reserved for one call; the three texts together stay below 40 KB for any input.
    uint256 private constant RESERVED = 0x10000;
    /// @dev The content of a text run is staged at `p + GAP` while its opening tag is not yet written at `p`
    /// (the tag is at most 75 bytes and `_n` uses up to 78 bytes ahead of where it writes).
    uint256 private constant GAP = 256;
    /// @dev Column argument of `_text` for a run that ends at the right edge of the grid.
    int256 private constant RIGHT = 1000;

    constructor(address primes) {
        if (primes.codehash != PRIMES_CODEHASH) revert BadPrimes();
        PRIMES = primes;
    }

    // ------------------------------------------------------------------------------------------ interface

    /// @inheritdoc IRenderer
    function tokenURI(TokenData calldata token) external view returns (string memory) {
        unchecked {
            bytes memory names = NAMES;
            uint256[8] memory t = _traits(token.revealed, token.fallbackSeed, token.seed);
            uint256 svg = _reserve();
            uint256 p = _svg(svg, token, t, names);

            // JSON, 64 bytes after the SVG (the encoder zeroes one word behind its input)
            uint256 json = p + 64;
            uint256 j = _description(_n(_s(_s(json, '{"name":"PQuantum'), " #"), token.tokenId));
            j = _str(j, ',"image":"data:image/svg+xml;base64,');
            j = _s(_base64(j, svg, p), '","attributes":[');
            // the slots (none while sealed) and the seed state, as text
            for (uint256 k = token.revealed ? 0 : SEED_STATE; k <= SEED_STATE; ++k) {
                j = _s(_s(j, '{"trait_type":"'), _name(names, NAME_KEYS + k));
                j = _s(_s(j, '","value":"'), _name(names, ((NAME_BASE >> (8 * k)) & 0xff) + t[k]));
                j = _s(j, '"},');
            }
            // level, epoch and mint time, as numbers
            for (uint256 k = 0; k < 3; ++k) {
                j = _s(_s(j, '{"trait_type":"'), _name(names, NAME_NUMBERS + k));
                j = _s(_s(j, '","display_type":"'), _name(names, NAME_NUMBERS + (k == 2 ? 4 : 3)));
                j = _n(_s(j, '","value":'), k == 0 ? token.level : k == 1 ? token.epoch : token.mintedAt);
                j = _s(j, k == 2 ? bytes32("}]}") : bytes32("},"));
            }
            _return(json, j);
        }
    }

    /// @inheritdoc IRenderer
    function contractURI() external pure returns (string memory) {
        unchecked {
            uint256 json = _reserve();
            _return(json, _s(_description(_s(json, '{"name":"PQuantum')), "}"));
        }
    }

    /// @dev Closes the name and appends the description, the same for every token and for the collection.
    function _description(uint256 p) private pure returns (uint256) {
        return _s(_str(_s(p, '","description":"'), DESCRIPTION), '"');
    }

    /// @dev Reserves the working memory of a call and returns its start.
    function _reserve() private pure returns (uint256 start) {
        assembly ("memory-safe") {
            start := mload(0x40)
            mstore(0x40, add(start, RESERVED))
        }
    }

    /// @dev Ends the call: returns "data:application/json;base64," and the base64 of memory [json, end) as the
    /// ABI encoding of one string (offset, length, bytes), built 64 bytes behind the JSON.
    function _return(uint256 json, uint256 end) private pure {
        unchecked {
            uint256 out = end + 64;
            end = _base64(_s(out + 64, "data:application/json;base64,"), json, end);
            assembly ("memory-safe") {
                mstore(out, 0x20)
                mstore(add(out, 0x20), sub(end, add(out, 0x40)))
                mstore(end, 0)
                return(out, and(add(sub(end, out), 0x1f), not(0x1f)))
            }
        }
    }

    // ------------------------------------------------------------------------------------------ traits

    /// @dev Value index of every slot after the clash rules (all zero while the token is sealed), then the
    /// seed state. A fallback seed draws nothing (SPEC 13.5, 16.3): it is a function of the commit alone, known
    /// to the miner before the mint, so every slot keeps its base value (index 0: Slate, Bits, Bare, None,
    /// Normal, Block, "$") and only the hex dump and the readout show the seed.
    function _traits(bool revealed, bool fallbackSeed, bytes32 seed) internal pure returns (uint256[8] memory t) {
        unchecked {
            if (!revealed) return t;
            if (fallbackSeed) {
                t[SEED_STATE] = 1;
                return t;
            }
            t[SEED_STATE] = 2;
            uint256 s = uint256(seed);
            // The odd multipliers are bijections on 16 / 8 bits: every draw stays exactly uniform.
            uint256 draw = ((s >> 240) * 40503) & 0xffff;
            for (uint256 w = W_TIER; w != 0; w >>= 16) {
                if (draw >= (w & 0xffff)) ++t[TIER];
            }
            uint256 lists = W_SLOTS;
            for (uint256 k = READOUT; k <= PROMPT; ++k) {
                draw = (((s >> (240 - 8 * k)) & 0xff) * 157) & 0xff;
                for (; lists & 0xff != 0; lists >>= 8) {
                    if (draw >= (lists & 0xff)) ++t[k];
                }
                lists >>= 8;
            }
            // Paper is ink: no effect, no reverse. Spectrum keeps its dark ground. Nothing glows on a lit ground.
            if (t[TIER] == 3) t[EFFECT] = 0;
            if (t[TIER] == 3 || t[TIER] == 5) t[POLARITY] = 0;
            if (t[POLARITY] == 1 && t[EFFECT] >= 2) t[EFFECT] -= 2;
        }
    }

    // ------------------------------------------------------------------------------------------ the screen

    /// @dev Geometry: 1000 x 1000 canvas, 44 x 22 grid of 20 x 40 cells inside a 60 px margin. Column c is at
    /// x = 60 + 20c, the baseline of row r at y = 90 + 40r. The readout box is 640 x 320 at (60, 420).
    function _svg(uint256 p, TokenData calldata token, uint256[8] memory t, bytes memory names)
        private
        view
        returns (uint256)
    {
        unchecked {
            bool revealed = token.revealed;
            uint256 id = token.tokenId;
            uint256 readout = t[READOUT];
            bool glow = t[EFFECT] >= 2;
            bool scan = t[EFFECT] & 1 == 1;
            bool lit = t[POLARITY] == 1; // reversed: dark marks on a lit ground

            // colours: ground, foreground, prompt and cursor, "ok", and the band colours (0 = foreground)
            uint256 bg = (PAL_BG >> (24 * t[TIER])) & 0xffffff;
            uint256 fg = (PAL_FG >> (24 * t[TIER])) & 0xffffff;
            uint256 accent = (PAL_AC >> (24 * t[TIER])) & 0xffffff;
            if (lit) (bg, fg, accent) = (fg, bg, bg);
            uint256 ok = accent;
            uint256 bands = 0;
            if (t[TIER] == 5) {
                bands = BANDS;
                accent = BANDS & 0xffffff;
                ok = (BANDS >> 96) & 0xffffff;
            }
            bytes32 prompt = _name(names, 25 + t[PROMPT]);

            p = _str(p, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">');

            // --- defs: the faint slot track of the readout, the glow filter, the scanline pattern
            if (readout != 3 || glow || scan) {
                p = _s(p, "<defs>");
                if (readout != 3) {
                    uint256 track = TRACKS >> (72 * readout);
                    p = _n(_s(p, '<pattern id="k" x="60" y="'), 420 + (track & 0xfff));
                    p = _n(_s(p, '" width="'), (track >> 12) & 0xfff);
                    p = _n(_s(p, '" height="'), (track >> 24) & 0xfff);
                    p = _n(_str(p, '" patternUnits="userSpaceOnUse"><rect x="3" y="'), (track >> 36) & 0xfff);
                    p = _n(_s(p, '" width="'), (track >> 48) & 0xfff);
                    p = _n(_s(p, '" height="'), (track >> 60) & 0xfff);
                    p = _s(p, '"/></pattern>');
                }
                if (glow) {
                    p = _str(
                        p,
                        '<filter id="g" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>'
                    );
                }
                if (scan) {
                    p = _str(
                        p,
                        '<pattern id="s" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="2"/></pattern>'
                    );
                }
                p = _s(p, "</defs>");
            }

            // --- ground, and the group that carries font and foreground
            p = _fill(_s(p, '<rect width="1000" height="1000"'), bg, false);
            p = _str(
                p,
                "/><g font-family=\"ui-monospace,'SF Mono',Menlo,Consolas,'DejaVu Sans Mono','Liberation Mono','Courier New',monospace\" font-size=\"32\""
            );
            p = _hex(_s(_fill(p, fg, false), ' color="#'), fg, 6);
            p = _s(p, glow ? bytes32('" filter="url(#g)">') : bytes32('">'));

            // --- chrome: nothing, two rules, a reverse-video header bar, a frame, a double frame
            uint256 head = 0; // colour of the header text: 0 = foreground
            if (t[CHROME] == 1) {
                p = _str(
                    p,
                    '<rect x="60" y="108" width="880" height="2" fill-opacity=".5"/><rect x="60" y="890" width="880" height="2" fill-opacity=".5"/>'
                );
            } else if (t[CHROME] == 2) {
                p = _str(p, '<rect x="40" y="56" width="920" height="48"/>');
                head = bg;
            } else if (t[CHROME] != 0) {
                p = t[CHROME] == 3
                    ? _str(p, '<rect x="27" y="27" width="946" height="946"')
                    : _str(p, '<path d="M22 22h956v956h-956zM32 32h936v936h-936z"');
                p = _hex(_s(p, ' fill="none" stroke="#'), fg, 6);
                p = _str(p, '" stroke-width="2" stroke-opacity=".6"/>');
            }

            // --- header
            p = _text(p, 0, 0, _s(p + GAP, "PQUANTUM"), head, false);
            p = _text(p, RIGHT, 0, _n(_s(p + GAP, "#"), id), head, false);

            // --- transcript
            p = _text(p, 0, 2, _s(p + GAP, prompt), accent, false);
            p = _text(p, 2, 2, _n(_s(p + GAP, "pq break "), id), 0, false);
            p = _text(p, 0, 3, _s(p + GAP, "curve"), 0, true);
            p = _text(p, 7, 3, _s(p + GAP, "y^2 = x^3 - 3x + b"), 0, false);
            p = _text(p, 0, 4, _s(p + GAP, "field"), 0, true);
            p = _text(p, 7, 4, _prime(_s(p + GAP, "p = "), token.level), 0, false);
            p = _text(p, 0, 5, _s(p + GAP, "lock"), 0, true);
            p = _text(p, 7, 5, _s(_n(p + GAP, token.level), " bit, prime order"), 0, false);
            p = _text(p, 0, 6, _s(p + GAP, "solve"), 0, true);
            p = _text(p, 7, 6, _s(p + GAP, "k*G = P"), 0, false);
            p = _text(p, RIGHT, 6, _s(p + GAP, "ok"), ok, false);
            p = _text(p, 0, 7, _s(p + GAP, "seed"), 0, true);
            {
                // the reveal target is the block after the mint (SPEC 13.1)
                uint256 c = p + GAP;
                if (t[SEED_STATE] == 1) {
                    c = _s(c, "fallback, commit only");
                } else {
                    c = _n(
                        _s(c, revealed ? bytes32("blockhash ") : bytes32("waits for block ")),
                        uint256(token.mintBlock) + 1
                    );
                }
                p = _text(p, 7, 7, c, 0, false);
            }

            // --- readout: track, live marks, caption
            if (readout != 3) {
                uint256 top = (TRACKS >> (72 * readout)) & 0xfff;
                p = _n(_s(p, '<rect x="60" y="'), 420 + top);
                p = _n(_s(p, '" width="640" height="'), 320 - top);
                p = _s(p, '" fill="url(#k)" fill-opacity="');
                p = _s(p, !revealed ? bytes32('.3"/>') : t[TIER] == 3 || lit ? bytes32('.08"/>') : bytes32('.13"/>'));
            }
            if (revealed) p = _readout(p, readout, uint256(token.seed), bands);
            if (readout != 2) {
                p = _text(
                    p,
                    0,
                    17,
                    _s(
                        _s(p + GAP, "seed."),
                        readout == 0 ? bytes32("bits") : readout == 1 ? bytes32("bytes") : bytes32("strip")
                    ),
                    0,
                    true
                );
                bytes32 caption = "sealed";
                if (revealed) {
                    caption = readout == 0 ? bytes32("32 x 8") : readout == 1 ? bytes32("00..1f") : bytes32("256 bits");
                }
                p = _text(p, readout == 0 ? int256(11) : int256(12), 17, _s(p + GAP, caption), 0, true);
            }

            // --- the seed as a hex dump: offset, then four bytes per row
            for (uint256 i = 0; i < 8; ++i) {
                p = _text(p, 33, 9 + i, _hex(p + GAP, 4 * i, 2), 0, true);
                p = _text(
                    p,
                    36,
                    9 + i,
                    revealed ? _hex(p + GAP, uint256(token.seed) >> (224 - 32 * i), 8) : _s(p + GAP, "--------"),
                    (bands >> (24 * i)) & 0xffffff,
                    false
                );
            }

            // --- prompt, cursor (block, underline, bar, hollow), status line
            p = _text(p, 0, 19, _s(p + GAP, prompt), accent, false);
            if (t[CURSOR] == 3) {
                p = _str(p, '<rect x="101" y="824" width="16" height="32" fill="none" stroke="#');
                p = _s(_hex(p, accent, 6), '" stroke-width="2"/>');
            } else {
                p = _n(_s(p, '<rect x="100" y="'), t[CURSOR] == 1 ? 853 : 823);
                p = _n(_s(p, '" width="'), t[CURSOR] == 2 ? 4 : 18);
                p = _n(_s(p, '" height="'), t[CURSOR] == 1 ? 4 : 34);
                p = _s(_fill(_s(p, '"'), accent, false), "/>");
            }
            p = _text(p, 0, 21, _n(_s(p + GAP, "epoch "), token.epoch), 0, true);
            p = _text(p, RIGHT, 21, _date(p + GAP, token.mintedAt), 0, true);

            // --- close; scanlines lie over everything
            p = _s(p, "</g>");
            if (scan) {
                p = _s(p, '<rect width="1000" height="1000"');
                p = _s(p, ' fill="url(#s)" fill-opacity="');
                p = _s(p, lit ? bytes32('.12"/>') : bytes32('.32"/>'));
            }
            return _s(p, "</svg>");
        }
    }

    /// @dev The live marks of the readout. All four are plain functions of the 32 seed bytes; band b (0..7) is
    /// drawn in its band colour on Spectrum and in the foreground everywhere else.
    function _readout(uint256 p, uint256 readout, uint256 s, uint256 bands) private pure returns (uint256) {
        unchecked {
            // Nibbles: how often each hex digit occurs among the 64, 8 bits per digit
            uint256 counts;
            uint256 groups = 8;
            if (readout == 2) {
                groups = 16;
                for (uint256 i = 0; i < 256; i += 4) {
                    counts += 1 << (8 * ((s >> i) & 15));
                }
            }
            for (uint256 g = 0; g < groups; ++g) {
                uint256 q = _s(p, '<path d="');
                if (readout == 0) {
                    // Bits: row g is seed bytes 4g..4g+3, most significant bit left; a lit slot is a one
                    for (uint256 c = 0; c < 32; ++c) {
                        if ((s >> (255 - 32 * g - c)) & 1 == 1) {
                            q = _s(_at(q, 126 + 40 * c, 424 + 40 * g), "h14v32h-14z");
                        }
                    }
                } else if (readout == 1) {
                    // Bytes: one bar per byte, 5..320 px high
                    for (uint256 i = 4 * g; i < 4 * g + 4; ++i) {
                        uint256 h = 5 * ((((s >> (248 - 8 * i)) & 0xff) >> 2) + 1);
                        q = _s(_n(_s(_at(q, 126 + 40 * i, 740 - h), "h14v"), h), "h-14z");
                    }
                } else if (readout == 2) {
                    // Nibbles: one block per occurrence of digit g, at most 13
                    uint256 n = (counts >> (8 * g)) & 0xff;
                    for (uint256 j = 0; j < n && j < 13; ++j) {
                        q = _s(_at(q, 126 + 80 * g, 718 - 24 * j), "h34v20h-34z");
                    }
                } else {
                    // Strip: the 256 bits as bars 2.5 px wide, runs of ones merged
                    uint256 run = 0;
                    for (uint256 i = 0; i <= 32; ++i) {
                        if (i < 32 && (s >> (255 - 32 * g - i)) & 1 == 1) {
                            ++run;
                        } else if (run != 0) {
                            q = _half(_s(_at(q, 120 + 5 * (32 * g + i - run), 420), "h"), 5 * run);
                            q = _s(_half(_s(q, "v320h-"), 5 * run), "z");
                            run = 0;
                        }
                    }
                }
                // nothing drawn: no path. Otherwise close it, in the band colour (Nibbles: two digits per band)
                if (q != p + 9) p = _s(_fill(_s(q, '"'), (bands >> (24 * (g * 8 / groups))) & 0xffffff, false), "/>");
            }
            if (readout == 2) {
                // the axis of the histogram: the sixteen digits
                for (uint256 i = 0; i < 16; ++i) {
                    p = _n(_s(p, '<text x="'), 80 + 40 * i);
                    p = _str(p, '" y="770" text-anchor="middle" fill-opacity=".5">');
                    p = _s(_hex(p, i, 1), "</text>");
                }
            }
            return p;
        }
    }

    // ------------------------------------------------------------------------------------------ SVG atoms

    /// @dev One text run on the grid, as generator.js `T`: its content is staged at [p + GAP, c) and is `n`
    /// characters of 20 px. `col == RIGHT` ends the run at column 44. A run that is exactly ">" (a prompt) is
    /// the only content of the whole screen that needs escaping.
    function _text(uint256 p, int256 col, uint256 row, uint256 c, uint256 fill, bool dim)
        private
        pure
        returns (uint256)
    {
        unchecked {
            uint256 n = c - p - GAP;
            if (col == RIGHT) return _text(p, 44 - int256(n), row, c, fill, dim);
            int256 x = 60 + 20 * col;
            p = _s(p, '<text x="');
            if (x < 0) {
                p = _s(p, "-");
                x = -x;
            }
            p = _n(p, uint256(x));
            p = _n(_s(p, '" y="'), 90 + 40 * row);
            p = _n(_s(p, '" textLength="'), 20 * n);
            p = _s(_fill(_s(p, '"'), fill, dim), ">");
            bytes32 first;
            assembly ("memory-safe") {
                first := mload(sub(c, n))
                mcopy(p, sub(c, n), n)
            }
            p = n == 1 && first[0] == bytes1(">") ? _s(p, "&gt;") : p + n;
            return _s(p, "</text>");
        }
    }

    /// @dev ` fill="#rrggbb"` unless `colour` is 0 (inherit the foreground), ` fill-opacity=".5"` if `dim`.
    function _fill(uint256 p, uint256 colour, bool dim) private pure returns (uint256) {
        if (colour != 0) p = _s(_hex(_s(p, ' fill="#'), colour, 6), '"');
        if (dim) p = _s(p, ' fill-opacity=".5"');
        return p;
    }

    /// @dev "M x y" of a path, x given in half pixels: "N" or "N.5".
    function _at(uint256 p, uint256 halves, uint256 y) private pure returns (uint256) {
        return _n(_s(_half(_s(p, "M"), halves), " "), y);
    }

    /// @dev A whole or half number of pixels, given in half pixels.
    function _half(uint256 p, uint256 halves) private pure returns (uint256) {
        p = _n(p, halves >> 1);
        if (halves & 1 == 1) p = _s(p, ".5");
        return p;
    }

    // ------------------------------------------------------------------------------------------ values

    /// @dev "0x" and the field prime of `level`: whole up to 16 hex digits, else the first 7, "..", the last 7.
    /// The prime of level b has exactly b bits (SPEC 4.3), so its length is known without looking at it.
    /// Nothing for a level that has no prime (cannot come from the collection).
    function _prime(uint256 p, uint256 level) private view returns (uint256) {
        unchecked {
            if (level < 40 || level > 256) return p;
            address table = PRIMES;
            uint256 prime;
            assembly ("memory-safe") {
                extcodecopy(table, 0, add(1, shl(5, sub(level, 40))), 32)
                prime := mload(0)
            }
            uint256 digits = (level + 3) >> 2;
            p = _s(p, "0x");
            if (digits <= 16) return _hex(p, prime, digits);
            p = _s(_hex(p, prime >> (4 * digits - 28), 7), "..");
            return _hex(p, prime, 7);
        }
    }

    /// @dev Unix seconds as "YYYY-MM-DD HH:MM UTC" (civil-from-days).
    function _date(uint256 p, uint256 ts) private pure returns (uint256) {
        unchecked {
            uint256 z = ts / 86400 + 719468;
            uint256 doe = z % 146097;
            uint256 yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
            uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
            uint256 mp = (5 * doy + 2) / 153;
            uint256 m = mp < 10 ? mp + 3 : mp - 9;
            p = _n(p, yoe + (z / 146097) * 400 + (m <= 2 ? 1 : 0));
            // month, day, hour, minute: a separator and two digits each
            uint256 parts =
                m | ((doy - (153 * mp + 2) / 5 + 1) << 8) | (((ts % 86400) / 3600) << 16) | (((ts % 3600) / 60) << 24);
            for (uint256 i = 0; i < 4; ++i) {
                uint256 v = (parts >> (8 * i)) & 0xff;
                p = _s(p, bytes32("-- :") << (8 * i) & bytes32(bytes1(0xff)));
                p = _n(v < 10 ? _s(p, "0") : p, v);
            }
            return _s(p, " UTC");
        }
    }

    /// @dev Entry `i` of NAMES, as text for `_s`.
    function _name(bytes memory names, uint256 i) private pure returns (bytes32 name) {
        assembly ("memory-safe") {
            name := and(mload(add(add(names, 0x20), mul(i, 9))), shl(184, 0xffffffffffffffffff))
        }
    }

    // ------------------------------------------------------------------------------------------ writers

    /// @dev Appends the bytes of `text` up to its last non-zero byte (1 to 32 bytes).
    function _s(uint256 p, bytes32 text) private pure returns (uint256 q) {
        assembly ("memory-safe") {
            mstore(p, text)
            // text ^ (text - 1) has every bit set from the lowest set bit of `text` down, so it has bit 0 set in
            // exactly the trailing zero bytes and the last non-zero byte; multiplying sums those bits.
            let ones := 0x0101010101010101010101010101010101010101010101010101010101010101
            q := add(p, sub(33, shr(248, mul(and(xor(text, sub(text, 1)), ones), ones))))
        }
    }

    /// @dev Appends a string of any length.
    function _str(uint256 p, string memory text) private pure returns (uint256 q) {
        assembly ("memory-safe") {
            let n := mload(text)
            mcopy(p, add(text, 0x20), n)
            q := add(p, n)
        }
    }

    /// @dev Appends `v` in decimal. Writes the digits right to left ending 78 bytes ahead, then moves them.
    function _n(uint256 p, uint256 v) private pure returns (uint256 q) {
        assembly ("memory-safe") {
            let end := add(p, 78)
            let e := end
            for {} 1 {} {
                e := sub(e, 1)
                mstore8(e, add(48, mod(v, 10)))
                v := div(v, 10)
                if iszero(v) { break }
            }
            mcopy(p, e, sub(end, e))
            q := add(p, sub(end, e))
        }
    }

    /// @dev Appends the low `digits` hex digits of `v`, lower case.
    function _hex(uint256 p, uint256 v, uint256 digits) private pure returns (uint256 q) {
        assembly ("memory-safe") {
            q := add(p, digits)
            for { let e := q } gt(e, p) {} {
                e := sub(e, 1)
                mstore8(e, byte(and(v, 15), "0123456789abcdef"))
                v := shr(4, v)
            }
        }
    }

    /// @dev Appends the base64 (standard alphabet, padded) of memory [src, end). Zeroes the word at `end`.
    function _base64(uint256 p, uint256 src, uint256 end) private pure returns (uint256 q) {
        assembly ("memory-safe") {
            let free := mload(0x40)
            mstore(end, 0)
            mstore(0x1f, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef")
            mstore(0x3f, "ghijklmnopqrstuvwxyz0123456789+/")
            q := p
            for {} lt(src, end) {} {
                let w := mload(sub(src, 29)) // the next three bytes are its low three
                src := add(src, 3)
                mstore8(q, mload(shr(18, and(w, 0xffffff))))
                mstore8(add(q, 1), mload(and(shr(12, w), 0x3f)))
                mstore8(add(q, 2), mload(and(shr(6, w), 0x3f)))
                mstore8(add(q, 3), mload(and(w, 0x3f)))
                q := add(q, 4)
            }
            // one "=" for each byte read past the end
            if gt(src, end) {
                mstore8(sub(q, 1), 0x3d)
                if eq(src, add(end, 2)) { mstore8(sub(q, 2), 0x3d) }
            }
            mstore(0x40, free)
        }
    }
}
