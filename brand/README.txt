PQUANTUM BRAND SET, v1 (2026-12-11)
For the X account @pquantumxyz and anything else that carries the name. Everything is in English.
Start with sheet.png: it shows the whole system on one board.

1. THE IDEA
-----------
Direction chosen: FIELD (A in directions.png; B cursor monogram, C bracketed gauge and D textbook curve
were sketched and dropped).

The mark is not a drawing of anything. It is every point of the elliptic curve y² = x³ − 3x + 6 over the
field of 7 elements, plotted on a 7 × 7 grid with y running from −3 to +3. It is the same family of curves
the contract uses (a = −3, a prime p with p ≡ 3 mod 4), and with the point at infinity it has 11 points, a
prime order, which is what makes a lock valid. A prime order also means no point on the middle row, so the
shape is split in two; it happens to read as a terminal prompt. One cell is red: the lock point.

Why this one: it is the only direction that is the project itself rather than a picture of it, it is built
from the same square cells as a terminal screen (the world the NFTs live in), it needs no font, and it
survives a 48 px circle. B was the most legible but says only "terminal"; C looks like any chart icon;
D is the diagram every cryptography library already uses and falls apart below 48 px.

2. LOGO  (logo/)
----------------
Every logo file exists as SVG (outlined, no font needed, background in a <rect id="background"> you can
delete), as PNG on its ground, and as PNG with a transparent background.

  mark-on-dark / mark-on-light                    the mark: ten cells, 6 wide × 7 high
  mark-field-on-dark / mark-field-on-light        the mark on its whole 7 × 7 field with idle dots; 96 px and up
  wordmark-on-dark / wordmark-on-light            "PQuantum": PQ in Plex Mono Bold, uantum in Regular
  lockup-on-dark / lockup-on-light                mark + wordmark, horizontal (the default logo)
  lockup-stacked-on-dark / lockup-stacked-on-light    mark above wordmark
  token-pq-on-dark / token-pq-on-light            the PQ token glyph: PQ in Bold with the lock point raised
  rules.svg / rules.png                           construction, clear space, minimum sizes, do-nots

  each of the twelve logos: NAME.svg, NAME.png, NAME-transparent.png

Rules (drawn in logo/rules.png):
  Unit         u = one cell = 1/7 of the mark height = 1/4 of the wordmark cap height.
  Lockup       mark 7u high, wordmark cap height 4u centred on it, gap 2u.
  Clear space  2u on every side of the mark, wordmark, lockup or PQ glyph.
  Minimum      mark 20 px high (5 mm in print); lockup with the mark 24 px high (8 mm); wordmark alone
               12 px cap height; PQ glyph 32 px square. Below 20 px use nothing: write "PQuantum" in text.
  Colour       on dark: Paper cells, lock point in Lock. On light: Ink cells, lock point in Lock Deep.
               One-colour use (stamps, engraving): all ten cells in one colour is allowed.
  Do not       recolour the lock point or colour another cell; rotate, mirror, round or outline the cells;
               use the field version under 96 px; reset the wordmark in another face or in one weight;
               place the logo on photographs, gradients or mid-greys.

3. COLOUR  (palette/palette.svg, palette/palette.png)
-----------------------------------------------------
  Ink        #0C0D0F   ground, dark
  Carbon     #16181B   panels on Ink
  Rule       #2C2F34   hairlines and idle cells on dark (never text)
  Ash        #8D9196   secondary text on dark
  Paper      #EDE9DF   text on dark; ground, light
  Mist       #D5D0C3   hairlines and idle cells on light (never text)
  Slate      #5B5E63   secondary text on light
  Lock       #FF4F2B   the accent on dark: the lock point, one number, one label. Never a background
  Lock Deep  #C2330F   the accent on light

  Contrast of text pairs (WCAG 2):
  Paper on Ink        16.04 : 1  AAA        Ink on Paper         16.04 : 1  AAA
  Ash on Ink           6.13 : 1  AA         Slate on Paper        5.37 : 1  AA
  Lock on Ink          5.93 : 1  AA         Lock Deep on Paper    4.59 : 1  AA
  Paper on Carbon     14.67 : 1  AAA        Ink on Lock           5.93 : 1  AA
  Ash on Carbon        5.61 : 1  AA         Lock on Paper         2.70 : 1  fail, do not use for text
  Lock on Carbon       5.43 : 1  AA

  Use: about 90 % Ink, 9 % Paper and Ash, 1 % Lock. If a layout has two red things, remove one.

