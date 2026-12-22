# Bawsala SA UI specification

The visual design of the Daily Radar page (`/`) and the Bawsala SA logo, for desktop at 1440px.

| Source | File |
| :--- | :--- |
| Page design | [mockup-1-margin-notes.html](mockups/mockup-1-margin-notes.html) |
| Logo | [concept-1-one-line.svg](logo-concepts/concept-1-one-line.svg) |

If this document and a source file disagree, the source file wins.

![Daily Radar at 1440px](mockups/screenshots/mockup-1-margin-notes.png)

## 1. Design principles

- **Journal page, not dashboard.** One column of papers, large serif headlines, and few boxes.
- **Relevance lives in the margin.** The finding is in the centre. Its importance to Saudi Arabia is always in the note to its right.
- **Lavender is the identity.** It fills the masthead and tints the margin notes. Everything else is white.
- **Status is never colour alone.** Peer-reviewed is a solid badge and preprint is an outlined one, both with text.

## 2. Logo

![Bawsala SA logo](logo-concepts/concept-1-one-line.png)

### Construction

- English and Arabic sit on one baseline as a single line: `bawsala` reads from the left, `بوصلة` from the right.
- They share one letter. The final "a" of bawsala is also the ة of بوصلة, with its two dots above.
- A compass needle sits inside the shared letter, tilted 38 degrees clockwise. Its upper half is violet and its lower half plum.
- Letters are a single line of constant thickness: 18 units on a 1376 by 270 canvas.
- "SA" follows at the right end, on the same baseline.

### Colour

| Background | Letters | Upper needle | Lower needle |
| :--- | :--- | :--- | :--- |
| Lavender `#D3C3E8` | Plum `#3A1B47` | Violet `#7A4A9E` | Plum `#3A1B47` |
| White `#FFFFFF` | Plum `#3A1B47` | Violet `#7A4A9E` | Plum `#3A1B47` |
| Plum `#3A1B47` | White `#FFFFFF` | White `#FFFFFF` | White `#FFFFFF` |

### Size and space

| Property | Value |
| :--- | :--- |
| Size in the masthead | 240 by 47px |
| Minimum width | 240px. "SA" and the needle are hard to read below this. |
| Clear space on every side | The height of the letter "a" (about 20px at masthead size) |
| Alternative text | `Bawsala SA بوصلة` |

### Do not

- Separate the English from the Arabic, or change their order.
- Remove the two dots. Without them the shared letter is no longer ة.
- Retype the name in a font, stretch it, or add shadows, outlines or gradients.
- Mirror it. It stays the same in any language layout.

The logo is too wide for a browser tab or app icon. No icon has been designed yet.

## 3. Colour

| Name | Hex | Use |
| :--- | :--- | :--- |
| Lavender | `#D3C3E8` | Masthead background |
| Lavender hover | `#E3D8F1` | Edition button hover |
| Note | `#F3EEF9` | Margin note background, pillar filter hover |
| Note rule | `#D9CCE6` | Divider inside a margin note |
| Plum | `#3A1B47` | Logo, masthead text, selected filters, institution badges |
| Violet | `#7A4A9E` | Upper needle, filled buds |
| Link | `#6A2F86` | Links, Full brief button, filled score bars, focus ring |
| Ink | `#211827` | Body text and headlines |
| Soft | `#62566B` | Metadata, unselected filters, placeholder text |
| Rule | `#DDD4E3` | Dividers, chip borders |
| Control | `#8B7E95` | Dropdown borders, switch when off |
| Meter empty | `#CFC0DC` | Unfilled score bars |
| Open bud | `#EFE7F8` | Preprint sprig buds |
| Green | `#17603F` | Peer-reviewed badge |
| Amber | `#8A4B00` | Preprint badge text and outline |
| Cream | `#FFF3DC` | Preprint badge background |

### Contrast

| Pair | Ratio |
| :--- | :--- |
| Ink on white | 17.2:1 |
| Soft on white | 6.9:1 |
| Plum on lavender | 8.9:1 |
| Link on white | 8.9:1 |
| Ink on note | 15.0:1 |
| White on green | 7.6:1 |
| Amber on cream | 6.2:1 |
| Control on white | 3.8:1 |

Text needs at least 4.5:1, and control outlines at least 3:1.

## 4. Typography

- **STIX Two Text** (serif, fallback Georgia) for headlines, findings and margin note text. It was designed for scientific publishing.
- **Libre Franklin** (sans-serif, fallback Arial) for navigation, controls, metadata and badges.

Both are variable fonts. Weight 650 needs the variable files.

| Element | Font | Size / line height | Weight | Letter spacing |
| :--- | :--- | :--- | :--- | :--- |
| Edition date | Serif | 54px / 1.02 | 600 | -0.03em |
| Lead headline | Serif | 44px / 1.08 | 600 | -0.025em |
| Paper headline | Serif | 27px / 1.2 | 600 | -0.012em |
| Lead finding | Serif | 21px / 1.48 | 400 | 0 |
| Edition summary | Serif | 20px / 1.4 | 400 | 0 |
| Finding | Serif | 18.5px / 1.52 | 400 | 0 |
| Margin note text | Serif | 16px / 1.45 | 400 | 0 |
| Navigation | Sans | 15px / 1.5 | 600 | 0 |
| Margin note heading | Sans | 14px / 1.3 | 650 | 0 |
| Metadata | Sans | 14px / 1.45 | 400, journal 600 | 0 |
| Pillar filters | Sans | 14px / 1.5 | 500, selected 600 | 0 |
| Edition buttons and card links | Sans | 14px / 1.5 | 600 | 0 |
| Sprig key | Sans | 13.5px / 1.4 | 400 | 0 |
| Badges | Sans | 13px | 650 | 0 |
| Chips | Sans | 13px / 1.5 | 400 | 0 |