4. TYPE  (typography/typography.svg, typography/typography.png)
---------------------------------------------------------------
  IBM Plex Mono, one family for everything. Licence: SIL Open Font License 1.1 (fonts/OFL.txt).
  Weights used: Bold 700 (figures, PQ), SemiBold 600 (headlines), Medium 500 (quotes, links),
  Regular 400 (body, labels); Light 300 is in reserve.
  Fallback stack: 'IBM Plex Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace.
  Headlines: tracking −0.01em and word-spacing −0.18em (a monospace word space is too wide at 80 px+).
  Labels: capitals, tracking 0.12em, Ash.

  Font files WERE downloaded, because no freely licensed monospace was installed on this Mac and the
  PNGs could not be rendered without one: five TTFs and OFL.txt from the Google Fonts repository,
  https://raw.githubusercontent.com/google/fonts/main/ofl/ibmplexmono/ , saved in fonts/. Nothing was
  installed system-wide; the SVGs load the files by relative path.

5. X ASSETS  (x/)
-----------------
  avatar-400.svg / .png                    profile picture, 400 × 400
  avatar-circle-preview.svg / .png         the same inside X's circle, dark and light theme, 400 to 32 px
  header-1500x500.svg / .png               header, 1500 × 500
  header-safe-area-preview.svg / .png      header with the covered and trimmed zones and the avatar drawn in
  post-announcement-1600x900.svg / .png    announcement
  post-announcement-1080x1080.svg / .png   announcement, square
  post-stat-1600x900.svg / .png            stat card with the 40–256 bit scale (SAMPLE DATA, see below)
  post-explainer-1600x900.svg / .png       four-step explainer
  post-quote-1600x900.svg / .png           quote / thread opener

  Editing a template: open the SVG in a text editor. A comment at the top lists the ids of the editable
  <text> elements and the maximum characters per line. Change the text, then export:
      brand/tools/render.sh brand/x/post-announcement-1600x900.svg 1600 900
  The SVGs must stay one folder below brand/ so that ../fonts/ resolves. The preview SVGs embed the PNGs
  next to them, so export the asset before its preview.

  Header safe area: everything that must be read is inside x 500–1430, y 70–430. The profile picture covers
  the bottom-left corner; phones lay buttons over the top corners and may trim the top and bottom edges.

  The stat card's numbers are sample data, chosen to agree with each other (NFT 1,017 is in epoch 7, whose
  floor is 54 + 2 × 7 = 68 bits). The card says "STAT / SAMPLE DATA" until you change #kind.

6. COPY  (copy/)
----------------
  profile.txt        three display names, three bios (counted), location and link, three pinned posts (counted)
  voice.txt          tone, words to use and avoid, how to write bits, ETH, PQ, counts, time, addresses
  sample-posts.txt   five posts and a stat caption, each with its SPEC reference

7. OTHER FILES
--------------
  sheet.svg / sheet.png            overview board: logo, palette, type, avatar, header, two templates
  directions.svg / directions.png  the four sketched logo directions
  fonts/                           IBMPlexMono-Light, -Regular, -Medium, -SemiBold, -Bold .ttf; OFL.txt
  tools/lib.py                     palette, mark geometry, outlining, export
  tools/directions.py, logos.py, x_assets.py, sheets.py    generate every SVG and PNG
  tools/build.sh                   rebuild everything (needs python3 with fonttools, and Google Chrome)
  tools/render.sh                  export one SVG to PNG with headless Chrome
  README.txt                       this file

8. THINGS TO KNOW
-----------------
- "PQ exists only by burning NFTs" is not true of SPEC v1.1 and is not used anywhere in this set: section 14
  gives two sources of supply, Collection.burn and one launchMint by the hook into the permanent liquidity
  position at the pool opening. The copy says "burn an NFT and the token contract mints PQ".
- "No owner, no admin keys" is used for the mainnet contracts only; the testnet variants have a sweep.
- 54 bits (START_BITS) appears in sample post 1 and on the type sheet; the SPEC still marks it "check".
  The header avoids every tunable number: its scale shows only 40–256, the range of the prime table.
- Nothing in the set states that mining is open, gives a date, or mentions price.