Species names are always italic, as in *Phoenix dactylifera*. Headlines, findings and scientific units are never cut short with an ellipsis. Keep a number and its unit on the same line.

## 5. Layout

- The content column is 1200px wide and centred, leaving 120px on each side at 1440px.
- Backgrounds for the masthead and filter bar run the full window width.
- Corners are 4px on controls and notes, and 3px on badges and chips. There are no shadows.

| Region | Height |
| :--- | :--- |
| Top bar | 84px |
| Edition area | 197px |
| Filter bar | 60px plus a 1px rule, sticks to the top on scroll |

Each paper uses the same three columns with 48px between them:

| Column | Width | Content |
| :--- | :--- | :--- |
| Metadata | 168px | Status, journal, date, author, approach, pillars, GitHub badge |
| Paper | 640px | Headline, finding, chips, links |
| Margin note | 296px | KSA relevance, reason, institution badges |

## 6. Masthead

### Top bar

From left to right: logo, a 48px gap, navigation, then search against the right edge.

- **Navigation:** Daily Radar and KSA Research Tracker, 32px apart, in plum. The current page and hovered links have a 3px plum underline.
- **Search:** 336 by 44px, white, no border, 16px icon on the left. Placeholder: "Search papers, methods, authors".

### Edition area

- Date, then a one-line summary such as "8 papers. 3 from tracked Saudi institutions, 1 with public code."
- **Prev, Next and Latest 7 days** buttons: 40px high, 16px side padding, 1.5px plum outline, 8px apart. Latest 7 days has a further 8px gap before it.
- When Latest 7 days is on, it is filled plum with white text, the date is replaced by "Latest 7 days", and Prev and Next are disabled.

### Lavender sprigs

One sprig stands for each paper shown, in the same order as the list, along the bottom right of the masthead.

| Feature | Meaning |
| :--- | :--- |
| Pairs of buds and height | KSA relevance score: one pair per point |
| Violet filled buds | Peer-reviewed |
| Pale outlined buds | Preprint |

- Each sprig is 52px wide in a 196px high area, with 1.6px plum stems. Its height is 84px plus 20px per point.
- Stems lean slightly in alternating directions so the row looks natural.
- Selecting a sprig goes to its paper. Hovering lifts it by 6px and shows the short name and score.
- The key beside the buttons is always visible: "One sprig per paper. More buds mean higher KSA relevance; open buds are preprints."

## 7. Filter bar

From left to right, 24px apart:

1. **Pillar buttons:** All pillars, Genomics, Biomanufacturing, Vaccines, Desert AgBio. The selected one is filled plum with white text.
2. **Approach dropdown:** All, Wet-lab, Computational / AI, Hybrid.
3. **Status dropdown:** All, Peer-reviewed, Preprint.
4. **Has code / GitHub switch:** against the right edge, 34 by 20px, Link colour when on.

Dropdowns are 36px high with a 1px Control border, and show a paper count beside each option.

While any filter or search is active, a line above the first paper reads "Showing 2 of 8 papers" with a "Clear filters" link.

## 8. Paper card

Papers are ordered by KSA relevance, highest first. Each has 40px of space above and below, and a 1px rule beneath.

### Metadata column

- **Peer-reviewed badge:** solid green, white text.
- **Preprint badge:** cream, amber text, 1.5px amber outline.
- Journal in bold, then date, then first author with "et al."
- Approach and pillars as plain text, one per line.
- **GitHub badge:** 1.5px ink outline. Shown only when the paper has public code.

### Paper column

- Headline, linked to the full brief and underlined on hover.
- Finding, 2 to 3 sentences.
- Up to 4 method and tool chips, 6px apart.
- **Full brief** as a filled button, then **Source** and **GitHub** as underlined links with a small outward arrow. GitHub appears only when there is code.

### Margin note

- Padding is 18px at the top, 20px at the sides and bottom.
- The heading row has "KSA relevance", five score bars (8 by 14px, 3px apart) and the score, such as "4/5".
- One or two sentences explain the score.
- Institution badges for KAUST, KFSH&RC, KSU or KAIMRC, filled plum. Shown only when an institution is a co-author.

### Lead paper

The first paper is larger: a 44px headline and 21px finding, with 40px above and 44px below. Its margin note has a second section, "Why it matters", under a thin divider.

## 9. States

| State | Treatment |
| :--- | :--- |
| Keyboard focus | 3px Link outline, 2px away from the element |
| Disabled button | 45% opacity |
| Link hover | Underline thickens from 1px to 2px |
| Full brief hover | Background changes from Link to plum |
| No results | Centred "No papers match these filters", with "Clear the filters, or look across the latest 7 days." and a Clear filters button |

Motion is limited to the sprig lift (0.18s) and the switch (0.15s). Both are instant when the visitor prefers reduced motion.

## 10. Footer

One line in Soft, 14px: "Briefs are written by AI from each paper's abstract. Check the source before you rely on a result."

## 11. Accessibility

- Search, dropdowns, buttons, sprigs and the logo all have text labels for screen readers.
- Selected filters and the code switch announce their state.
- The score bars are decorative, because the score is also written as text.
- Mark the Arabic in the logo's text alternative as Arabic wherever the platform allows it.

## 12. Not designed yet

- Mobile and tablet layouts
- Paper detail and KSA Research Tracker pages
- Browser tab and app icon
- Dark mode and Arabic layout
